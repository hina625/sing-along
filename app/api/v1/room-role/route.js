import { NextResponse } from "next/server";
import connectDB from "@/lib/connnectDB";
import roomModel from "@/lib/roomModel";
import { getCallerId, isRoomHost } from "@/lib/auth";
import { requireParticipant } from "@/lib/livekitAuth";
import { canRecord, isRecordingConfigured, resolveBillingUserId } from "@/lib/planLimits";

/**
 * GET /api/v1/room-role?room_id=...
 *
 * Resolves the CALLER's role for a room from the Clerk session (cookie on web,
 * `Authorization: Bearer` from the app). `user_id` is accepted for old clients
 * but ignored.
 *   'host'   — creator, or workspace admin / meetings:manage member
 *   'member' — signed in, not a host
 *   'guest'  — not signed in
 *
 * Also returns:
 *   cohosts   — LiveKit identities the host promoted (server-maintained; clients
 *               trust co-host data-channel actions only from these). Only
 *               returned to participants (X-LiveKit-Token / X-Admit-Key / host /
 *               workspace viewer); [] otherwise.
 *   workspaceId — same participant rule; null otherwise.
 *   canRecord — hosts only: plan includes recording AND storage is configured
 */
export const GET = async (req) => {
    try {
        await connectDB();
        const { searchParams } = new URL(req.url);
        const room_id = searchParams.get('room_id');

        if (!room_id) {
            return NextResponse.json({ success: false, message: "room_id is required" }, { status: 400 });
        }

        const room = await roomModel.findOne({ room_id }).lean();
        if (!room) {
            return NextResponse.json({ success: false, message: "Room not found" }, { status: 404 });
        }

        const callerId = getCallerId(req);
        const isHost = await isRoomHost(room, callerId);
        const role = isHost ? 'host' : callerId ? 'member' : 'guest';

        let recordingAllowed = false;
        if (isHost && isRecordingConfigured()) {
            const billingUserId = await resolveBillingUserId(room);
            recordingAllowed = (await canRecord(billingUserId)).allowed;
        }

        const { participant } = isHost
            ? { participant: true }
            : await requireParticipant(req, room_id, { room, allowViewers: true, allowEnded: true });

        return NextResponse.json({
            success: true,
            role,
            isHost,
            mode: room.mode || 'worship',
            workspaceId: participant ? (room.workspaceId || null) : null,
            cohosts: participant && Array.isArray(room.cohostIdentities) ? room.cohostIdentities : [],
            canRecord: recordingAllowed,
        }, { status: 200 });
    } catch (error) {
        console.error("GET /api/v1/room-role error:", error);
        return NextResponse.json({ success: false, message: 'Could not resolve role' }, { status: 500 });
    }
};
