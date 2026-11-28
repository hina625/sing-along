import { NextResponse } from "next/server";
import connectDB from "@/lib/connnectDB";
import notificationModel from "@/lib/notificationModel";
import { requireUser } from "@/lib/auth";
import { badRequest, isObjectId, serverError } from "@/lib/requestGuards";

/**
 * Notifications API — the caller only ever sees / changes their OWN
 * notifications (identity from the Clerk session: cookie on web, Bearer from
 * the app). `user_id` params are accepted for old clients but ignored.
 *
 * GET    ?unreadOnly=1&limit=50       list caller's notifications + { unreadCount }
 * PATCH  { id, isRead }               mark one of the caller's notifications
 *        { markAllRead: true }        mark all of the caller's notifications read
 *
 * There is intentionally no public POST: notifications are created
 * server-side only, via lib/notify.js.
 */

export async function GET(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        const { searchParams } = new URL(req.url);
        const unreadOnly = searchParams.get('unreadOnly') === '1';
        const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '50', 10) || 50, 1), 200);

        await connectDB();
        const filter = { userId };
        if (unreadOnly) filter.isRead = false;

        const [notifications, unreadCount] = await Promise.all([
            notificationModel.find(filter).sort({ timestamp: -1 }).limit(limit).lean(),
            notificationModel.countDocuments({ userId, isRead: false }),
        ]);

        return NextResponse.json({ success: true, notifications, unreadCount }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/notifications error:', error);
        return serverError('Could not load notifications');
    }
}

export async function PATCH(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
        }

        await connectDB();

        // Bulk: mark all read for the caller.
        if (body?.markAllRead) {
            const result = await notificationModel.updateMany(
                { userId, isRead: false },
                { isRead: true }
            );
            return NextResponse.json({ success: true, modified: result.modifiedCount }, { status: 200 });
        }

        // Single update — only the caller's own notification.
        const { id } = body || {};
        const isRead = body?.isRead === undefined ? true : body.isRead === true;
        if (!id) return badRequest('id is required');
        if (!isObjectId(String(id))) return badRequest('Invalid id');
        const updated = await notificationModel.findOneAndUpdate({ _id: id, userId }, { isRead }, { new: true });
        if (!updated) {
            return NextResponse.json({ success: false, message: 'Notification not found' }, { status: 404 });
        }
        return NextResponse.json({ success: true, notification: updated }, { status: 200 });
    } catch (error) {
        console.error('PATCH /api/v1/notifications error:', error);
        return serverError('Could not update notification');
    }
}
