import { NextResponse } from 'next/server';
import { isIdString } from '@/lib/requestGuards';
import { RoomServiceClient, EgressClient, DataPacket_Kind } from 'livekit-server-sdk';
import connectDB from '@/lib/connnectDB';
import roomModel from '@/lib/roomModel';
import recordingModel from '@/lib/recordingModel';
import { unauthorized, forbidden } from '@/lib/auth';
import { roomCapFor } from '@/lib/planLimits';
import { isRoomHostOrCohost, userIdFromIdentity } from '@/lib/livekitAuth';
import waitingRoomModel, { admittedExpiry } from '@/lib/waitingRoomModel';

/**
 * Host moderation actions for an in-call room.
 *
 * POST body: {
 *   action: 'mute' | 'mute-mic' | 'unmute-mic' | 'mute-camera' | 'unmute-camera'
 *         | 'remove' | 'promote' | 'demote' | 'end',
 *   room: string,                  // LiveKit room name (= room_id)
 *   targetIdentity: string,        // participant identity to act on (not needed for 'end')
 * }
 *
 * Authorization:
 *   - host (isRoomHost via Clerk session / Bearer): every action.
 *   - co-host (verified `X-LiveKit-Token` identity, or signed-in `user:<id>`,
 *     listed in room.cohostIdentities): mute/unmute mic/camera and 'remove',
 *     only against non-host targets (never a `host:` identity or another
 *     co-host). 'promote' / 'demote' / 'end' stay host-only.
 * Any `callerUserId` in the body is ignored.
 *
 * Notes:
 * - 'mute' / 'mute-mic' / 'unmute-mic' toggle the target's microphone publication.
 * - 'mute-camera' / 'unmute-camera' toggle the target's camera publication.
 * - 'remove' kicks the participant via removeParticipant AND revokes their
 *   admission: their waiting-room entries for the room (by Clerk user id for
 *   user:/host: identities, and by the `lk_wr` entry id the token route stamps
 *   into the participant's attributes) become status 'denied' + kickedAt, so
 *   the old admit_key can't mint a new token, the old LiveKit token no longer
 *   proves participation, and a signed-in re-knock waits for approval.
 * - 'promote' / 'demote' set a participant attribute `lk_cohost: '1' | '0'` AND
 *   record the identity in room.cohostIdentities — clients only trust co-host
 *   data-channel actions for identities on that server list.
 * - 'end' disconnects everyone, stops any recording and marks the room ended.
 */

// LiveKit returns track.source either as a string ('MICROPHONE', 'CAMERA') or
// the numeric proto enum, depending on SDK version — match both.
const SOURCE_NUMERIC = { CAMERA: 1, MICROPHONE: 2 };
function findTrackBySource(participant, sourceName) {
    const numeric = SOURCE_NUMERIC[sourceName];
    return (participant.tracks || []).find(
        (t) => t.source === sourceName || t.source === numeric
    );
}

export async function POST(req) {
    try {
        const body = await req.json().catch(() => ({}));
        const { action, room, targetIdentity } = body || {};
        if (!isIdString(room) || (targetIdentity !== undefined && targetIdentity !== null && !isIdString(targetIdentity))) {
            return NextResponse.json({ error: 'Invalid room or target' }, { status: 400 });
        }

        // 'end' applies to the whole room and has no target participant.
        const requiresTarget = action !== 'end';

        if (!action || !room || (requiresTarget && !targetIdentity)) {
            return NextResponse.json(
                { success: false, message: 'Missing required fields: action, room, targetIdentity' },
                { status: 400 }
            );
        }

        // 1) Authorize: caller must be a host of the room.
        await connectDB();
        const roomDoc = await roomModel.findOne({ room_id: room }).lean();
        if (!roomDoc) {
            return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
        }
        const role = await isRoomHostOrCohost(roomDoc, req);
        if (!role.ok) {
            return role.authenticated ? forbidden('Forbidden — host only') : unauthorized();
        }
        const COHOST_ACTIONS = ['mute', 'mute-mic', 'unmute-mic', 'mute-camera', 'unmute-camera', 'remove'];
        if (!role.isHost) {
            const cohosts = Array.isArray(roomDoc.cohostIdentities) ? roomDoc.cohostIdentities : [];
            if (!COHOST_ACTIONS.includes(action)) return forbidden('Only the host can do this');
            if (String(targetIdentity).startsWith('host:') || cohosts.includes(String(targetIdentity))) {
                return forbidden('Co-hosts can only moderate participants');
            }
        }

        // 2) LiveKit credentials.
        const apiKey = process.env.LIVEKIT_API_KEY;
        const apiSecret = process.env.LIVEKIT_API_SECRET;
        const wsUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
        if (!apiKey || !apiSecret || !wsUrl) {
            return NextResponse.json(
                { success: false, message: 'Meetings are not configured on this server' },
                { status: 500 }
            );
        }

        // SDK expects an HTTPS URL (not the ws://wss:// the client uses).
        const httpUrl = wsUrl.replace(/^ws/, 'http');
        const svc = new RoomServiceClient(httpUrl, apiKey, apiSecret);

        switch (action) {
            case 'mute':
            case 'mute-mic':
            case 'unmute-mic': {
                const muted = action !== 'unmute-mic';
                const participant = await svc.getParticipant(room, targetIdentity);
                const micTrack = findTrackBySource(participant, 'MICROPHONE');
                if (!micTrack) {
                    return NextResponse.json(
                        { success: false, message: 'Target has no microphone track' },
                        { status: 404 }
                    );
                }
                await svc.mutePublishedTrack(room, targetIdentity, micTrack.sid, muted);
                return NextResponse.json({ success: true, action, target: targetIdentity }, { status: 200 });
            }

            case 'mute-camera':
            case 'unmute-camera': {
                const muted = action === 'mute-camera';
                const participant = await svc.getParticipant(room, targetIdentity);
                const camTrack = findTrackBySource(participant, 'CAMERA');
                if (!camTrack) {
                    return NextResponse.json(
                        { success: false, message: 'Target has no camera track' },
                        { status: 404 }
                    );
                }
                await svc.mutePublishedTrack(room, targetIdentity, camTrack.sid, muted);
                return NextResponse.json({ success: true, action, target: targetIdentity }, { status: 200 });
            }

            case 'remove': {
                // Revoke admission first so a fast reconnect can't race us.
                let wrId = null;
                try {
                    const p = await svc.getParticipant(room, targetIdentity);
                    wrId = p?.attributes?.lk_wr || null;
                } catch { /* not connected — still revoke by user id */ }
                const kickSet = { $set: { status: 'denied', kickedAt: new Date(), decidedAt: new Date(), expiresAt: admittedExpiry() } };
                await waitingRoomModel.updateMany({ room_id: room, identities: String(targetIdentity) }, kickSet);
                const targetUserId = userIdFromIdentity(targetIdentity);
                if (targetUserId) {
                    await waitingRoomModel.updateMany({ room_id: room, userId: targetUserId }, kickSet);
                }
                if (wrId && /^[a-f0-9]{24}$/i.test(String(wrId))) {
                    await waitingRoomModel.updateOne({ _id: String(wrId), room_id: room }, kickSet);
                }
                await roomModel.updateOne({ room_id: room }, { $pull: { cohostIdentities: targetIdentity } });
                await svc.removeParticipant(room, targetIdentity);
                return NextResponse.json({ success: true, action, target: targetIdentity }, { status: 200 });
            }

            case 'promote':
            case 'demote': {
                const promote = action === 'promote';
                if (promote) {
                    // Multi-host (more than one co-host at a time) is a
                    // Business+ feature; other plans get one co-host.
                    const roomDoc = await roomModel.findOne({ room_id: room }, { user_id: 1, workspaceId: 1, cohostIdentities: 1 }).lean();
                    const { plan } = roomDoc ? await roomCapFor(roomDoc) : { plan: null };
                    const others = (roomDoc?.cohostIdentities || []).filter((id) => id !== targetIdentity);
                    if (plan && !plan.multiHost && others.length >= 1) {
                        return NextResponse.json({
                            success: false,
                            code: 'plan_multi_host',
                            message: `The ${plan.title} plan allows one co-host at a time. Remove the current co-host first, or upgrade to Business for more.`,
                        }, { status: 402 });
                    }
                }
                await svc.updateParticipant(room, targetIdentity, {
                    attributes: { lk_cohost: promote ? '1' : '0' },
                });
                await roomModel.updateOne(
                    { room_id: room },
                    promote
                        ? { $addToSet: { cohostIdentities: targetIdentity } }
                        : { $pull: { cohostIdentities: targetIdentity } }
                );
                // Server-originated nudge so every client refreshes its trusted
                // co-host list (attribute changes alone aren't trusted).
                try {
                    await svc.sendData(
                        room,
                        new TextEncoder().encode(JSON.stringify({ type: 'roles:update' })),
                        DataPacket_Kind.RELIABLE,
                        { topic: 'roles' }
                    );
                } catch { /* best effort — clients also refetch on attribute change */ }
                return NextResponse.json({ success: true, action, target: targetIdentity }, { status: 200 });
            }

            case 'end': {
                // Mark the meeting over first so nobody can grab a fresh token
                // between the teardown and the DB write.
                const now = new Date();
                await roomModel.updateOne(
                    { room_id: room },
                    {
                        $set: {
                            endedAt: now,
                            endedReason: 'host',
                            end_time: now.toUTCString(),
                            idleWarnedAt: null,
                            cohostIdentities: [],
                        },
                    }
                );

                // Stop an in-flight recording so egress doesn't keep running.
                try {
                    const active = await recordingModel.findOne({
                        roomId: room,
                        status: { $in: ['starting', 'recording'] },
                    });
                    if (active?.egressId) {
                        const egress = new EgressClient(httpUrl, apiKey, apiSecret);
                        await egress.stopEgress(active.egressId);
                        await recordingModel.updateOne(
                            { egressId: active.egressId },
                            { status: 'completed', endedAt: now }
                        );
                    }
                } catch (e) {
                    console.error('moderate end: stop egress failed', e?.message);
                }

                // Disconnect everyone and tear the room down on LiveKit. A room
                // nobody joined yet doesn't exist on LiveKit — that's fine.
                try {
                    await svc.deleteRoom(room);
                } catch (e) {
                    console.error('moderate end: deleteRoom failed', e?.message);
                }
                return NextResponse.json({ success: true, action }, { status: 200 });
            }

            default:
                return NextResponse.json(
                    { success: false, message: 'Unknown action' },
                    { status: 400 }
                );
        }
    } catch (error) {
        console.error('moderate endpoint error:', error);
        return NextResponse.json(
            { success: false, message: 'Moderation failed' },
            { status: 500 }
        );
    }
}
