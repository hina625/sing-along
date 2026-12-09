// Resolves where a new donation should be attributed (workspace + host) and who
// the donor is. Shared by /api/v1/donate and /api/v1/donate/recurring.

import connectDB from './connnectDB';
import roomModel from './roomModel';
import workspaceModel from './workspaceModel';
import { isObjectId } from './requestGuards';

/**
 * body.room_id | body.roomId   → room's workspaceId + host. For a workspace
 *                                room the "host" is the workspace OWNER, not
 *                                whoever created the room: donor details
 *                                belong to the workspace (donations:view).
 * body.workspace_id            → validated to exist; host = workspace owner
 * Returns { workspaceId, hostUserId } (both may be null).
 */
export async function resolveDonationTarget(body) {
    const roomId = typeof body?.room_id === 'string' ? body.room_id
        : typeof body?.roomId === 'string' ? body.roomId : null;
    const wsParam = typeof body?.workspace_id === 'string' ? body.workspace_id
        : typeof body?.workspaceId === 'string' ? body.workspaceId : null;

    await connectDB();
    if (roomId) {
        const room = await roomModel.findOne({ room_id: roomId.slice(0, 200) }, { workspaceId: 1, user_id: 1 }).lean();
        if (room) {
            if (room.workspaceId) {
                const ws = await workspaceModel.findById(room.workspaceId, { ownerUserId: 1 }).lean();
                return { workspaceId: room.workspaceId, hostUserId: ws?.ownerUserId || null };
            }
            return { workspaceId: null, hostUserId: room.user_id || null };
        }
    }
    if (wsParam && isObjectId(wsParam)) {
        const ws = await workspaceModel.findById(wsParam, { _id: 1, ownerUserId: 1 }).lean();
        if (ws) return { workspaceId: ws._id, hostUserId: ws.ownerUserId || null };
    }
    return { workspaceId: null, hostUserId: null };
}

/** Trim + cap free-text donor fields. */
export function cleanDonor({ email, firstName, lastName }) {
    const e = String(email || '').trim().slice(0, 254);
    return {
        email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : '',
        firstName: String(firstName || '').trim().slice(0, 50),
        lastName: String(lastName || '').trim().slice(0, 50),
    };
}
