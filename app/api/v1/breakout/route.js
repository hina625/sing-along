import { NextResponse } from "next/server";
import { isIdString, isObjectId } from '@/lib/requestGuards';
import connectDB from "@/lib/connnectDB";
import breakoutSessionModel from "@/lib/breakoutSessionModel";
import roomModel from "@/lib/roomModel";
import { getCallerId, requireMember, forbidden, unauthorized } from "@/lib/auth";
import { requireParticipant, isRoomHostOrCohost } from "@/lib/livekitAuth";

/**
 * Breakout sessions API.
 *
 * Host actions: a host of the parent room (Clerk session / Bearer) or a
 * promoted co-host (verified X-LiveKit-Token identity for the parent room, or
 * signed-in `user:<id>`, in room.cohostIdentities). `hostUserId` in
 * bodies/queries is ignored.
 *
 * POST   { action: 'start', parentRoomId, groups: [{ name }, ...],
 *          assignments?: { [userId]: groupIndex } }
 *        Starts a breakout session. Creates child rooms named
 *        `<parentRoomId>-bo-<index>` and inserts shadow `room` rows (owned by
 *        the parent's creator) so the token + role machinery treats them as
 *        real rooms. Joining a child requires admission to the parent (see
 *        /api/v1/waiting-room).
 *
 * PATCH  { id, status: 'closed' }                     close the session
 * PATCH  { id, action: 'assign', userId, groupIndex } force-move a participant
 *
 * GET    ?parentRoomId=...        active session for the room. Participants only:
 *                                  X-LiveKit-Token for the parent OR one of its
 *                                  `-bo-N` child rooms, X-Admit-Key for the
 *                                  parent, or the host session.
 * GET    ?workspace_id=...        history for a workspace (member with meetings:view)
 * GET    (signed in, no params)   history of sessions the caller hosted
 */

async function authorizeHost(parentRoomId, req) {
    const room = await roomModel.findOne({ room_id: parentRoomId }).lean();
    if (!room) return { ok: false, status: 404, message: 'Parent room not found' };
    const role = await isRoomHostOrCohost(room, req);
    if (!role.ok) {
        const anon = !role.authenticated;
        return { ok: false, status: anon ? 401 : 403, message: anon ? 'Sign in required' : 'Forbidden — host only' };
    }
    return { ok: true, room, role };
}

/** True for the parent room itself or one of its `<parent>-bo-<n>` children. */
function isParentOrChild(tokenRoom, parentRoomId) {
    if (tokenRoom === parentRoomId) return true;
    const prefix = `${parentRoomId}-bo-`;
    return tokenRoom.startsWith(prefix) && /^\d+$/.test(tokenRoom.slice(prefix.length));
}

export async function GET(req) {
    try {
        await connectDB();
        const { searchParams } = new URL(req.url);
        const parentRoomId = searchParams.get('parentRoomId');
        const workspaceId = searchParams.get('workspace_id');
        const limit = Math.min(parseInt(searchParams.get('limit') || '50', 10) || 50, 200);

        if (parentRoomId) {
            const { response } = await requireParticipant(req, parentRoomId, {
                matchRoom: (r) => isParentOrChild(r, parentRoomId),
            });
            if (response) return response;
            const active = await breakoutSessionModel
                .findOne({ parentRoomId, status: 'active' })
                .sort({ openedAt: -1 })
                .lean();
            return NextResponse.json({ success: true, session: active || null }, { status: 200 });
        }

        const callerId = getCallerId(req);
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
        const list = await breakoutSessionModel.find(filter).sort({ openedAt: -1 }).limit(limit).lean();
        return NextResponse.json({ success: true, sessions: list }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/breakout error:', error);
        return NextResponse.json({ success: false, message: 'Could not load breakout rooms' }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        await connectDB();
        const body = await req.json().catch(() => ({}));
        const { action } = body || {};

        if (action === 'start') {
            const { parentRoomId, groups, assignments } = body;
            if (!isIdString(parentRoomId)) return NextResponse.json({ success: false, message: 'Invalid room id' }, { status: 400 });
            if (!parentRoomId || !Array.isArray(groups) || groups.length === 0) {
                return NextResponse.json({ success: false, message: 'parentRoomId and groups required' }, { status: 400 });
            }
            if (groups.length > 12) {
                return NextResponse.json({ success: false, message: 'Up to 12 groups per breakout session.' }, { status: 400 });
            }
            if (/-bo-\d+$/.test(parentRoomId)) {
                return NextResponse.json({ success: false, message: 'Breakout rooms cannot have their own breakouts.' }, { status: 400 });
            }
            const auth = await authorizeHost(parentRoomId, req);
            if (!auth.ok) return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });

            // Idempotency: only one active breakout per parent. Return existing if present.
            const existing = await breakoutSessionModel.findOne({ parentRoomId, status: 'active' }).lean();
            if (existing) {
                return NextResponse.json({ success: true, session: existing, alreadyRunning: true }, { status: 200 });
            }

            // Build group records with deterministic child room ids.
            const groupRecords = groups.slice(0, 12).map((g, i) => ({
                index: i + 1,
                name: (String(g?.name || '').trim() || `Group ${i + 1}`).slice(0, 60),
                roomId: `${parentRoomId}-bo-${i + 1}`,
            }));

            // Create shadow `room` rows so token + role lookups work for the child
            // rooms. Owned by the parent's creator (so the same hosts — creator and
            // workspace managers — are hosts of every child).
            // Breakouts piggyback off the parent's plan: they end when the parent
            // would (null = unlimited; idle sweep / closing breakouts ends them).
            const childEnd = auth.room.end_time || null;
            await Promise.all(
                groupRecords.map((g) =>
                    roomModel.updateOne(
                        { room_id: g.roomId },
                        {
                            $setOnInsert: {
                                user_id: auth.room.user_id,
                                workspaceId: auth.room.workspaceId || null,
                                mode: auth.room.mode || 'worship',
                                room_id: g.roomId,
                                user_plan: auth.room.user_plan || 'free',
                                isSchedule: false,
                                status: 'private',
                                description: `Breakout: ${g.name}`,
                                // No separate host gate — admission to the parent
                                // is checked when the participant knocks.
                                allowAnyone: true,
                            },
                            // A re-used child row gets a fresh window.
                            $set: {
                                start_time: new Date(),
                                end_time: childEnd,
                                endedAt: null,
                                endedReason: null,
                            },
                        },
                        { upsert: true }
                    )
                )
            );

            // Sanitize assignments: only keep entries that point to a real group.
            const cleanAssignments = new Map();
            if (assignments && typeof assignments === 'object') {
                const validIndices = new Set(groupRecords.map((g) => g.index));
                for (const [uid, idx] of Object.entries(assignments).slice(0, 1000)) {
                    const n = Number(idx);
                    if (uid && Number.isFinite(n) && validIndices.has(n)) {
                        cleanAssignments.set(String(uid).slice(0, 100), n);
                    }
                }
            }

            const created = await breakoutSessionModel.create({
                parentRoomId,
                workspaceId: auth.room.workspaceId || null,
                // Signed-in caller, else (guest co-host) the room owner.
                hostUserId: auth.role.callerId || auth.room.user_id,
                groups: groupRecords,
                assignments: cleanAssignments,
                status: 'active',
            });
            return NextResponse.json({ success: true, session: created }, { status: 201 });
        }

        return NextResponse.json({ success: false, message: 'Unknown action' }, { status: 400 });
    } catch (error) {
        console.error('POST /api/v1/breakout error:', error);
        return NextResponse.json({ success: false, message: 'Could not open breakout rooms' }, { status: 500 });
    }
}

export async function PATCH(req) {
    try {
        await connectDB();
        const body = await req.json().catch(() => ({}));
        const { id, action } = body || {};
        if (!isObjectId(id)) return NextResponse.json({ success: false, message: 'Invalid id' }, { status: 400 });
        if (!id) {
            return NextResponse.json({ success: false, message: 'id required' }, { status: 400 });
        }
        const session = await breakoutSessionModel.findById(id).catch(() => null);
        if (!session) return NextResponse.json({ success: false, message: 'Not found' }, { status: 404 });
        const auth = await authorizeHost(session.parentRoomId, req);
        if (!auth.ok) {
            return auth.status === 401 ? unauthorized() : auth.status === 403 ? forbidden(auth.message) : NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
        }

        if (action === 'assign') {
            if (session.status !== 'active') {
                return NextResponse.json({ success: false, message: 'Session is not active' }, { status: 400 });
            }
            const { userId, groupIndex } = body;
            if (!userId) {
                return NextResponse.json({ success: false, message: 'userId required' }, { status: 400 });
            }
            const idx = groupIndex == null ? 0 : Number(groupIndex);
            if (idx !== 0) {
                const validIndices = new Set(session.groups.map((g) => g.index));
                if (!Number.isFinite(idx) || !validIndices.has(idx)) {
                    return NextResponse.json({ success: false, message: 'Invalid groupIndex' }, { status: 400 });
                }
            }
            if (idx === 0) {
                session.assignments.delete(String(userId));
            } else {
                session.assignments.set(String(userId).slice(0, 100), idx);
            }
            await session.save();
            return NextResponse.json({ success: true, session }, { status: 200 });
        }

        // Default behavior: close the session.
        if (body.status === 'closed') {
            const updated = await breakoutSessionModel.findByIdAndUpdate(
                id,
                { status: 'closed', closedAt: new Date() },
                { new: true }
            );
            return NextResponse.json({ success: true, session: updated }, { status: 200 });
        }

        return NextResponse.json({ success: false, message: 'Unknown PATCH payload' }, { status: 400 });
    } catch (error) {
        console.error('PATCH /api/v1/breakout error:', error);
        return NextResponse.json({ success: false, message: 'Could not update breakout rooms' }, { status: 500 });
    }
}
