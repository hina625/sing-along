import { NextResponse } from "next/server";
import { isIdString } from '@/lib/requestGuards';
import connectDB from "@/lib/connnectDB";
import roomModel from "@/lib/roomModel";
import { getCallerId, requireUser, isRoomHost, forbidden } from "@/lib/auth";

/**
 * Meeting passcode policy (orthogonal to the waiting room — see roomModel).
 *
 * GET  ?room_id=   → { success, passcodeEnabled }            (anyone)
 *                  → { success, passcodeEnabled, passcode }  (signed-in host only)
 *   Host-ness comes from the Clerk session; `user_id` is ignored.
 *
 * POST { room_id, passcodeEnabled, passcode? }
 *   Signed-in host only. Enables/disables protection and sets the code.
 *   Disabling clears the stored passcode. `callerUserId` is ignored.
 */

export async function GET(req) {
    try {
        const { searchParams } = new URL(req.url);
        const room_id = searchParams.get('room_id');
        if (!room_id) {
            return NextResponse.json({ success: false, message: 'room_id is required' }, { status: 400 });
        }
        await connectDB();
        const room = await roomModel
            .findOne({ room_id }, { user_id: 1, workspaceId: 1, passcodeEnabled: 1, passcode: 1 })
            .lean();
        if (!room) {
            return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
        }
        const passcodeEnabled = !!room.passcodeEnabled;
        const isHost = await isRoomHost(room, getCallerId(req));
        return NextResponse.json(
            isHost
                ? { success: true, passcodeEnabled, passcode: room.passcode || '' }
                : { success: true, passcodeEnabled },
            { status: 200 }
        );
    } catch (error) {
        console.error('GET /api/v1/meeting/passcode error:', error);
        return NextResponse.json({ success: false, message: 'Could not load passcode settings' }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;

        const { room_id, passcodeEnabled, passcode } = await req.json().catch(() => ({}));
        if (!isIdString(room_id)) return NextResponse.json({ success: false, message: 'Invalid room id' }, { status: 400 });
        if (!room_id || typeof passcodeEnabled !== 'boolean') {
            return NextResponse.json(
                { success: false, message: 'room_id and passcodeEnabled (boolean) are required' },
                { status: 400 }
            );
        }

        // When enabling, a non-empty passcode is mandatory.
        const code = (passcode ?? '').toString().trim().slice(0, 64);
        if (passcodeEnabled && !code) {
            return NextResponse.json(
                { success: false, message: 'A passcode is required when protection is enabled.' },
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

        await roomModel.updateOne(
            { room_id },
            { $set: { passcodeEnabled, passcode: passcodeEnabled ? code : null } }
        );

        return NextResponse.json(
            { success: true, passcodeEnabled, passcode: passcodeEnabled ? code : '' },
            { status: 200 }
        );
    } catch (error) {
        console.error('POST /api/v1/meeting/passcode error:', error);
        return NextResponse.json({ success: false, message: 'Could not update the passcode' }, { status: 500 });
    }
}
