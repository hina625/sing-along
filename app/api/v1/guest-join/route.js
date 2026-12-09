import { NextResponse } from "next/server";
import { isIdString } from '@/lib/requestGuards';
import connectDB from "@/lib/connnectDB";
import roomModel from "@/lib/roomModel";
import waitingRoomModel from "@/lib/waitingRoomModel";
import { notify } from "@/lib/notify";

/**
 * Legacy "guest joined" ping (superseded by the waiting room, which already
 * notifies the host on every knock). Kept so old clients don't 404.
 *
 * POST { room_id, guestName, key }
 *
 * Only notifies when `key` is an admitted waiting-room entry for this room, so
 * anonymous callers can't spam a host's notifications. Otherwise it is a no-op.
 */
export async function POST(req) {
    try {
        const { room_id, guestName, key } = await req.json().catch(() => ({}));
        if (!room_id || !guestName) {
            return NextResponse.json({ success: false, message: 'room_id and guestName are required' }, { status: 400 });
        }
        if (!isIdString(room_id)) return NextResponse.json({ success: false, message: 'Invalid room id' }, { status: 400 });
        if (!key) {
            return NextResponse.json({ success: true, ignored: 'admission key required' }, { status: 200 });
        }
        await connectDB();
        const [room, entry] = await Promise.all([
            roomModel.findOne({ room_id }, { user_id: 1 }).lean(),
            waitingRoomModel.findOne({ room_id, key: String(key), status: 'admitted' }, { displayName: 1 }).lean(),
        ]);
        if (!room?.user_id || !entry) {
            return NextResponse.json({ success: true, ignored: 'not admitted' }, { status: 200 });
        }
        await notify({
            userId: room.user_id,
            type: 'meeting.invite',
            title: '👋 Guest joined worship',
            body: `${String(entry.displayName || guestName).slice(0, 60)} has joined the live service.`,
            link: `/meeting/${room_id}`,
            icon: '👋',
        });
        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error('POST /api/v1/guest-join error:', error);
        return NextResponse.json({ success: false, message: 'Could not notify the host' }, { status: 500 });
    }
}
