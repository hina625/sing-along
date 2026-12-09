const { NextResponse } = require("next/server")
import connectDB from '@/lib/connnectDB'
import roomModel, { BREAKOUT_CHILD_RE, roomLifecycle } from '@/lib/roomModel';
import workspaceModel from '@/lib/workspaceModel';
import waitingRoomModel from '@/lib/waitingRoomModel';
import breakoutSessionModel from '@/lib/breakoutSessionModel';
import messageModel from '@/lib/messageModel';
import noteModel from '@/lib/noteModel';
import altarCallModel from '@/lib/altarCallModel';
import { canStartMeeting, canUpload, planEndTimeString, resolveUserPlan, planKeyOf, dayKey, resolveBillingUserId } from '@/lib/planLimits';
import storageObjectModel from '@/lib/storageObjectModel';
import { parseChatFileUrl } from '@/lib/messageModel';
import { requirePermission } from '@/lib/permissions';
import { getCallerId, requireUser, isRoomHost, publicRoom, forbidden } from '@/lib/auth';
import cloudinary from 'cloudinary';
import { randomUUID } from 'crypto';

/**
 * Rooms (meetings).
 *
 * POST   create a room. Signed-in only; the creator is the session user (any
 *        `user_id` in the body is ignored).
 *        { workspaceId?, mode?, room_id?, isSchedule?, scheduleTime?, description?,
 *          status?, image?, passcodeEnabled?, passcode? }
 *        start/end are computed server-side from the creator's plan.
 * GET    ?room_id=   → { room, isHost }. Non-hosts get publicRoom() (no passcode,
 *        no creator id).
 * PUT    ?room_id=   host only.
 *        { action: 'start' }  (default — also what legacy {start_time,end_time}
 *          bodies mean) starts/restarts the meeting now: fresh plan-length
 *          window, clears any previous end.
 *        { action: 'edit', description?, scheduleTime?, status? } edits a
 *          scheduled meeting that hasn't started.
 * DELETE ?room_id=   host only — deletes (or cancels) any meeting that is not
 *        currently live (409 code 'meeting_live' → "End the meeting first").
 *        Personal rooms can't be deleted (400). Also removes the room's
 *        waiting-room entries, breakout sessions + `<room_id>-bo-N` child rooms,
 *        chat messages, notes and altar calls. Donations, recordings and
 *        prayer requests are kept.
 */

function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const VALID_MODES = ['worship', 'business', 'hybrid'];
const VALID_STATUS = ['public', 'private'];
const ROOM_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_IMAGE_DATA_URL_CHARS = 7 * 1024 * 1024; // ~5 MB binary as base64
const MAX_SCHEDULE_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;
const SCHEDULE_SKEW_MS = 5 * 60 * 1000;

// Map a workspace mode to a sensible default room mode.
// Workspace 'community' falls back to 'hybrid' so room shows both toolsets.
function deriveModeFromWorkspace(wsMode) {
    if (wsMode === 'business') return 'business';
    if (wsMode === 'community' || wsMode === 'hybrid') return 'hybrid';
    return 'worship';
}

function withoutPasscode(room) {
    if (!room) return room;
    const obj = typeof room.toObject === 'function' ? room.toObject() : { ...room };
    delete obj.passcode;
    return obj;
}

function cleanText(v, max) {
    if (v == null) return null;
    const s = String(v).trim();
    return s ? s.slice(0, max) : null;
}

/** Accept only an https URL or a data:image/* (png/jpeg/gif/webp) under the size cap. */
function validateImage(image) {
    if (image == null || image === '') return { ok: true, value: null };
    if (typeof image !== 'string') return { ok: false, message: 'Invalid image' };
    if (/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(image)) {
        if (image.length > MAX_IMAGE_DATA_URL_CHARS) return { ok: false, message: 'Image must be 5 MB or smaller' };
        return { ok: true, value: image };
    }
    try {
        const u = new URL(image);
        if (u.protocol === 'https:' && image.length <= 2048) return { ok: true, value: image };
    } catch { /* fall through */ }
    return { ok: false, message: 'Image must be an https URL or an uploaded picture' };
}

function parseScheduleTime(v) {
    if (!v) return { ok: false, message: 'Pick a date and time for the meeting' };
    const d = new Date(v);
    if (isNaN(d.getTime())) return { ok: false, message: 'Invalid date/time' };
    const now = Date.now();
    if (d.getTime() < now - SCHEDULE_SKEW_MS) return { ok: false, message: 'Pick a date and time in the future' };
    if (d.getTime() > now + MAX_SCHEDULE_AHEAD_MS) return { ok: false, message: 'Meetings can be scheduled up to a year ahead' };
    return { ok: true, value: d };
}

const cloudinaryConfig = {
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
}
cloudinary.config(cloudinaryConfig);

export const POST = async (req) => {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;

        await connectDB()
        const body = await req.json().catch(() => ({}));
        const { workspaceId, mode, room_id, isSchedule, description, scheduleTime, status, image, passcodeEnabled, passcode } = body || {};

        // room_id: client-generated UUID, or the caller's own Clerk id for the
        // personal room. Never someone else's id (would squat their personal
        // room) and never a breakout-child name.
        if (room_id != null) {
            if (typeof room_id !== 'string' || !ROOM_ID_RE.test(room_id) || BREAKOUT_CHILD_RE.test(room_id)) {
                return NextResponse.json({ success: false, message: 'Invalid room id' }, { status: 400 });
            }
            if (room_id.startsWith('user_') && room_id !== userId) {
                return forbidden('You can only open your own personal room');
            }
        }
        const finalRoomId = room_id || randomUUID();

        // Idempotency: if a room with this room_id already exists, return it
        // without re-running the plan-cap check or creating a duplicate. This
        // covers flows like personal-room that lazily seed the row from
        // multiple call sites (Start Meeting + Send Invites).
        const existing = await roomModel.findOne({ room_id: finalRoomId }).lean();
        if (existing) {
            const host = await isRoomHost(existing, userId);
            return NextResponse.json(
                {
                    success: true,
                    message: 'Room already exists',
                    room: host ? withoutPasscode(existing) : publicRoom(existing),
                    alreadyExists: true,
                },
                { status: 200 }
            );
        }

        // Creating a room is a "manage meetings" action when scoped to a workspace.
        if (workspaceId) {
            const denied = await requirePermission({
                workspaceId, userId, resource: 'meetings', action: 'manage',
            });
            if (denied) return denied;
        }

        const scheduled = isSchedule === true;
        let startAt;
        let plan;
        if (scheduled) {
            const parsed = parseScheduleTime(scheduleTime);
            if (!parsed.ok) return NextResponse.json({ success: false, message: parsed.message }, { status: 400 });
            startAt = parsed.value;
            plan = await resolveUserPlan(userId);
        } else {
            // Plan gate: daily meeting cap + active subscription check.
            // Scheduled rooms don't count against today's quota until they start.
            const guard = await canStartMeeting(userId);
            if (!guard.allowed) {
                return NextResponse.json({ success: false, message: guard.reason }, { status: 402 });
            }
            plan = guard.plan;
            startAt = new Date();
        }
        // Meeting length always comes from the plan — client-sent end_time is ignored.
        const endAt = planEndTimeString(plan, startAt); // null = unlimited

        // Resolve a final mode: explicit param > workspace default > 'worship'.
        let finalMode = VALID_MODES.includes(mode) ? mode : null;
        if (!finalMode && workspaceId) {
            try {
                const ws = await workspaceModel.findById(workspaceId, { mode: 1 }).lean();
                if (ws?.mode) finalMode = deriveModeFromWorkspace(ws.mode);
            } catch (e) {
                console.error('mode derivation lookup failed:', e?.message);
            }
        }
        if (!finalMode) finalMode = 'worship';

        const img = validateImage(image);
        if (!img.ok) return NextResponse.json({ success: false, message: img.message }, { status: 400 });
        let imageUrl = null;
        let imagePublicId = null;
        let imageBytes = 0;
        // Cover images count toward the storage of whoever pays for the room.
        const imageBillingUserId = img.value?.startsWith('data:')
            ? await resolveBillingUserId({ user_id: userId, workspaceId: typeof workspaceId === 'string' && /^[a-f0-9]{24}$/i.test(workspaceId) ? workspaceId : null })
            : null;
        if (img.value?.startsWith('data:')) {
            const approxBytes = Math.floor((img.value.length - img.value.indexOf(',') - 1) * 3 / 4);
            const storageGuard = await canUpload(imageBillingUserId, approxBytes);
            if (!storageGuard.allowed) {
                return NextResponse.json({ success: false, message: storageGuard.reason, code: 'plan_storage_full' }, { status: 402 });
            }
        }
        if (img.value) {
            const result = await cloudinary.uploader.upload(img.value, { folder: 'hgsingalong_meetings', resource_type: 'image' });
            imageUrl = result.secure_url;
            imagePublicId = result.public_id;
            imageBytes = Number(result.bytes) || 0;
        }

        // Optional passcode protection set at creation. Only persist a code when
        // protection is explicitly enabled with a non-empty value.
        const code = cleanText(passcode, 64);
        const wantsPasscode = passcodeEnabled === true && !!code;

        const room = await roomModel.create({
            user_id: userId,
            workspaceId: workspaceId || null,
            mode: finalMode,
            room_id: finalRoomId,
            start_time: startAt,
            user_plan: planKeyOf(plan),
            end_time: endAt,
            isSchedule: scheduled,
            description: cleanText(description, 500),
            scheduleTime: scheduled ? startAt : (scheduleTime && !isNaN(new Date(scheduleTime).getTime()) ? new Date(scheduleTime) : null),
            status: VALID_STATUS.includes(status) ? status : 'private',
            passcodeEnabled: wantsPasscode,
            passcode: wantsPasscode ? code : null,
            image: { url: imageUrl, public_id: imagePublicId },
        });
        if (imagePublicId) {
            await storageObjectModel.create({
                billingUserId: imageBillingUserId || await resolveBillingUserId(room),
                kind: 'room_image',
                roomId: finalRoomId,
                url: imageUrl,
                publicId: imagePublicId,
                resourceType: 'image',
                bytes: imageBytes,
            }).catch((e) => console.error('storage ledger write failed', e?.message));
        }

        return NextResponse.json({ success: true, message: "Room Create Successfully", room: withoutPasscode(room) }, { status: 201 });
    } catch (error) {
        console.error('POST /api/v1/create-room error:', error);
        return NextResponse.json({ success: false, message: 'Could not create the meeting. Please try again.' }, { status: 500 })
    }

}


export const GET = async (req) => {
    try {
        await connectDB()
        const { searchParams } = new URL(req.url);
        const room_id = searchParams.get('room_id');
        if (!room_id) {
            return NextResponse.json({ success: false, message: 'room_id is required' }, { status: 400 });
        }
        const room = await roomModel.findOne({ room_id }).lean();
        if (!room) {
            return NextResponse.json({ success: true, room: null, isHost: false }, { status: 200 });
        }
        // This endpoint is read by every visitor on the join page: only the
        // host sees the creator id; nobody gets the passcode here (hosts read
        // it from /api/v1/meeting/passcode).
        const isHost = await isRoomHost(room, getCallerId(req));
        return NextResponse.json(
            { success: true, room: isHost ? withoutPasscode(room) : publicRoom(room), isHost },
            { status: 200 }
        );
    } catch (error) {
        console.error('GET /api/v1/create-room error:', error);
        return NextResponse.json({ success: false, message: 'Could not load the meeting' }, { status: 500 })
    }

}

async function loadRoomForHost(req) {
    const { userId, error } = requireUser(req);
    if (error) return { error };
    const room_id = new URL(req.url).searchParams.get('room_id');
    if (!room_id) {
        return { error: NextResponse.json({ success: false, message: 'room_id is required' }, { status: 400 }) };
    }
    await connectDB();
    const room = await roomModel.findOne({ room_id }).lean();
    if (!room) {
        return { error: NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 }) };
    }
    if (!(await isRoomHost(room, userId))) {
        return { error: forbidden('Only the host can change this meeting') };
    }
    return { userId, room, room_id };
}

export const PUT = async (req) => {
    try {
        const { error, room, room_id } = await loadRoomForHost(req);
        if (error) return error;
        const body = await req.json().catch(() => ({}));

        if (body?.action === 'edit') {
            // Only scheduled meetings that haven't started can be edited.
            if (!room.isSchedule) {
                return NextResponse.json({ success: false, message: 'This meeting has already started' }, { status: 409 });
            }
            const $set = {};
            if (body.description !== undefined) $set.description = cleanText(body.description, 500);
            if (body.status !== undefined) {
                if (!VALID_STATUS.includes(body.status)) {
                    return NextResponse.json({ success: false, message: 'Invalid visibility' }, { status: 400 });
                }
                $set.status = body.status;
            }
            if (body.scheduleTime !== undefined) {
                const parsed = parseScheduleTime(body.scheduleTime);
                if (!parsed.ok) return NextResponse.json({ success: false, message: parsed.message }, { status: 400 });
                const plan = await resolveUserPlan(room.user_id);
                $set.scheduleTime = parsed.value;
                $set.start_time = parsed.value;
                $set.end_time = planEndTimeString(plan, parsed.value);
                $set.reminderSent = false;
            }
            const updated = await roomModel.findOneAndUpdate({ room_id }, { $set }, { new: true }).lean();
            return NextResponse.json({ success: true, room: withoutPasscode(updated) }, { status: 200 });
        }

        // Start / restart now. The meeting length comes from the host's plan;
        // any client-sent start_time/end_time is ignored.
        // Already running (host re-entering): keep its clock, don't count it again.
        if (!room.isSchedule && !room.endedAt && (room.lastActivityAt || room.lastSeenAt)
            && !roomLifecycle(room).hasEnded) {
            return NextResponse.json({ success: true, room: withoutPasscode(room), running: true }, { status: 200 });
        }
        // A room that already ran today is a new meeting when started again:
        // it isn't excluded from the daily count, and the restart is tallied.
        const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
        const usedToday = !room.isSchedule && room.start_time && new Date(room.start_time) >= startOfDay
            && !!(room.lastActivityAt || room.lastSeenAt || room.endedAt);
        const guard = await canStartMeeting(room.user_id, usedToday ? {} : { excludeRoomId: room_id });
        if (!guard.allowed) {
            return NextResponse.json({ success: false, message: guard.reason }, { status: 402 });
        }
        const now = new Date();
        const today = dayKey(startOfDay);
        const restarts = usedToday
            ? { day: today, count: (room.restarts?.day === today ? room.restarts.count || 0 : 0) + 1 }
            : (room.restarts?.day === today ? room.restarts : { day: null, count: 0 });
        const updated = await roomModel.findOneAndUpdate(
            { room_id },
            {
                $set: {
                    start_time: now,
                    end_time: planEndTimeString(guard.plan, now),
                    user_plan: planKeyOf(guard.plan),
                    isSchedule: false,
                    // Fresh session: clear the previous end (personal rooms are
                    // reused) and idle bookkeeping. lastActivityAt stays null
                    // until the first participant heartbeat.
                    endedAt: null,
                    endedReason: null,
                    idleWarnedAt: null,
                    timeWarnedAt: null,
                    checkinDueAt: null,
                    checkinPromptedAt: null,
                    lastActivityAt: null,
                    lastSeenAt: null,
                    restarts,
                    cohostIdentities: [],
                },
            },
            { new: true }
        ).lean();

        return NextResponse.json({ success: true, room: withoutPasscode(updated) }, { status: 200 });
    } catch (error) {
        console.error('PUT /api/v1/create-room error:', error);
        return NextResponse.json({ success: false, message: 'Could not update the meeting. Please try again.' }, { status: 500 })
    }

}

export const DELETE = async (req) => {
    try {
        const { error, room, room_id } = await loadRoomForHost(req);
        if (error) return error;
        // Personal rooms (room_id === creator's Clerk id) are permanent.
        if (room_id === room.user_id) {
            return NextResponse.json(
                { success: false, message: "Your personal room can't be deleted" },
                { status: 400 }
            );
        }
        // Breakout children are managed through /api/v1/breakout.
        if (BREAKOUT_CHILD_RE.test(room_id)) {
            return NextResponse.json({ success: false, message: 'Invalid room id' }, { status: 400 });
        }
        if (roomLifecycle(room).isLive) {
            return NextResponse.json(
                { success: false, message: 'End the meeting first', code: 'meeting_live' },
                { status: 409 }
            );
        }
        const childRe = new RegExp(`^${escapeRegExp(room_id)}-bo-\\d+$`);
        // Collect the room's stored files before the rows that point at them go.
        const roomIds = { $in: [room_id, childRe] };
        const [fileMsgs, ledger] = await Promise.all([
            messageModel.find({ roomId: roomIds, fileUrl: { $ne: null } }, { roomId: 1, fileUrl: 1 }).lean(),
            storageObjectModel.find({ roomId: roomIds }, { publicId: 1, resourceType: 1 }).lean(),
        ]);
        await roomModel.deleteOne({ room_id });
        // Rows that are meaningless without the room. Donations, recordings and
        // prayer requests are kept (they stay referenced by room id).
        await Promise.all([
            waitingRoomModel.deleteMany({ room_id: { $in: [room_id, childRe] } }),
            breakoutSessionModel.deleteMany({ parentRoomId: room_id }),
            roomModel.deleteMany({ room_id: childRe }),
            messageModel.deleteMany({ roomId: { $in: [room_id, childRe] } }),
            noteModel.deleteMany({ roomId: { $in: [room_id, childRe] } }),
            altarCallModel.deleteMany({ roomId: { $in: [room_id, childRe] } }),
        ].map((p) => p.catch((e) => console.error('DELETE /api/v1/create-room cleanup failed:', e?.message))));
        // Delete the files from Cloudinary too, so they stop costing storage.
        const toDestroy = new Map();
        if (room.image?.public_id) toDestroy.set(room.image.public_id, 'image');
        for (const m of fileMsgs) {
            const parsed = parseChatFileUrl(m.fileUrl, m.roomId);
            if (parsed) toDestroy.set(parsed.publicId, parsed.resourceType);
        }
        for (const o of ledger) if (o.publicId) toDestroy.set(o.publicId, o.resourceType || 'image');
        await Promise.all([...toDestroy].map(([publicId, resource_type]) =>
            cloudinary.uploader.destroy(publicId, { resource_type }).catch((e) => console.error('cloudinary destroy failed', publicId, e?.message))));
        await storageObjectModel.deleteMany({ roomId: roomIds }).catch(() => {});
        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error('DELETE /api/v1/create-room error:', error);
        return NextResponse.json({ success: false, message: 'Could not delete the meeting. Please try again.' }, { status: 500 })
    }
}
