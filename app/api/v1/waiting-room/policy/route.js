import { NextResponse } from "next/server";
import { isIdString } from '@/lib/requestGuards';
import connectDB from "@/lib/connnectDB";
import roomModel from "@/lib/roomModel";
import waitingRoomModel, { admittedExpiry } from "@/lib/waitingRoomModel";
import { requireUser, isRoomHost, forbidden } from "@/lib/auth";

/**
 * Host policy for the waiting room.
 *
 * GET  ?room_id=                          → { allowAnyone }   (anyone)
 * POST { room_id, allowAnyone }           (signed-in host only; `callerUserId` ignored)
 *   Toggles auto-admission. When allowAnyone=true, any pending entries are
 *   bulk-admitted so the people already knocking don't keep waiting.
 */

export async function GET(req) {
    try {
        const { searchParams } = new URL(req.url);
        const room_id = searchParams.get('room_id');
        if (!room_id) {
            return NextResponse.json({ success: false, message: 'room_id is required' }, { status: 400 });
        }
        await connectDB();
        const room = await roomModel.findOne({ room_id }, { allowAnyone: 1 }).lean();
        if (!room) {
            return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
        }
        return NextResponse.json({ success: true, allowAnyone: !!room.allowAnyone }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/waiting-room/policy error:', error);
        return NextResponse.json({ success: false, message: 'Could not load the waiting-room policy' }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;

        const { room_id, allowAnyone } = await req.json().catch(() => ({}));
        if (!isIdString(room_id)) return NextResponse.json({ success: false, message: 'Invalid room id' }, { status: 400 });
        if (!room_id || typeof allowAnyone !== 'boolean') {
            return NextResponse.json(
                { success: false, message: 'room_id and allowAnyone (boolean) are required' },
                { status: 400 }
            );
        }

        await connectDB();
        const room = await roomModel.findOne({ room_id }, { user_id: 1, workspaceId: 1 }).lean();
        if (!room) {
            return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
        }
        if (!(await isRoomHost(room, userId))) {
            return forbidden('Forbidden — host only');
        }

        await roomModel.updateOne({ room_id }, { $set: { allowAnyone } });

        // Flush anyone already waiting so they don't have to re-knock when the
        // host opens the gate.
        if (allowAnyone) {
            await waitingRoomModel.updateMany(
                { room_id, status: 'waiting' },
                { $set: { status: 'admitted', decidedAt: new Date(), expiresAt: admittedExpiry() } }
            );
        }

        return NextResponse.json({ success: true, allowAnyone }, { status: 200 });
    } catch (error) {
        console.error('POST /api/v1/waiting-room/policy error:', error);
        return NextResponse.json({ success: false, message: 'Could not update the waiting-room policy' }, { status: 500 });
    }
}
