import { NextResponse } from "next/server";
import connectDB from "@/lib/connnectDB";
import roomModel, { roomLifecycle } from "@/lib/roomModel";
import { clerkClient } from "@clerk/nextjs/server";

/**
 * Public meeting metadata for the guest/join landing page.
 * GET ?room_id=...
 *
 * Returns: { exists, title, hostFirstName, scheduleTime, startTime, endTime,
 *            isScheduledForFuture, hasEnded, isLive, visibility, mode }
 *
 *   hasEnded — host ended it ("End for everyone"), it auto-ended for
 *              inactivity, or its time window passed.
 *   isLive   — actually started (someone is/was in it) and not ended; a
 *              scheduled meeting nobody joined is never live.
 *   endTime  — effective end of the meeting window.
 *
 * Intentionally does not leak host user_id, email, or full name.
 */
export async function GET(req) {
    try {
        await connectDB();
        const { searchParams } = new URL(req.url);
        const roomId = searchParams.get('room_id');
        if (!roomId) {
            return NextResponse.json({ success: false, message: 'room_id is required' }, { status: 400 });
        }

        const room = await roomModel.findOne({ room_id: roomId }).lean();
        if (!room) {
            return NextResponse.json({ success: true, exists: false }, { status: 200 });
        }

        // Resolve host's first name (best-effort; Clerk sometimes throws if user is deleted).
        let hostFirstName = null;
        try {
            const host = await (await clerkClient()).users.getUser(room.user_id);
            hostFirstName = host?.firstName || null;
        } catch {
            /* ignore */
        }

        const start = room.start_time ? new Date(room.start_time) : null;
        const scheduleTime = room.scheduleTime ? new Date(room.scheduleTime) : null;
        const { isScheduledForFuture, hasEnded, isLive, effectiveEnd } = roomLifecycle(room);

        return NextResponse.json({
            success: true,
            exists: true,
            title: room.description || null,
            hostFirstName,
            scheduleTime: scheduleTime ? scheduleTime.toISOString() : null,
            startTime: start && !isNaN(start.getTime()) ? start.toISOString() : null,
            endTime: effectiveEnd ? effectiveEnd.toISOString() : null,
            isScheduledForFuture,
            hasEnded,
            isLive,
            visibility: room.status, // 'public' | 'private'
            mode: room.mode || 'worship',
        }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/meeting-info error:', error);
        return NextResponse.json({ success: false, message: 'Could not load meeting info' }, { status: 500 });
    }
}
