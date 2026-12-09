import { NextResponse } from "next/server";
import connectDB from "@/lib/connnectDB";
import prayerRequestModel from "@/lib/prayerRequestModel";
import roomModel from "@/lib/roomModel";
import { notify } from "@/lib/notify";
import { hasPermission } from "@/lib/permissions";
import { requireUser, requireMember, isRoomHost, forbidden } from "@/lib/auth";
import { badRequest, isObjectId, serverError, roomWriteLimit, notifyThrottle } from "@/lib/requestGuards";
import { requireParticipant } from "@/lib/livekitAuth";

/**
 * GET: Fetch prayer requests. Auth required.
 * Modes:
 *   - ?workspace_id=...   → the workspace's requests (prayerRequests:view;
 *                           private ones only with prayerRequests:manage)
 *   - ?roomId=...         → one room's requests (room host sees all; people
 *                           in the meeting / workspace viewers only public
 *                           ones; anyone else nothing)
 *   - (neither)           → requests across the caller's own personal rooms
 * Optional: visibility ('public'|'private'|'all'), status, prayed_by, limit.
 * `host_user_id` is accepted for old clients but ignored.
 */
export const GET = async (req) => {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;

        const { searchParams } = new URL(req.url);
        const roomId = searchParams.get('roomId');
        const workspaceId = searchParams.get('workspace_id');
        const visibility = searchParams.get('visibility') || 'all';
        const status = searchParams.get('status');
        const prayedBy = searchParams.get('prayed_by');
        const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '100', 10) || 100, 1), 500);

        await connectDB();
        const filter = {};
        let visibilityCap = null;

        if (workspaceId) {
            if (!isObjectId(workspaceId)) return badRequest('Invalid workspace_id');
            const denied = await requireMember(workspaceId, userId, 'prayerRequests', 'view');
            if (denied) return denied;
            const canManage = await hasPermission({ workspaceId, userId, resource: 'prayerRequests', action: 'manage' });
            if (!canManage) visibilityCap = 'public';
            filter.workspaceId = workspaceId;
            if (roomId) filter.roomId = String(roomId);
        } else if (roomId) {
            const room = await roomModel.findOne({ room_id: String(roomId) }).lean();
            if (!room) return NextResponse.json({ success: true, requests: [] }, { status: 200 });
            const host = await isRoomHost(room, userId);
            if (!host) {
                // Only people in the meeting (LiveKit token / admit key) or
                // workspace members who can view it — a room id alone isn't
                // enough (personal room ids are the host's user id).
                const { participant } = await requireParticipant(req, room.room_id, { room, allowViewers: true, allowEnded: true });
                if (!participant) return NextResponse.json({ success: true, requests: [] }, { status: 200 });
                visibilityCap = 'public';
            }
            filter.roomId = room.room_id;
        } else {
            // Personal scope: the caller's own non-workspace rooms.
            const rooms = await roomModel.find({ user_id: userId }, { room_id: 1 }).lean();
            const roomIds = rooms.map((r) => r.room_id);
            if (roomIds.length === 0) {
                return NextResponse.json({ success: true, requests: [] }, { status: 200 });
            }
            filter.roomId = { $in: roomIds };
        }

        // Apply user-requested visibility filter, capped by permission.
        if (visibility === 'public' || visibility === 'private') {
            if (visibilityCap && visibility !== visibilityCap) {
                return NextResponse.json({ success: true, requests: [] }, { status: 200 });
            }
            filter.visibility = visibility;
        } else if (visibilityCap) {
            filter.visibility = visibilityCap;
        }

        // The Supported tab sends `prayed_by=<user.id>` instead of a status. It
        // unions requests the user heart-tapped with requests globally marked
        // supported (status === 'prayed').
        if (prayedBy) {
            filter.$or = [{ prayedBy: userId }, { status: 'prayed' }];
        } else if (status && ['pending', 'prayed', 'archived'].includes(status)) {
            filter.status = status;
        }

        const requests = await prayerRequestModel.find(filter)
            .sort({ timestamp: -1 })
            .limit(limit)
            .lean();

        return NextResponse.json({ success: true, requests }, { status: 200 });
    } catch (error) {
        console.error("GET /api/v1/prayer-request error:", error);
        return serverError('Could not load prayer requests');
    }
};

/**
 * POST: Submit a new prayer request from inside a meeting.
 *   headers: X-LiveKit-Token (or X-Admit-Key / host session) — guests OK,
 *   the token proves participation.
 *   { roomId, content, visibility?, senderName? }
 * senderId comes from the verified participant identity (body senderId is
 * ignored); senderName from the token name (body senderName is used only as a
 * fallback, e.g. "Anonymous"). 5/min per IP+room. The host is notified at most
 * once per room per minute.
 */
export const POST = async (req) => {
    try {
        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
        }
        const { roomId, senderName, content, visibility } = body || {};

        if (!roomId || typeof roomId !== 'string' || typeof content !== 'string' || !content.trim()) {
            return badRequest("Missing required fields");
        }

        await connectDB();
        const parentRoom = await roomModel.findOne(
            { room_id: String(roomId) },
            { room_id: 1, workspaceId: 1, user_id: 1, endedAt: 1, endedReason: 1, cohostIdentities: 1 }
        ).lean();
        if (!parentRoom) {
            return NextResponse.json({ success: false, message: "Meeting not found" }, { status: 404 });
        }
        const { participant, response } = await requireParticipant(req, String(roomId), { room: parentRoom });
        if (response) return response;
        const limited = roomWriteLimit(req, { scope: 'prayer', roomId, identity: participant.identity, limit: 5 });
        if (limited) return limited;

        // Signed-in participants are attributed by their Clerk id (dashboards
        // filter on it); guests by their LiveKit / waiting-room identity.
        const resolvedSenderId = (participant.userId || participant.identity || 'guest').toString().slice(0, 100);
        const nameFromBody = typeof senderName === 'string' ? senderName.trim() : '';
        // Let a participant submit anonymously, but never under someone else's name.
        const resolvedName = nameFromBody.toLowerCase() === 'anonymous' ? 'Anonymous' : (participant.name || nameFromBody || 'Anonymous');

        // Inherit workspaceId from the room so dashboards can scope without joins.
        const created = await prayerRequestModel.create({
            roomId: String(roomId),
            workspaceId: parentRoom.workspaceId || null,
            senderId: resolvedSenderId,
            senderName: String(resolvedName).slice(0, 100),
            content: content.trim().slice(0, 1000),
            visibility: visibility === 'public' ? 'public' : 'private',
        });

        // Fan-out: notify the room's host so the bell badge updates.
        if (parentRoom.user_id && notifyThrottle(`prayer:${parentRoom.room_id}`)) {
            await notify({
                userId: parentRoom.user_id,
                type: 'prayer.new',
                title: '🙏 New prayer request',
                body: `${created.senderName}: ${created.content.slice(0, 120)}${created.content.length > 120 ? '…' : ''}`,
                link: '/dashboard/prayer-requests',
                icon: '🙏',
            });
        }

        return NextResponse.json({ success: true, request: created }, { status: 201 });
    } catch (error) {
        console.error("POST /api/v1/prayer-request error:", error);
        return serverError('Could not submit prayer request');
    }
};

/**
 * PATCH (auth required): two flows discriminated by the body shape.
 *
 *   { id, action: 'togglePray' }
 *     → toggles the CALLER in the request's prayedBy array. Needs
 *       prayerRequests.view (workspace rows) or room host (personal rows).
 *
 *   { id, status }
 *     → updates the global status (pending/prayed/archived). Needs
 *       prayerRequests.manage (workspace rows) or room host (personal rows).
 *
 * Any body `user_id` is accepted for old clients but ignored.
 */
export const PATCH = async (req) => {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;

        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
        }
        const { id, action, status } = body || {};
        if (!id) return badRequest("id is required");
        if (!isObjectId(String(id))) return badRequest("Invalid id");

        await connectDB();
        const existing = await prayerRequestModel.findById(id, { workspaceId: 1, prayedBy: 1, roomId: 1, visibility: 1 }).lean();
        if (!existing) {
            return NextResponse.json({ success: false, message: "Prayer request not found" }, { status: 404 });
        }

        const allowed = async (perm) => {
            if (existing.workspaceId) {
                const wsId = String(existing.workspaceId);
                if (!(await hasPermission({ workspaceId: wsId, userId, resource: 'prayerRequests', action: perm }))) return false;
                // View-only members never see private requests, so they can't act on them.
                if (perm === 'view' && existing.visibility === 'private') {
                    return hasPermission({ workspaceId: wsId, userId, resource: 'prayerRequests', action: 'manage' });
                }
                return true;
            }
            return isRoomHost(existing.roomId, userId);
        };

        if (action === 'togglePray') {
            if (!(await allowed('view'))) return forbidden();
            const isPraying = (existing.prayedBy || []).includes(userId);
            const update = isPraying
                ? { $pull: { prayedBy: userId } }
                : { $addToSet: { prayedBy: userId } };
            const updated = await prayerRequestModel.findByIdAndUpdate(id, update, { new: true });
            return NextResponse.json({ success: true, request: updated, praying: !isPraying }, { status: 200 });
        }

        if (!['pending', 'prayed', 'archived'].includes(status)) {
            return badRequest("Invalid status");
        }
        if (!(await allowed('manage'))) return forbidden('Your role does not allow this action');

        // When marking supported, also record the caller's personal support so
        // the request shows up on their "Supported" tab.
        const updateOp =
            status === 'prayed'
                ? { $set: { status }, $addToSet: { prayedBy: userId } }
                : { status };
        const updated = await prayerRequestModel.findByIdAndUpdate(id, updateOp, { new: true });
        return NextResponse.json({ success: true, request: updated }, { status: 200 });
    } catch (error) {
        console.error("PATCH /api/v1/prayer-request error:", error);
        return serverError('Could not update prayer request');
    }
};
