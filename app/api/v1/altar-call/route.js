import { NextResponse } from "next/server";
import { isIdString, isObjectId } from '@/lib/requestGuards';
import connectDB from "@/lib/connnectDB";
import altarCallModel from "@/lib/altarCallModel";
import roomModel from "@/lib/roomModel";
import { notify } from "@/lib/notify";
import { getCallerId, requireMember, forbidden, unauthorized } from "@/lib/auth";
import { isRoomHostOrCohost } from "@/lib/livekitAuth";

/**
 * Altar Call API.
 *
 * Host actions: a host of the room (Clerk session / Bearer) or a promoted
 * co-host (verified X-LiveKit-Token identity, or signed-in `user:<id>`, in
 * room.cohostIdentities). `hostUserId` in bodies/queries is ignored.
 *
 * POST   { action: 'start', roomId, type, prompt }
 *        Starts an altar call for the room (idempotent per room).
 * PATCH  { id, status: 'closed' }
 *        Closes an altar call. Returns the closed row with full responder list.
 * GET    ?roomId=...            in-call active call. Hosts get the responder
 *                               list; everyone else gets the prompt + a count.
 * GET    ?workspace_id=...      dashboard history (member with meetings:view)
 * GET    (signed in, no params) dashboard history of calls the caller hosted
 */

const VALID_TYPES = ['salvation', 'rededication', 'healing', 'prayer', 'baptism', 'custom'];

/** Strip other responders' names/notes for non-hosts — they can be sensitive.
 *  The caller's own response (signed-in) is kept so clients can tell they already responded. */
function publicCall(call, callerId) {
    if (!call) return call;
    const { responders, ...rest } = call;
    const list = Array.isArray(responders) ? responders : [];
    return { ...rest, responders: callerId ? list.filter((r) => r.userId === callerId) : [], responderCount: list.length };
}

async function authorizeHost(roomId, req) {
    const room = await roomModel.findOne({ room_id: String(roomId) }).lean();
    if (!room) return { ok: false, status: 404, message: 'Room not found' };
    const role = await isRoomHostOrCohost(room, req);
    if (!role.ok) {
        const anon = !role.authenticated;
        return { ok: false, status: anon ? 401 : 403, message: anon ? 'Sign in required' : 'Forbidden — host only' };
    }
    return { ok: true, room, role };
}

export async function GET(req) {
    try {
        await connectDB();
        const { searchParams } = new URL(req.url);
        const roomId = searchParams.get('roomId');
        const workspaceId = searchParams.get('workspace_id');
        const limit = Math.min(parseInt(searchParams.get('limit') || '50', 10) || 50, 200);
        const callerId = getCallerId(req);

        if (roomId) {
            // In-call lookup: return the latest active call (or null) so re-joiners see it.
            const active = await altarCallModel.findOne({ roomId, status: 'active' })
                .sort({ startedAt: -1 })
                .lean();
            if (!active) return NextResponse.json({ success: true, call: null }, { status: 200 });
            const host = (await isRoomHostOrCohost(String(roomId), req)).ok;
            return NextResponse.json({ success: true, call: host ? active : publicCall(active, callerId) }, { status: 200 });
        }

        if (!callerId) {
            return NextResponse.json({ success: false, message: 'Sign in required' }, { status: 401 });
        }
        const filter = {};
        if (workspaceId) {
            const denied = await requireMember(workspaceId, callerId, 'meetings', 'view');
            if (denied) return denied;
            filter.workspaceId = workspaceId;
        } else {
            filter.hostUserId = callerId;
        }

        const calls = await altarCallModel.find(filter)
            .sort({ startedAt: -1 })
            .limit(limit)
            .lean();

        return NextResponse.json({ success: true, calls }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/altar-call error:', error);
        return NextResponse.json({ success: false, message: 'Could not load altar calls' }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        await connectDB();
        const body = await req.json().catch(() => ({}));
        const { action } = body || {};

        if (action === 'start') {
            const { roomId, type, prompt } = body;
            if (!isIdString(roomId)) return NextResponse.json({ success: false, message: 'Invalid room id' }, { status: 400 });
            if (!roomId || !type || typeof prompt !== 'string' || !prompt.trim()) {
                return NextResponse.json({ success: false, message: 'roomId, type, prompt required' }, { status: 400 });
            }
            const auth = await authorizeHost(roomId, req);
            if (!auth.ok) return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });

            // Idempotency: only one active call per room. Return existing if present.
            const existing = await altarCallModel.findOne({ roomId, status: 'active' }).lean();
            if (existing) {
                return NextResponse.json({ success: true, call: existing, alreadyRunning: true }, { status: 200 });
            }

            const safeType = VALID_TYPES.includes(type) ? type : 'custom';
            const created = await altarCallModel.create({
                roomId,
                workspaceId: auth.room.workspaceId || null,
                // Signed-in caller, else (guest co-host) the room owner.
                hostUserId: auth.role.callerId || auth.room.user_id,
                type: safeType,
                prompt: prompt.trim().slice(0, 500),
                status: 'active',
            });
            return NextResponse.json({ success: true, call: created }, { status: 201 });
        }

        return NextResponse.json({ success: false, message: 'Unknown action' }, { status: 400 });
    } catch (error) {
        console.error('POST /api/v1/altar-call error:', error);
        return NextResponse.json({ success: false, message: 'Could not start the altar call' }, { status: 500 });
    }
}

export async function PATCH(req) {
    try {
        await connectDB();
        const { id, status } = await req.json().catch(() => ({}));
        if (!isObjectId(id)) return NextResponse.json({ success: false, message: 'Invalid id' }, { status: 400 });
        if (!id || status !== 'closed') {
            return NextResponse.json({ success: false, message: 'id and status=closed required' }, { status: 400 });
        }
        const call = await altarCallModel.findById(id).lean().catch(() => null);
        if (!call) return NextResponse.json({ success: false, message: 'Not found' }, { status: 404 });
        const auth = await authorizeHost(call.roomId, req);
        if (!auth.ok) {
            return auth.status === 401 ? unauthorized() : auth.status === 403 ? forbidden(auth.message) : NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
        }
        const updated = await altarCallModel.findByIdAndUpdate(
            id,
            { status: 'closed', endedAt: new Date() },
            { new: true }
        );
        // Notify the host who ran it with the count for follow-up.
        try {
            await notify({
                userId: call.hostUserId,
                type: 'system',
                title: '✝️ Altar call closed',
                body: `${updated.responders?.length || 0} responder${updated.responders?.length === 1 ? '' : 's'} for ${updated.type} — ready for follow-up.`,
                link: '/dashboard',
                icon: '✝️',
            });
        } catch (e) {
            console.error('altar.closed notify failed:', e?.message);
        }
        return NextResponse.json({ success: true, call: updated }, { status: 200 });
    } catch (error) {
        console.error('PATCH /api/v1/altar-call error:', error);
        return NextResponse.json({ success: false, message: 'Could not close the altar call' }, { status: 500 });
    }
}
