import { NextResponse } from "next/server";
import { isIdString } from '@/lib/requestGuards';
import connectDB from "@/lib/connnectDB";
import roomModel from "@/lib/roomModel";
import waitingRoomModel, { admittedExpiry } from "@/lib/waitingRoomModel";
import { unauthorized, forbidden } from "@/lib/auth";
import { isRoomHostOrCohost } from "@/lib/livekitAuth";

/**
 * Host decision on a waiting-room entry.
 *
 * POST { room_id, key, decision: 'admit' | 'deny' }
 *
 * Authorization: a host of the room (Clerk session / Bearer) or a promoted
 * co-host (verified `X-LiveKit-Token` identity, or signed-in `user:<id>`, in
 * room.cohostIdentities). `callerUserId` in the body is ignored. The waiting guest is
 * polling /api/v1/waiting-room and will see the new status on its next tick.
 */
export async function POST(req) {
    try {
        const { room_id, key, decision } = await req.json().catch(() => ({}));
        if (!isIdString(room_id) || !isIdString(key)) {
            return NextResponse.json({ success: false, message: 'Invalid room id or key' }, { status: 400 });
        }
        if (!room_id || !key || !decision) {
            return NextResponse.json(
                { success: false, message: 'room_id, key and decision are required' },
                { status: 400 }
            );
        }
        if (decision !== 'admit' && decision !== 'deny') {
            return NextResponse.json(
                { success: false, message: "decision must be 'admit' or 'deny'" },
                { status: 400 }
            );
        }

        await connectDB();
        const room = await roomModel.findOne(
            { room_id },
            { room_id: 1, user_id: 1, workspaceId: 1, cohostIdentities: 1, endedAt: 1, endedReason: 1 }
        ).lean();
        if (!room) {
            return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
        }
        const role = await isRoomHostOrCohost(room, req);
        if (!role.ok) {
            return role.authenticated ? forbidden('Forbidden — host only') : unauthorized();
        }

        const nextStatus = decision === 'admit' ? 'admitted' : 'denied';
        const updated = await waitingRoomModel.findOneAndUpdate(
            { room_id, key: String(key), status: 'waiting' },
            {
                $set: {
                    status: nextStatus,
                    decidedAt: new Date(),
                    ...(nextStatus === 'admitted' ? { expiresAt: admittedExpiry() } : {}),
                },
            },
            { new: true }
        );
        if (!updated) {
            return NextResponse.json(
                { success: false, message: 'Entry not found or already decided' },
                { status: 404 }
            );
        }

        return NextResponse.json({ success: true, status: nextStatus }, { status: 200 });
    } catch (error) {
        console.error('POST /api/v1/waiting-room/decision error:', error);
        return NextResponse.json({ success: false, message: 'Could not update the waiting room' }, { status: 500 });
    }
}
