import { NextResponse } from "next/server";
import { RoomServiceClient, DataPacket_Kind } from "livekit-server-sdk";
import { isIdString } from '@/lib/requestGuards';
import connectDB from "@/lib/connnectDB";
import roomModel from "@/lib/roomModel";
import { isRoomHostOrCohost } from "@/lib/livekitAuth";
import { CHECKIN_EVERY_MIN } from "@/lib/idleSweep";

/**
 * POST { room_id } — host or co-host answers the 4-hour "still running?"
 * check-in for a meeting with no time limit. Pushes the next check-in
 * CHECKIN_EVERY_MIN out and tells everyone in the room it was answered
 * (`checkin:ok` on topic 'checkin') so other prompts close.
 *
 * Auth: Clerk session or the caller's X-LiveKit-Token (see isRoomHostOrCohost).
 */
export async function POST(req) {
    try {
        const { room_id } = await req.json().catch(() => ({}));
        if (!isIdString(room_id)) {
            return NextResponse.json({ success: false, message: 'Invalid room id' }, { status: 400 });
        }
        await connectDB();
        const room = await roomModel.findOne({ room_id }).lean();
        if (!room) return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });

        const auth = await isRoomHostOrCohost(room, req);
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, message: 'Only the host or a co-host can keep the meeting running' },
                { status: auth.authenticated ? 403 : 401 }
            );
        }
        if (room.endedAt && room.endedReason !== 'closed') {
            return NextResponse.json({ success: false, message: 'This meeting has ended' }, { status: 410 });
        }

        const next = new Date(Date.now() + CHECKIN_EVERY_MIN * 60000);
        await roomModel.updateOne(
            { _id: room._id },
            { $set: { checkinDueAt: next, checkinPromptedAt: null } }
        );

        const apiKey = process.env.LIVEKIT_API_KEY;
        const apiSecret = process.env.LIVEKIT_API_SECRET;
        const wsUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
        if (apiKey && apiSecret && wsUrl) {
            try {
                const svc = new RoomServiceClient(wsUrl.replace(/^ws/, 'http'), apiKey, apiSecret);
                const payload = new TextEncoder().encode(JSON.stringify({ type: 'checkin:ok', nextAt: next.toISOString() }));
                await svc.sendData(room_id, payload, DataPacket_Kind.RELIABLE, { topic: 'checkin' });
            } catch (e) {
                console.error('checkin sendData failed', room_id, e?.message);
            }
        }
        return NextResponse.json({ success: true, nextAt: next.toISOString() }, { status: 200 });
    } catch (error) {
        console.error('POST /api/v1/meeting/checkin error:', error);
        return NextResponse.json({ success: false, message: 'Could not confirm the meeting. Please try again.' }, { status: 500 });
    }
}
