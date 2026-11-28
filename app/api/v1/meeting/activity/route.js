import { NextResponse } from "next/server";
import connectDB from "@/lib/connnectDB";
import roomModel from "@/lib/roomModel";
import { resolveUserPlan, getIdlePolicy } from "@/lib/planLimits";
import { getCallerId, isRoomHost } from "@/lib/auth";
import { verifyLiveKitToken, isParticipantRevoked } from "@/lib/livekitAuth";

/**
 * Meeting activity heartbeat + idle policy.
 *
 * GET  ?room=<room_id>
 *   → { success, policy: { warnMin, endMin }, lastActivityAt, endedAt }
 *   Clients fetch this once on join to know when to surface the local
 *   "inactive — closing soon" warning.
 *
 * POST { room, token? }   (token may also be sent as the `X-LiveKit-Token` header)
 *   → { success }
 *   Bumps room.lastActivityAt (and clears idleWarnedAt) so the idle sweep knows
 *   the room is alive. Only a real participant may keep a room alive: the
 *   caller must present the LiveKit access token they joined this room with,
 *   or be a signed-in host of the room. Rooms the host ended (or that
 *   auto-ended) are never revived here; rooms LiveKit merely closed because
 *   everyone left ('closed') are revived when someone is back.
 *
 * POST { room, presence: true }  (same auth)
 *   → { success }
 *   "I'm still connected" ping, sent every ~60s by connected clients even when
 *   nobody is talking. Bumps only room.lastSeenAt (drives isLive on the
 *   dashboards) — it never resets the idle clock and never revives an ended
 *   room. Every regular heartbeat also bumps lastSeenAt.
 */

// Per-room write throttle — heartbeats from N participants collapse into at
// most one DB write per window. In-memory is fine: it's only an optimisation.
const WRITE_WINDOW_MS = 15_000;
const lastWrite = new Map();
const lastPresenceWrite = new Map();

function pruneMap(map, now) {
    if (map.size > 5000) {
        // Drop stale entries so the map can't grow without bound.
        for (const [k, t] of map) if (now - t > WRITE_WINDOW_MS) map.delete(k);
    }
}

async function isParticipantToken(token, room) {
    const claims = await verifyLiveKitToken(token);
    if (!claims || claims.room !== room) return false;
    return !(await isParticipantRevoked(room, claims.identity, claims.attributes));
}

export async function GET(req) {
    try {
        await connectDB();
        const { searchParams } = new URL(req.url);
        const room = searchParams.get('room');
        if (!room) {
            return NextResponse.json({ success: false, message: 'room is required' }, { status: 400 });
        }
        const doc = await roomModel.findOne({ room_id: room }, { user_id: 1, lastActivityAt: 1, endedAt: 1 }).lean();
        if (!doc) {
            return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
        }
        const plan = await resolveUserPlan(doc.user_id);
        const policy = getIdlePolicy(plan);
        return NextResponse.json({
            success: true,
            policy,
            lastActivityAt: doc.lastActivityAt || null,
            endedAt: doc.endedAt || null,
        }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/meeting/activity error:', error);
        return NextResponse.json({ success: false, message: 'Could not load activity policy' }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        const body = await req.json().catch(() => ({}));
        const room = typeof body?.room === 'string' ? body.room : '';
        if (!room) {
            return NextResponse.json({ success: false, message: 'room is required' }, { status: 400 });
        }

        const token = body?.token || req.headers.get('x-livekit-token');
        let allowed = await isParticipantToken(token, room);
        await connectDB();
        if (!allowed) {
            allowed = await isRoomHost(room, getCallerId(req));
        }
        if (!allowed) {
            return NextResponse.json({ success: false, message: 'Not a participant of this meeting' }, { status: 401 });
        }

        const now = Date.now();
        if (body?.presence === true) {
            const prevP = lastPresenceWrite.get(room) || 0;
            if (now - prevP < WRITE_WINDOW_MS) {
                return NextResponse.json({ success: true, throttled: true }, { status: 200 });
            }
            await roomModel.updateOne(
                { room_id: room, endedAt: null },
                { $set: { lastSeenAt: new Date(now) } }
            );
            lastPresenceWrite.set(room, now);
            pruneMap(lastPresenceWrite, now);
            return NextResponse.json({ success: true }, { status: 200 });
        }

        const prev = lastWrite.get(room) || 0;
        if (now - prev < WRITE_WINDOW_MS) {
            return NextResponse.json({ success: true, throttled: true }, { status: 200 });
        }

        // Single indexed update. Never revive a room the host ended / that
        // auto-ended; do revive one LiveKit closed because everyone had left.
        const updated = await roomModel.findOneAndUpdate(
            { room_id: room, $or: [{ endedAt: null }, { endedReason: 'closed' }] },
            { $set: { lastActivityAt: new Date(now), lastSeenAt: new Date(now), idleWarnedAt: null, endedAt: null, endedReason: null } },
            { new: true, projection: { _id: 1 } }
        );
        if (!updated) {
            return NextResponse.json({ success: false, message: 'Room not found or already ended' }, { status: 404 });
        }
        lastWrite.set(room, now);
        pruneMap(lastWrite, now);
        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error('POST /api/v1/meeting/activity error:', error);
        return NextResponse.json({ success: false, message: 'Could not record activity' }, { status: 500 });
    }
}
