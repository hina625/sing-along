import { planIsActive, effectivePlanKey } from '@/lib/subscriptionStatus';
import { RoomServiceClient } from 'livekit-server-sdk';
import connectDB from './connnectDB';
import subscriptionModel from './userModel';
import roomModel from './roomModel';
import { getPlan, planslist } from '@/constants';

// Participant counts above this are treated as effectively unlimited — we skip
// the LiveKit roundtrip rather than reject a 9,999th participant on Enterprise.
const UNLIMITED_PARTICIPANT_THRESHOLD = 5000;

/**
 * Resolve the plan record for a Clerk user_id.
 * Defaults to 'free' if no subscription row exists or it has expired.
 */
export async function resolveUserPlan(userId) {
    if (!userId) return getPlan('free');
    await connectDB();
    const sub = await subscriptionModel.findOne({ user_id: userId }).lean();
    if (!sub) return getPlan('free');
    // Expired subscriptions revert to free (auto-renewing ones get a short grace period).
    if (!planIsActive(sub)) return getPlan('free');
    return getPlan(effectivePlanKey(sub));
}

/**
 * Pre-flight check before creating a meeting.
 * Returns { allowed, reason } — caller should 403/402 with reason on rejection.
 *
 *   const guard = await canStartMeeting(userId);
 *   if (!guard.allowed) return NextResponse.json({ success: false, message: guard.reason }, { status: 402 });
 */
/** Key for "today" in the daily meeting count (server-local midnight). */
export function dayKey(startOfDay = new Date(new Date().setHours(0, 0, 0, 0))) {
    return startOfDay.toISOString();
}

export async function canStartMeeting(userId, { excludeRoomId } = {}) {
    if (!userId) return { allowed: false, reason: 'Sign in to start a meeting.' };

    const plan = await resolveUserPlan(userId);

    // Daily meeting count cap. Counts rooms that actually started today
    // (start_time between midnight and now — a meeting scheduled for later
    // today doesn't count until it starts). Breakout child rooms ride on their
    // parent and never count; `excludeRoomId` lets a (re)start skip the room
    // being started.
    if (plan.meetingsPerDay > 0) {
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        const roomIdFilter = { $not: /-bo-\d+$/ };
        const roomCount = await roomModel.countDocuments({
            user_id: userId,
            start_time: { $gte: startOfDay, $lte: new Date() },
            $and: [
                { room_id: roomIdFilter },
                ...(excludeRoomId ? [{ room_id: { $ne: excludeRoomId } }] : []),
            ],
        });
        // A room restarted after it was already used today counts again
        // (otherwise "restart" would reset the clock for free).
        const [restarts] = await roomModel.aggregate([
            { $match: { user_id: userId, 'restarts.day': dayKey(startOfDay) } },
            { $group: { _id: null, n: { $sum: '$restarts.count' } } },
        ]);
        const todayCount = roomCount + (restarts?.n || 0);
        if (todayCount >= plan.meetingsPerDay) {
            return {
                allowed: false,
                reason: `You're on the ${plan.title} plan, which allows ${plan.meetingsPerDay} meeting${plan.meetingsPerDay === 1 ? '' : 's'} per day. Upgrade to host more.`,
            };
        }
    }
    return { allowed: true, plan };
}

/**
 * Pre-flight check before creating a new workspace.
 * Counts workspaces the user already *owns* (not workspaces they're a member
 * of — being added as a teammate to a Business workspace shouldn't burn the
 * Starter user's single slot). Returns 402-style payload on rejection.
 */
export async function canCreateWorkspace(userId) {
    if (!userId) return { allowed: false, reason: 'Sign in to create a workspace.' };

    const plan = await resolveUserPlan(userId);
    const cap = plan.maxWorkspaces || 0;
    if (!cap) return { allowed: true, plan }; // 0 = unlimited (Enterprise)

    // Lazy require to avoid a circular import (workspaceModel → planLimits via uploads).
    const workspaceModel = (await import('./workspaceModel')).default;
    await connectDB();
    const owned = await workspaceModel.countDocuments({ ownerUserId: userId });
    if (owned >= cap) {
        return {
            allowed: false,
            reason: `Your ${plan.title} plan includes ${cap} workspace${cap === 1 ? '' : 's'}. Upgrade to Enterprise for multiple workspaces.`,
            plan,
            cap,
            current: owned,
        };
    }
    return { allowed: true, plan, cap, current: owned };
}

/**
 * Pre-flight check before persisting an upload (chat file, song, etc).
 * Aggregates total stored bytes by the BILLING ENTITY (the workspace owner
 * for workspace uploads, the room host for personal-room uploads). Counts:
 *
 *   • songs in workspaces owned by `userId` (regardless of uploader — a
 *     teammate's song still burns the owner's quota)
 *   • chat attachments in rooms inside workspaces owned by `userId`
 *   • chat attachments in personal rooms (no workspaceId) hosted by `userId`
 *
 * Callers MUST pass the billing entity, not the actual uploader. The songs
 * route resolves workspace.ownerUserId; the chat-file route resolves room
 * → workspace owner (or room host for personal rooms).
 */
export async function canUpload(userId, incomingBytes) {
    if (!userId) return { allowed: false, reason: 'Sign in to upload.' };
    const plan = await resolveUserPlan(userId);
    const capMB = plan.storageMB || 0;
    if (!capMB) return { allowed: true, plan, capBytes: 0, usedBytes: 0 };
    const capBytes = capMB * 1024 * 1024;

    await connectDB();
    // Lazy require to avoid a circular import (models pull this module via uploads).
    const songModel = (await import('./songModel')).default;
    const messageModel = (await import('./messageModel')).default;
    const workspaceModel = (await import('./workspaceModel')).default;

    // Workspaces this user owns — defines the scope for billed storage.
    const ownedWorkspaceIds = (await workspaceModel
        .find({ ownerUserId: userId }, { _id: 1 })
        .lean()).map((w) => w._id);

    // Songs in owned workspaces (counts uploads by ANY member, not just owner).
    let songBytes = 0;
    if (ownedWorkspaceIds.length) {
        const songAgg = await songModel.aggregate([
            { $match: { workspaceId: { $in: ownedWorkspaceIds }, fileSize: { $gt: 0 } } },
            { $group: { _id: null, total: { $sum: '$fileSize' } } },
        ]);
        songBytes = Number(songAgg[0]?.total || 0);
    }

    // Rooms to bill for chat-attachment storage: every room inside an owned
    // workspace, plus the user's own personal rooms (workspaceId null/missing).
    const roomOr = [];
    if (ownedWorkspaceIds.length) roomOr.push({ workspaceId: { $in: ownedWorkspaceIds } });
    roomOr.push({
        user_id: userId,
        $or: [{ workspaceId: null }, { workspaceId: { $exists: false } }],
    });
    const hostedRoomIds = (await roomModel
        .find({ $or: roomOr }, { room_id: 1 })
        .lean()).map((r) => r.room_id);

    let chatBytes = 0;
    if (hostedRoomIds.length) {
        const chatAgg = await messageModel.aggregate([
            { $match: { roomId: { $in: hostedRoomIds }, fileSize: { $gt: 0 } } },
            { $group: { _id: null, total: { $sum: '$fileSize' } } },
        ]);
        chatBytes = Number(chatAgg[0]?.total || 0);
    }

    // Uploads not (yet) attached to a chat message, meeting cover images, and
    // finished recordings — all billed to this user.
    const storageObjectModel = (await import('./storageObjectModel')).default;
    const recordingModel = (await import('./recordingModel')).default;
    const [ledgerAgg, recAgg] = await Promise.all([
        storageObjectModel.aggregate([
            { $match: { billingUserId: userId, $or: [{ kind: 'room_image' }, { kind: 'chat', posted: false }] } },
            { $group: { _id: null, total: { $sum: '$bytes' } } },
        ]),
        recordingModel.aggregate([
            { $match: { billingUserId: userId, sizeBytes: { $gt: 0 } } },
            { $group: { _id: null, total: { $sum: '$sizeBytes' } } },
        ]),
    ]);
    const ledgerBytes = Number(ledgerAgg[0]?.total || 0);
    const recordingBytes = Number(recAgg[0]?.total || 0);

    const usedBytes = songBytes + chatBytes + ledgerBytes + recordingBytes;
    if (usedBytes + Number(incomingBytes || 0) > capBytes) {
        return {
            allowed: false,
            reason: `Your ${plan.title} plan includes ${capMB >= 1024 ? `${(capMB / 1024).toFixed(0)} GB` : `${capMB} MB`} of storage. You've used ${(usedBytes / (1024 * 1024)).toFixed(1)} MB. Upgrade for more.`,
            plan,
            capBytes,
            usedBytes,
        };
    }
    return { allowed: true, plan, capBytes, usedBytes };
}

/**
 * Check whether the user's plan permits recording.
 */
export async function canRecord(userId) {
    const plan = await resolveUserPlan(userId);
    if (!plan.canRecord) {
        return { allowed: false, reason: `Your plan (${plan.title}) doesn't include recording. Upgrade to enable it.` };
    }
    return { allowed: true, plan };
}

/**
 * True when the S3-compatible bucket LiveKit Egress writes recordings to is
 * configured. Without it recording can't work regardless of plan.
 */
export function isRecordingConfigured() {
    return !!(process.env.S3_BUCKET && process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY);
}

/**
 * The user whose plan pays for a room: the workspace owner for workspace rooms,
 * otherwise the room creator. Mirrors the storage-billing rule in canUpload.
 */
export async function resolveBillingUserId(room) {
    if (!room) return null;
    if (room.workspaceId) {
        try {
            const workspaceModel = (await import('./workspaceModel')).default;
            await connectDB();
            const ws = await workspaceModel.findById(room.workspaceId, { ownerUserId: 1 }).lean();
            if (ws?.ownerUserId) return ws.ownerUserId;
        } catch {
            /* fall through to the creator */
        }
    }
    return room.user_id || null;
}

/** DB key ('free', 'starter', ...) for a plan record returned by getPlan. */
export function planKeyOf(plan) {
    return Object.keys(planslist).find((k) => planslist[k] === plan) || 'free';
}

/**
 * Pre-flight check before issuing a LiveKit token to a non-host joiner.
 * Resolves the host's plan and asks LiveKit for the current participant count
 * for the room; rejects if admitting one more would exceed the host's plan cap.
 *
 * The host themselves should bypass this (they need to manage admissions even
 * at the cap). Caller already knows isHost, so we don't re-check here.
 *
 *   const guard = await canJoinRoom(room_id);
 *   if (!guard.allowed) return NextResponse.json({ error: guard.reason, code: 'plan_capacity' }, { status: 402 });
 */
export async function canJoinRoom(roomId) {
    if (!roomId) return { allowed: false, reason: 'Missing room id.' };

    await connectDB();
    const roomDoc = await roomModel.findOne({ room_id: roomId }, { user_id: 1, workspaceId: 1 }).lean();
    if (!roomDoc) return { allowed: false, reason: 'Room not found.' };

    const { plan, cap } = await roomCapFor(roomDoc);

    // Effectively unlimited — skip the LiveKit roundtrip.
    if (!cap || cap >= UNLIMITED_PARTICIPANT_THRESHOLD) {
        return { allowed: true, plan, cap, current: null };
    }

    const svc = livekitService();
    if (!svc) {
        return { allowed: false, unavailable: true, plan, cap, current: null, reason: CAPACITY_UNKNOWN };
    }

    let current = 0;
    try {
        // listRooms with a name filter returns at most one room; if the room
        // hasn't been created on LiveKit yet (first joiner) numParticipants
        // defaults to 0 — that's correct: we're admitting #1.
        const rooms = await svc.listRooms([roomId]);
        if (rooms && rooms.length) {
            current = Number(rooms[0]?.numParticipants || 0);
        }
    } catch (err) {
        // Fail closed: if we can't count, we can't promise the cap holds.
        console.error('canJoinRoom listRooms failed:', err?.message);
        return { allowed: false, unavailable: true, plan, cap, current: null, reason: CAPACITY_UNKNOWN };
    }

    // Tokens handed out in the last few seconds whose holders haven't
    // connected yet aren't in numParticipants — count them too, so a burst of
    // simultaneous joins can't all slip under the cap.
    const pending = pendingJoins(roomId);
    if (current + pending >= cap) {
        return {
            allowed: false,
            reason: `This room is on the ${plan.title} plan, which is capped at ${cap} participants. Ask the host to upgrade for more capacity.`,
            plan,
            cap,
            current,
        };
    }
    notePendingJoin(roomId);
    return { allowed: true, plan, cap, current };
}

const CAPACITY_UNKNOWN = "We couldn't check how many people are in this meeting. Please try again in a moment.";

function livekitService() {
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const wsUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
    if (!apiKey || !apiSecret || !wsUrl) return null;
    return new RoomServiceClient(wsUrl.replace(/^ws/, 'http'), apiKey, apiSecret);
}

// roomId → timestamps of tokens issued but probably not connected yet.
const PENDING_JOIN_MS = 20_000;
const pendingJoinMap = globalThis.__pendingJoins || (globalThis.__pendingJoins = new Map());
function pendingJoins(roomId, now = Date.now()) {
    const list = (pendingJoinMap.get(roomId) || []).filter((t) => now - t < PENDING_JOIN_MS);
    if (list.length) pendingJoinMap.set(roomId, list); else pendingJoinMap.delete(roomId);
    return list.length;
}
function notePendingJoin(roomId, now = Date.now()) {
    const list = pendingJoinMap.get(roomId) || [];
    list.push(now);
    pendingJoinMap.set(roomId, list);
}
/** Test hook. */
export function _resetPendingJoins() { pendingJoinMap.clear(); }

/**
 * The participant cap for a room: the larger of the creator's plan and, for a
 * workspace room, the workspace owner's plan (the owner pays for the team).
 */
export async function roomCapFor(roomDoc) {
    const creatorPlan = await resolveUserPlan(roomDoc.user_id);
    let plan = creatorPlan;
    const ownerId = roomDoc.workspaceId ? await resolveBillingUserId(roomDoc) : null;
    if (ownerId && ownerId !== roomDoc.user_id) {
        const ownerPlan = await resolveUserPlan(ownerId);
        if ((ownerPlan.participantCap || 0) > (creatorPlan.participantCap || 0)) plan = ownerPlan;
    }
    return { plan, cap: plan.participantCap || 0 };
}

/**
 * Create the LiveKit room ahead of the first join with maxParticipants set,
 * so LiveKit itself refuses connections past the cap (the token-time check
 * can't see people who hold a token but haven't connected yet). +2 leaves room
 * for the host (exempt from the cap) and a recording bot. A room that already
 * exists keeps its settings, so this only takes effect on first creation.
 */
export async function ensureLiveKitRoom(roomId, cap) {
    if (!cap || cap >= UNLIMITED_PARTICIPANT_THRESHOLD) return;
    const svc = livekitService();
    if (!svc) return;
    try {
        await svc.createRoom({ name: roomId, maxParticipants: cap + 2 });
    } catch (err) {
        console.error('ensureLiveKitRoom failed', roomId, err?.message);
    }
}

/**
 * Idle / auto-end policy for a plan.
 *
 *   warnMin → minutes of inactivity before participants see a "closing soon" warning.
 *   endMin  → minutes of inactivity before the room is auto-ended (recordings
 *             stopped, everyone disconnected, LiveKit room torn down).
 *
 * Free is aggressive to protect infra; paid tiers get a longer leash so
 * "unlimited meetings" stays practical without abandoned rooms burning capacity.
 * Keyed on price so legacy/aliased plan keys (plus, ministry_pro, …) resolve
 * correctly without per-plan config.
 */
export function getIdlePolicy(plan) {
    const isFree = !plan || !plan.price;
    return isFree
        ? { warnMin: 5, endMin: 10 }
        : { warnMin: 15, endMin: 30 };
}

/**
 * Compute end_time honoring the plan's per-meeting duration cap.
 * Used by create-room so we never persist an end_time that exceeds the plan.
 * Returns null for plans with unlimited duration (min === 0): the room then
 * has no time limit and ends only when the host ends it or the idle sweep
 * closes it.
 */
export function computePlanEndTime(plan, fromDate = new Date()) {
    if (!plan) plan = planslist.free;
    if (plan.min === 0) return null;
    const minutes = plan.min || planslist.free.min;
    return new Date(fromDate.getTime() + minutes * 60 * 1000);
}

/** UTC string for a room's end_time field, or null when unlimited. */
export function planEndTimeString(plan, fromDate = new Date()) {
    const end = computePlanEndTime(plan, fromDate);
    return end ? end.toUTCString() : null;
}
