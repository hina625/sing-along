import { NextResponse } from "next/server";
import connectDB from "@/lib/connnectDB";
import noteModel from "@/lib/noteModel";
import roomModel from "@/lib/roomModel";
import { notify } from "@/lib/notify";
import { getCallerId, requireUser, requireMember, isRoomHost, forbidden, unauthorized } from "@/lib/auth";
import { requireParticipant, isRoomHostOrCohost } from "@/lib/livekitAuth";
import { roomWriteLimit, notifyThrottle } from "@/lib/requestGuards";

/**
 * Per-meeting shared notes.
 *
 * Identity always comes from the Clerk session (cookie / Bearer); any
 * authorUserId / callerUserId / host_user_id sent by the client is ignored.
 *
 * GET    ?roomId=...               in-call list (panel) — meeting participants
 *                                  (X-LiveKit-Token / X-Admit-Key / host), or a
 *                                  workspace member with meetings:view
 * GET    ?workspace_id=...         dashboard list for a workspace (member with meetings:view)
 * GET    (signed in, no params)    dashboard list across the caller's own rooms
 * POST   { roomId, content }       add a note (participants, guests included).
 *                                  authorName comes from the verified token name
 *                                  (body authorName only used for a host's own
 *                                  session without a token). 20/min per IP+room.
 * PATCH  { id, pinned }            pin/unpin (host or co-host)
 * DELETE { id }                    delete (signed-in author or host)
 */

async function getRoom(roomId) {
    return roomModel.findOne(
        { room_id: roomId },
        { room_id: 1, user_id: 1, workspaceId: 1, endedAt: 1, endedReason: 1, cohostIdentities: 1 }
    ).lean();
}

export async function GET(req) {
    try {
        await connectDB();
        const { searchParams } = new URL(req.url);
        const roomId = searchParams.get('roomId');
        const workspaceId = searchParams.get('workspace_id');
        const limit = Math.min(parseInt(searchParams.get('limit') || '200', 10) || 200, 500);

        const filter = {};
        if (roomId) {
            const { response } = await requireParticipant(req, roomId, { allowViewers: true, allowEnded: true });
            if (response) return response;
            filter.roomId = roomId;
        } else {
            const callerId = getCallerId(req);
            if (!callerId) {
                return NextResponse.json({ success: false, message: 'Sign in required' }, { status: 401 });
            }
            if (workspaceId) {
                const denied = await requireMember(workspaceId, callerId, 'meetings', 'view');
                if (denied) return denied;
                filter.workspaceId = workspaceId;
            } else {
                // The caller's own rooms only — never an empty filter.
                const rooms = await roomModel.find({ user_id: callerId }, { room_id: 1 }).lean();
                const roomIds = rooms.map((r) => r.room_id);
                if (roomIds.length === 0) return NextResponse.json({ success: true, notes: [] }, { status: 200 });
                filter.roomId = { $in: roomIds };
            }
        }

        // Pinned first, then chronological.
        const notes = await noteModel
            .find(filter)
            .sort({ pinned: -1, timestamp: 1 })
            .limit(limit)
            .lean();

        return NextResponse.json({ success: true, notes }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/notes error:', error);
        return NextResponse.json({ success: false, message: 'Could not load notes' }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        await connectDB();
        const { roomId, authorName, content } = await req.json().catch(() => ({}));
        if (typeof roomId !== 'string' || !roomId || roomId.length > 200 || typeof content !== 'string' || !content.trim()) {
            return NextResponse.json({ success: false, message: 'roomId and content are required' }, { status: 400 });
        }
        const room = await getRoom(roomId);
        if (!room) {
            return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
        }
        const { participant, response } = await requireParticipant(req, roomId, { room });
        if (response) return response;
        const limited = roomWriteLimit(req, { scope: 'notes', roomId, identity: participant.identity, limit: 20 });
        if (limited) return limited;
        const authorUserId = participant.userId || null;
        const fallbackName = participant.via === 'host' && typeof authorName === 'string' ? authorName.trim() : '';
        const cleanAuthor = (participant.name || fallbackName || (participant.isHost ? 'Host' : 'Guest')).toString().trim().slice(0, 80) || 'Guest';
        const note = await noteModel.create({
            roomId,
            workspaceId: room.workspaceId || null,
            authorUserId,
            authorName: cleanAuthor,
            content: content.trim().slice(0, 4000),
        });

        // Notify the host when someone else added the note.
        if (room.user_id && authorUserId !== room.user_id && notifyThrottle(`note:${roomId}`)) {
            try {
                await notify({
                    userId: room.user_id,
                    type: 'system',
                    title: '📝 New meeting note',
                    body: `${note.authorName}: ${note.content.slice(0, 120)}${note.content.length > 120 ? '…' : ''}`,
                    link: `/meeting/${roomId}`,
                    icon: '📝',
                });
            } catch (e) {
                console.error('note.added notify failed:', e?.message);
            }
        }

        return NextResponse.json({ success: true, note }, { status: 201 });
    } catch (error) {
        console.error('POST /api/v1/notes error:', error);
        return NextResponse.json({ success: false, message: 'Could not save the note' }, { status: 500 });
    }
}

async function readIdFromRequest(req) {
    const body = await req.json().catch(() => ({}));
    const id = body?.id || new URL(req.url).searchParams.get('id');
    return { body: body || {}, id };
}

export async function PATCH(req) {
    try {
        await connectDB();
        const { body, id } = await readIdFromRequest(req);
        if (!id || typeof body.pinned !== 'boolean') {
            return NextResponse.json({ success: false, message: 'id and pinned required' }, { status: 400 });
        }
        const note = await noteModel.findById(id).lean().catch(() => null);
        if (!note) return NextResponse.json({ success: false, message: 'Note not found' }, { status: 404 });
        const room = await getRoom(note.roomId);
        if (!room) return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
        const role = await isRoomHostOrCohost(room, req);
        if (!role.ok) {
            return role.authenticated ? forbidden('Forbidden — host only') : unauthorized();
        }
        const updated = await noteModel.findByIdAndUpdate(id, { pinned: body.pinned }, { new: true });
        return NextResponse.json({ success: true, note: updated }, { status: 200 });
    } catch (error) {
        console.error('PATCH /api/v1/notes error:', error);
        return NextResponse.json({ success: false, message: 'Could not update the note' }, { status: 500 });
    }
}

export async function DELETE(req) {
    try {
        const { userId: callerId, error } = requireUser(req);
        if (error) return error;
        await connectDB();
        const { id } = await readIdFromRequest(req);
        if (!id) {
            return NextResponse.json({ success: false, message: 'id required' }, { status: 400 });
        }
        const note = await noteModel.findById(id).lean().catch(() => null);
        if (!note) return NextResponse.json({ success: false, message: 'Note not found' }, { status: 404 });
        const isAuthor = !!note.authorUserId && note.authorUserId === callerId;
        const isHost = isAuthor ? false : await isRoomHost(note.roomId, callerId);
        if (!isAuthor && !isHost) {
            return forbidden('Forbidden — author or host only');
        }
        await noteModel.findByIdAndDelete(id);
        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error('DELETE /api/v1/notes error:', error);
        return NextResponse.json({ success: false, message: 'Could not delete the note' }, { status: 500 });
    }
}
