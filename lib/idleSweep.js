import { RoomServiceClient, EgressClient, DataPacket_Kind } from "livekit-server-sdk";
import connectDB from "@/lib/connnectDB";
import roomModel, { roomLifecycle, BREAKOUT_CHILD_RE } from "@/lib/roomModel";

// Warn everyone this many minutes before a plan time limit ends the meeting.
export const TIME_WARN_MIN = 5;
// Meetings with no time limit ask the host to confirm every 4 hours…
export const CHECKIN_EVERY_MIN = 4 * 60;
// …and end if nobody answers within 10 minutes.
export const CHECKIN_GRACE_MIN = 10;
import recordingModel from "@/lib/recordingModel";
import { resolveUserPlan, getIdlePolicy } from "@/lib/planLimits";
import { notify } from "@/lib/notify";

/**
 * Core idle-meeting sweep — the server-authoritative side of auto-sleep/auto-end.
 * Pure logic with no HTTP concerns so it can be driven two ways:
 *   1. The in-process scheduler in instrumentation.ts (runs every minute on a
 *      long-running server — our Docker/`next start` deploy).
 *   2. The CRON_SECRET-protected route /api/v1/meeting/idle-sweep (manual runs,
 *      or for serverless deploys driven by an external scheduler).
 *
 * For each live room (one that has heartbeated at least once and isn't ended):
 *   - idle >= plan.warnMin and not yet warned → push an `idle:warning` data
 *     message to everyone still connected (clients also warn locally).
 *   - idle >= plan.endMin → stop any active recording, deleteRoom() (disconnects
 *     everyone + tears down on LiveKit), mark ended, notify the host.
 *   - past the plan's end_time (free = 40 min) → end it ('time_limit'), with a
 *     `time:warning` data message TIME_WARN_MIN minutes before.
 *   - no end_time (paid) → every 4 h push `checkin:prompt`; if no host or
 *     co-host answers (POST /api/v1/meeting/checkin) in 10 min, end it ('checkin').
 * Rooms LiveKit no longer knows about are reconciled to ended ("closed").
 *
 * @returns {Promise<{scanned:number, warned:number, ended:number, reaped:number}>}
 * @throws if LiveKit credentials are missing or the room list can't be fetched.
 */
export async function runIdleSweep() {
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const wsUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
    if (!apiKey || !apiSecret || !wsUrl) {
        throw new Error('LiveKit credentials missing');
    }
    const httpUrl = wsUrl.replace(/^ws/, 'http');
    const svc = new RoomServiceClient(httpUrl, apiKey, apiSecret);
    const egress = new EgressClient(httpUrl, apiKey, apiSecret);

    await connectDB();

    // Candidates: rooms that have started (heartbeated at least once) and
    // haven't been ended. Scheduled-but-never-started rooms have a null
    // lastActivityAt and are skipped.
    // lastSeenAt also counts: a client that never sends activity heartbeats
    // must still hit the time limit.
    const candidates = await roomModel.find({
        $or: [{ lastActivityAt: { $ne: null } }, { lastSeenAt: { $ne: null } }],
        endedAt: null,
    }).lean();

    if (!candidates.length) {
        return { scanned: 0, warned: 0, ended: 0, reaped: 0 };
    }

    // One call gets every room currently live on LiveKit.
    const liveRooms = await svc.listRooms();
    const liveSet = new Set((liveRooms || []).map((r) => r.name));

    const now = Date.now();
    let warned = 0;
    let ended = 0;
    let reaped = 0;

    // Cache plan→policy per host so a busy sweep doesn't re-query the same sub.
    const planCache = new Map();
    const planForHost = async (userId) => {
        if (!planCache.has(userId)) planCache.set(userId, await resolveUserPlan(userId));
        return planCache.get(userId);
    };
    const policyForHost = async (userId) => getIdlePolicy(await planForHost(userId));

    const send = async (roomName, msg, topic) => {
        try {
            const payload = new TextEncoder().encode(JSON.stringify(msg));
            await svc.sendData(roomName, payload, DataPacket_Kind.RELIABLE, { topic });
        } catch (e) {
            console.error('idle-sweep sendData failed', roomName, e?.message);
        }
    };

    // Stop recording → tear the room down (disconnects everyone) → mark ended
    // → tell the host. Shared by idle, time-limit and missed check-in ends.
    const endRoom = async (r, reason, title, body) => {
        try {
            const active = await recordingModel.findOne({
                roomId: r.room_id,
                status: { $in: ['starting', 'recording'] },
            });
            if (active?.egressId) {
                await egress.stopEgress(active.egressId);
                await recordingModel.updateOne(
                    { egressId: active.egressId },
                    { status: 'completed', endedAt: new Date() }
                );
            }
        } catch (e) {
            console.error('idle-sweep stop egress failed', r.room_id, e?.message);
        }
        try {
            await svc.deleteRoom(r.room_id);
        } catch (e) {
            console.error('idle-sweep deleteRoom failed', r.room_id, e?.message);
        }
        await roomModel.updateOne(
            { _id: r._id },
            { endedAt: new Date(), endedReason: reason }
        );
        if (BREAKOUT_CHILD_RE.test(r.room_id)) return;
        try {
            await notify({ userId: r.user_id, type: 'system', title, body, link: '/dashboard', icon: '⏱️' });
        } catch (e) {
            console.error('idle-sweep notify failed', r.room_id, e?.message);
        }
    };

    for (const r of candidates) {
        // LiveKit already closed this room (host left, normal end, expiry).
        // Reconcile our record so it stops showing up in the sweep.
        if (!liveSet.has(r.room_id)) {
            await roomModel.updateOne(
                { _id: r._id },
                { endedAt: new Date(), endedReason: 'closed' }
            );
            reaped += 1;
            continue;
        }

        // 1) Plan time limit (free meetings end at 40 minutes). end_time is
        //    set from the host's plan when the meeting starts; null = no limit.
        const { effectiveEnd } = roomLifecycle(r, new Date(now));
        if (effectiveEnd) {
            const leftMin = (effectiveEnd.getTime() - now) / 60000;
            if (leftMin <= TIME_WARN_MIN) {
                // The host may have upgraded since the meeting started.
                const plan = await planForHost(r.user_id);
                if (plan.min === 0) {
                    await roomModel.updateOne({ _id: r._id }, { end_time: null, timeWarnedAt: null });
                    continue;
                }
            }
            if (leftMin <= 0) {
                await endRoom(r, 'time_limit', '⏱️ Meeting ended (time limit)',
                    'Your meeting reached the time limit of your plan. Upgrade for longer meetings.');
                ended += 1;
                continue;
            }
            if (leftMin <= TIME_WARN_MIN && !r.timeWarnedAt) {
                await send(r.room_id, { type: 'time:warning', minutesLeft: Math.max(1, Math.ceil(leftMin)), endsAt: effectiveEnd.toISOString() }, 'time');
                await roomModel.updateOne({ _id: r._id }, { timeWarnedAt: new Date() });
                warned += 1;
            }
        } else if (!BREAKOUT_CHILD_RE.test(r.room_id)) {
            // 2) No time limit: every CHECKIN_EVERY_MIN the host confirms the
            //    meeting is still wanted, so a forgotten room can't run forever.
            const started = new Date(r.start_time || r.lastActivityAt).getTime();
            const due = r.checkinDueAt ? new Date(r.checkinDueAt).getTime() : started + CHECKIN_EVERY_MIN * 60000;
            if (r.checkinPromptedAt) {
                const waitedMin = (now - new Date(r.checkinPromptedAt).getTime()) / 60000;
                if (waitedMin >= CHECKIN_GRACE_MIN) {
                    await endRoom(r, 'checkin', '⏱️ Meeting ended',
                        `Nobody confirmed the meeting was still running after ${CHECKIN_EVERY_MIN / 60} hours, so it was closed.`);
                    ended += 1;
                    continue;
                }
            } else if (now >= due) {
                await send(r.room_id, { type: 'checkin:prompt', closesInMin: CHECKIN_GRACE_MIN }, 'checkin');
                await roomModel.updateOne({ _id: r._id }, { checkinPromptedAt: new Date(), checkinDueAt: new Date(due) });
                warned += 1;
                continue;
            }
        }

        if (!r.lastActivityAt) continue;
        const { warnMin, endMin } = await policyForHost(r.user_id);
        const idleMin = (now - new Date(r.lastActivityAt).getTime()) / 60000;

        if (idleMin >= endMin) {
            await endRoom(r, 'idle', '💤 Meeting ended (inactive)',
                `Your meeting was closed automatically after ${endMin} minutes of inactivity.`);
            ended += 1;
        } else if (idleMin >= warnMin && !r.idleWarnedAt) {
            // One-shot warning to everyone still connected. Clients also warn
            // locally off their own activity; this is the synced backstop.
            await send(r.room_id, { type: 'idle:warning', closesInMin: Math.max(1, Math.round(endMin - idleMin)) }, 'idle');
            await roomModel.updateOne({ _id: r._id }, { idleWarnedAt: new Date() });
            warned += 1;
        }
    }

    return { scanned: candidates.length, warned, ended, reaped };
}
