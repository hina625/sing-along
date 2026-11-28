import { NextResponse } from "next/server";
import crypto from "crypto";
import connectDB from "@/lib/connnectDB";
import roomModel, { BREAKOUT_CHILD_RE, HARD_ENDED_REASONS } from "@/lib/roomModel";
import waitingRoomModel, { admittedExpiry } from "@/lib/waitingRoomModel";
import breakoutSessionModel from "@/lib/breakoutSessionModel";
import { notify } from "@/lib/notify";
import { getCallerId, isRoomHost, forbidden, unauthorized } from "@/lib/auth";
import { isRoomHostOrCohost, isUserKickedFromRoom } from "@/lib/livekitAuth";
import { clientIp, roomWriteLimit, notifyThrottle } from "@/lib/requestGuards";

/**
 * Waiting room — knock + status polling, plus host listing.
 *
 * POST { room_id, displayName, passcode?, parentKey? }
 *   Knock. Returns { key, status }. Identity comes from the Clerk session (a
 *   `userId` in the body is ignored). Signed-in hosts short-circuit to
 *   'admitted'. Passcode rooms check the (trimmed) passcode here; only WRONG
 *   codes are counted - at most 5 per room per IP (and per signed-in user) in
 *   10 minutes. A correct code is never refused by the lockout. Knocks are
 *   limited to 20/min per IP+room. A signed-in user the host removed from the
 *   call always waits for explicit approval on re-knock (status 'waiting',
 *   code 'removed_by_host').
 *   Breakout child rooms (`<parent>-bo-<n>`) only admit callers who are hosts
 *   of the parent or already admitted to the parent — either the signed-in
 *   user's admitted entry, or `parentKey` (the admit key they used for the
 *   parent room).
 *
 * GET  ?room_id=&key=      → { status }                (anyone holding the key)
 * GET  ?room_id=&host=1    → { entries: [...] }        (host, or co-host via X-LiveKit-Token)
 */

function makeKey() {
    return crypto.randomBytes(16).toString('hex');
}

// --- Passcode attempt limiting (in-memory; per server instance) -------------
const PASSCODE_WINDOW_MS = 10 * 60 * 1000;
const PASSCODE_MAX_FAILS = 5;
const passcodeFails = new Map(); // key → number[] (failure timestamps)

function recentFails(key, now) {
    const list = (passcodeFails.get(key) || []).filter((t) => now - t < PASSCODE_WINDOW_MS);
    if (list.length) passcodeFails.set(key, list);
    else passcodeFails.delete(key);
    return list;
}

function recordFail(keys, now) {
    for (const k of keys) {
        const list = recentFails(k, now);
        list.push(now);
        passcodeFails.set(k, list);
    }
    if (passcodeFails.size > 10000) {
        for (const k of passcodeFails.keys()) recentFails(k, now);
    }
}

function safeEqual(a, b) {
    const ba = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
}

/** Is the caller already admitted to (or a host of) the parent of a breakout child? */
async function hasParentAdmission(childRoomId, callerId, parentKey) {
    const parentRoomId = childRoomId.replace(BREAKOUT_CHILD_RE, '');
    if (!parentRoomId || parentRoomId === childRoomId) return false;
    const session = await breakoutSessionModel
        .findOne({ parentRoomId, status: 'active', 'groups.roomId': childRoomId }, { _id: 1 })
        .lean();
    if (!session) return false;
    if (callerId) {
        if (await isRoomHost(parentRoomId, callerId)) return true;
        const mine = await waitingRoomModel
            .findOne({ room_id: parentRoomId, userId: callerId, status: 'admitted' }, { _id: 1 })
            .lean();
        if (mine) return true;
    }
    if (parentKey) {
        const viaKey = await waitingRoomModel
            .findOne({ room_id: parentRoomId, key: String(parentKey), status: 'admitted' }, { _id: 1 })
            .lean();
        if (viaKey) return true;
    }
    // Parent rooms that are open (no waiting room, no passcode) never minted
    // a key for their participants — let them through like the parent would.
    const parent = await roomModel.findOne({ room_id: parentRoomId }, { allowAnyone: 1, passcodeEnabled: 1 }).lean();
    return !!(parent?.allowAnyone && !parent?.passcodeEnabled);
}

export async function POST(req) {
    try {
        const body = await req.json().catch(() => ({}));
        const room_id = (body?.room_id || '').toString().trim();
        const displayName = (body?.displayName || '').toString().trim().slice(0, 60);
        const passcode = (body?.passcode ?? '').toString().trim();
        const parentKey = body?.parentKey ? body.parentKey.toString() : null;
        const userId = getCallerId(req);

        if (!room_id || !displayName) {
            return NextResponse.json(
                { success: false, message: 'room_id and displayName are required' },
                { status: 400 }
            );
        }

        const limited = roomWriteLimit(req, { scope: 'knock', roomId: room_id, identity: userId, limit: 20 });
        if (limited) return limited;

        await connectDB();
        const room = await roomModel.findOne(
            { room_id },
            { user_id: 1, workspaceId: 1, allowAnyone: 1, passcodeEnabled: 1, passcode: 1, endedAt: 1, endedReason: 1 }
        ).lean();
        if (!room) {
            return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
        }

        const isHostKnocking = await isRoomHost(room, userId);
        const isBreakoutChild = BREAKOUT_CHILD_RE.test(room_id);

        if (!isHostKnocking && room.endedAt && HARD_ENDED_REASONS.includes(room.endedReason)) {
            return NextResponse.json(
                { success: false, message: 'This meeting has ended.', code: 'meeting_ended' },
                { status: 410 }
            );
        }

        if (isBreakoutChild && !isHostKnocking) {
            if (!(await hasParentAdmission(room_id, userId, parentKey))) {
                return NextResponse.json(
                    { success: false, message: 'Join the main meeting first.', code: 'parent_admission_required' },
                    { status: 403 }
                );
            }
        }

        // Was this signed-in user removed from the call by the host? Then never
        // auto-admit again - the host has to let them back in explicitly.
        const wasKicked = !!(userId && !isHostKnocking && await isUserKickedFromRoom(room_id, userId));

        // Host can flip room.allowAnyone to skip the admission gate entirely.
        // Breakout children inherit admission from their parent room (checked above).
        const autoAdmit = !wasKicked && (isHostKnocking || !!room.allowAnyone || isBreakoutChild);

        // Idempotent re-knock: if this signed-in user was already admitted to
        // this room and the entry hasn't expired (1h TTL), reuse it.
        if (userId) {
            const existingAdmitted = await waitingRoomModel
                .findOne({ room_id, userId, status: 'admitted' })
                .sort({ decidedAt: -1 })
                .lean();
            if (existingAdmitted) {
                return NextResponse.json(
                    { success: true, key: existingAdmitted.key, status: 'admitted' },
                    { status: 200 }
                );
            }
        }

        // Passcode gate — the host and breakout children bypass. Verified here so
        // an admission entry only ever exists for callers with the right code;
        // the token route then trusts that entry (see livekit/token).
        if (room.passcodeEnabled && !isHostKnocking && !isBreakoutChild) {
            if (!passcode) {
                return NextResponse.json(
                    { success: false, message: 'A passcode is required to join.', code: 'passcode_required' },
                    { status: 403 }
                );
            }
            // Compare first: a correct passcode always succeeds, so a stranger
            // burning attempts from a shared IP can't lock out real guests.
            // Failures are keyed per room + IP (and per signed-in user); with
            // no IP and no user there is no failure bucket at all (never one
            // shared 'unknown' key).
            if (!safeEqual(passcode, (room.passcode || '').trim())) {
                const now = Date.now();
                const ip = clientIp(req);
                const limitKeys = [];
                if (ip) limitKeys.push(`ip:${room_id}:${ip}`);
                if (userId) limitKeys.push(`user:${room_id}:${userId}`);
                if (limitKeys.some((k) => recentFails(k, now).length >= PASSCODE_MAX_FAILS)) {
                    return NextResponse.json(
                        { success: false, message: 'Too many incorrect passcode attempts. Please wait a few minutes and try again.', code: 'passcode_rate_limited' },
                        { status: 429 }
                    );
                }
                recordFail(limitKeys, now);
                return NextResponse.json(
                    { success: false, message: 'Incorrect passcode.', code: 'passcode_invalid' },
                    { status: 403 }
                );
            }
        }

        const key = makeKey();
        await waitingRoomModel.create({
            room_id,
            key,
            displayName,
            userId: userId || null,
            status: autoAdmit ? 'admitted' : 'waiting',
            decidedAt: autoAdmit ? new Date() : null,
            ...(autoAdmit ? { expiresAt: admittedExpiry() } : {}),
        });

        // Notify the host both when someone is waiting AND when allow-anyone
        // auto-admits. Breakout children skip the notification. Collapsed to
        // at most one notification per room per minute (the in-call waiting
        // panel polls and lists everyone anyway).
        if (!isHostKnocking && !isBreakoutChild && notifyThrottle(`wr:${room_id}`)) {
            await notify({
                userId: room.user_id,
                type: 'meeting.invite',
                title: room.allowAnyone ? '👋 Guest joined' : '👋 Someone is waiting to join',
                body: room.allowAnyone
                    ? `${displayName} just joined the room.`
                    : `${displayName} is in the waiting room.`,
                link: `/meeting/${room_id}`,
                icon: '👋',
            });
        }

        return NextResponse.json(
            {
                success: true,
                key,
                status: autoAdmit ? 'admitted' : 'waiting',
                ...(wasKicked ? { code: 'removed_by_host' } : {}),
            },
            { status: 200 }
        );
    } catch (error) {
        console.error('POST /api/v1/waiting-room error:', error);
        return NextResponse.json({ success: false, message: 'Could not request entry. Please try again.' }, { status: 500 });
    }
}

export async function GET(req) {
    try {
        const { searchParams } = new URL(req.url);
        const room_id = searchParams.get('room_id');
        const host = searchParams.get('host');
        const key = searchParams.get('key');

        if (!room_id) {
            return NextResponse.json({ success: false, message: 'room_id is required' }, { status: 400 });
        }

        await connectDB();

        if (host === '1') {
            const room = await roomModel.findOne(
                { room_id },
                { room_id: 1, user_id: 1, workspaceId: 1, cohostIdentities: 1, endedAt: 1, endedReason: 1 }
            ).lean();
            if (!room) {
                return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
            }
            // Hosts and co-hosts (admitting people is a co-host job).
            const role = await isRoomHostOrCohost(room, req);
            if (!role.ok) {
                return role.authenticated ? forbidden('Forbidden — host only') : unauthorized();
            }
            const entries = await waitingRoomModel
                .find({ room_id, status: 'waiting' }, { key: 1, displayName: 1, userId: 1, createdAt: 1 })
                .sort({ createdAt: 1 })
                .lean();
            return NextResponse.json({ success: true, entries }, { status: 200 });
        }

        if (!key) {
            return NextResponse.json({ success: false, message: 'key is required' }, { status: 400 });
        }
        const entry = await waitingRoomModel.findOne({ room_id, key }, { status: 1 }).lean();
        if (!entry) {
            return NextResponse.json({ success: false, message: 'Entry not found' }, { status: 404 });
        }
        return NextResponse.json({ success: true, status: entry.status }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/waiting-room error:', error);
        return NextResponse.json({ success: false, message: 'Could not check the waiting room' }, { status: 500 });
    }
}
