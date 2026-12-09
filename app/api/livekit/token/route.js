import crypto from 'crypto';
import { AccessToken } from 'livekit-server-sdk';
import { NextResponse } from 'next/server';
import connectDB from '@/lib/connnectDB';
import roomModel, { BREAKOUT_CHILD_RE, HARD_ENDED_REASONS, roomLifecycle } from '@/lib/roomModel';
import waitingRoomModel from '@/lib/waitingRoomModel';
import { canJoinRoom, canStartMeeting, roomCapFor, ensureLiveKitRoom } from '@/lib/planLimits';
import { isUserKickedFromRoom } from '@/lib/livekitAuth';
import { getCallerId, isRoomHost } from '@/lib/auth';

/**
 * LiveKit Token Generation API
 *
 * GET ?room=<room_id>&name=<display name>&admit_key=<waiting-room key>
 *   (`identity` is still accepted as an alias for `name` for older clients.)
 *
 * Identity is ASSIGNED BY THE SERVER, never taken from the client:
 *   host:<clerkUserId>   signed-in caller who isRoomHost() for this room
 *   user:<clerkUserId>   any other signed-in caller
 *   guest:<uuid>         anonymous caller
 * The display name goes in the token's `name`. Clients use the `host:` prefix
 * (unforgeable — it's in the signed JWT) to decide whose host-only data-channel
 * messages to honour.
 *
 * Admission: hosts (from the Clerk session, NOT a user_id param) skip the
 * waiting room. Everyone else needs an admitted waiting-room entry
 * (`admit_key`) unless the room is open (allowAnyone) and not passcode
 * protected. Breakout child rooms always need an admitted entry; the
 * waiting-room route only mints one for callers already admitted to the parent.
 *
 * Lifecycle / plan enforcement:
 *   - Non-hosts are refused (410 meeting_ended) once the room's effective end
 *     (roomLifecycle: plan window / host end / idle end) has passed.
 *   - The FIRST join (host or guest) of a scheduled room that hasn't started yet runs the
 *     plan's daily-meeting cap (canStartMeeting, excluding this room) — 402
 *     plan_limit — so scheduling can't be used to dodge the free-plan cap.
 *   - Participants the host removed (kicked) are refused (403 removed_by_host).
 *   - Token TTL = remaining meeting time + 15 min (min 15 min, max 8h15m;
 *     the max when the room has no end time, so the token outlives the
 *     4-hour "still here?" check-in instead of expiring right at it).
 *   - The waiting-room entry id is stamped into the `lk_wr` attribute so a kick
 *     can revoke that admission.
 */
const TTL_BUFFER_SEC = 15 * 60;
const TTL_MAX_SEC = 8 * 3600 + TTL_BUFFER_SEC;
const TTL_DEFAULT_SEC = TTL_MAX_SEC;
export async function GET(req) {
  const sp = req.nextUrl.searchParams;
  const room = sp.get('room');
  const rawName = (sp.get('name') || sp.get('identity') || '').toString().trim();
  const admitKey = sp.get('admit_key');

  if (!room) {
    return NextResponse.json({ error: 'Missing "room" query parameter' }, { status: 400 });
  }

  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const wsUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;

  if (!apiKey || !apiSecret || !wsUrl) {
    return NextResponse.json({ error: 'Meetings are not configured on this server' }, { status: 500 });
  }

  try {
    await connectDB();
    const roomDoc = await roomModel.findOne(
      { room_id: room },
      {
        user_id: 1, workspaceId: 1, allowAnyone: 1, passcodeEnabled: 1, endedAt: 1, endedReason: 1,
        start_time: 1, end_time: 1, isSchedule: 1, scheduleTime: 1, lastActivityAt: 1, lastSeenAt: 1,
      }
    ).lean();
    if (!roomDoc) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 });
    }

    const callerId = getCallerId(req);
    const isHost = await isRoomHost(roomDoc, callerId);
    const isBreakoutChild = BREAKOUT_CHILD_RE.test(room);

    // Host ended the meeting (or it auto-ended). Only the host can bring it
    // back, via "Start" (PUT /api/v1/create-room).
    if (!isHost && roomDoc.endedAt && HARD_ENDED_REASONS.includes(roomDoc.endedReason)) {
      return NextResponse.json({ error: 'This meeting has ended', code: 'meeting_ended' }, { status: 410 });
    }

    const lifecycle = roomLifecycle(roomDoc);

    // Plan time window: once the meeting's effective end has passed, only the
    // host may get a token (to restart it via PUT /api/v1/create-room).
    if (!isHost && lifecycle.hasEnded) {
      return NextResponse.json({ error: 'This meeting has ended', code: 'meeting_ended' }, { status: 410 });
    }

    // Scheduled room starting for the first time: enforce the owner's daily
    // meeting cap now (creation of scheduled rooms is not counted). This runs
    // for whoever joins first — a guest arriving before the host must not
    // start an over-limit meeting either.
    if (!isBreakoutChild && roomDoc.isSchedule && !roomDoc.lastActivityAt && !roomDoc.lastSeenAt && !lifecycle.isScheduledForFuture) {
      const guard = await canStartMeeting(roomDoc.user_id, { excludeRoomId: room });
      if (!guard.allowed) {
        return NextResponse.json({
          error: isHost ? guard.reason : "This meeting can't start: the host has reached their plan's meetings-per-day limit.",
          code: 'plan_limit',
        }, { status: 402 });
      }
    }

    // A passcode-protected room ALWAYS requires a valid admission entry, even
    // when allowAnyone is on: the passcode is verified at the knock step, which
    // is the only thing that mints an admitted entry.
    const requiresAdmission = isBreakoutChild || !roomDoc.allowAnyone || !!roomDoc.passcodeEnabled;

    // Plan-tier participant cap. Host is exempt (they need in even at cap to
    // manage). Breakout child rooms inherit the parent cap.
    if (!isHost && !isBreakoutChild) {
      const capGuard = await canJoinRoom(room);
      if (!capGuard.allowed) {
        return NextResponse.json(
          { error: capGuard.reason, code: capGuard.unavailable ? 'capacity_unknown' : 'plan_capacity' },
          { status: capGuard.unavailable ? 503 : 402 }
        );
      }
    }
    if (!isBreakoutChild) {
      const { cap } = await roomCapFor(roomDoc);
      await ensureLiveKitRoom(room, cap);
    }

    let entry = null;
    if (admitKey) {
      entry = await waitingRoomModel.findOne(
        { room_id: room, key: admitKey },
        { status: 1, displayName: 1 }
      ).lean();
    }

    // Removed by the host: the old admit key and (for signed-in users) the
    // account are refused until the host admits a new knock.
    if (!isHost) {
      const kickedKey = entry?.status === 'denied';
      const kickedUser = callerId ? await isUserKickedFromRoom(room, callerId) : false;
      if (kickedKey || kickedUser) {
        return NextResponse.json(
          { error: 'The host removed you from this meeting', code: kickedKey && !kickedUser ? 'admission_denied' : 'removed_by_host' },
          { status: 403 }
        );
      }
    }

    if (!isHost && requiresAdmission) {
      if (!admitKey) {
        return NextResponse.json(
          { error: 'Waiting for host approval', code: 'admission_required' },
          { status: 403 }
        );
      }
      if (!entry) {
        return NextResponse.json(
          { error: 'Admission key not recognized', code: 'admission_invalid' },
          { status: 403 }
        );
      }
      if (entry.status === 'denied') {
        return NextResponse.json(
          { error: 'Host did not let you in', code: 'admission_denied' },
          { status: 403 }
        );
      }
      if (entry.status !== 'admitted') {
        return NextResponse.json(
          { error: 'Waiting for host approval', code: 'admission_pending' },
          { status: 403 }
        );
      }
    }

    // Server-assigned, unique identity. Display name: the name the host saw
    // when admitting (waiting-room entry) wins over whatever the client sends.
    const identity = isHost
      ? `host:${callerId}`
      : callerId
        ? `user:${callerId}`
        : `guest:${crypto.randomUUID()}`;
    const name = ((entry?.status === 'admitted' && entry.displayName) || rawName || (callerId ? 'Member' : 'Guest'))
      .toString()
      .trim()
      .slice(0, 60);

    // TTL: what's left of the meeting + a buffer. The token also proves
    // participation to the in-meeting APIs (X-LiveKit-Token), so it must not
    // outlive the meeting by much.
    let ttlSec = TTL_DEFAULT_SEC;
    if (lifecycle.effectiveEnd) {
      const remainingSec = Math.floor((lifecycle.effectiveEnd.getTime() - Date.now()) / 1000);
      if (remainingSec > 0) ttlSec = Math.min(TTL_MAX_SEC, remainingSec + TTL_BUFFER_SEC);
    }
    ttlSec = Math.max(TTL_BUFFER_SEC, ttlSec);

    if (entry?._id) {
      await waitingRoomModel.updateOne({ _id: entry._id }, { $addToSet: { identities: identity } });
    }

    const at = new AccessToken(apiKey, apiSecret, {
      identity,
      name,
      ttl: ttlSec,
      attributes: {
        // Server-set so the host's breakout panel can map identity → userId
        // without the client having to publish it.
        lk_user_id: callerId || '',
        // Waiting-room entry behind this admission (revoked on kick).
        lk_wr: entry?._id ? String(entry._id) : '',
      },
    });

    at.addGrant({
      roomJoin: true,
      room,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      // Needed for "raise hand" (a self-set participant attribute). Trust
      // decisions never rely on self-editable attributes — see identity above.
      canUpdateOwnMetadata: true,
    });

    return NextResponse.json({ token: await at.toJwt(), identity, name, isHost });
  } catch (error) {
    console.error('LiveKit token error:', error);
    return NextResponse.json({ error: 'Failed to generate token' }, { status: 500 });
  }
}
