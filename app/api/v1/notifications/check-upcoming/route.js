import { NextResponse } from "next/server";
import { sendUpcomingReminders } from "@/lib/upcomingReminders";
import { safeEqualSecret } from "@/lib/requestGuards";

/**
 * Cron-friendly endpoint: fans out "starts in N mins" notifications.
 *
 * On the self-hosted server this runs every minute from instrumentation-node.ts;
 * this route is for manual runs or an external scheduler. Idempotent: once a
 * room gets its reminder it's marked, so duplicate runs don't re-notify.
 *
 * Auth: the `x-cron-secret` header (preferred: query strings end up in access
 * logs) or `?secret=<env CRON_SECRET>`, so randoms can't trigger
 * notifications. If CRON_SECRET is unset, the endpoint refuses to run.
 *
 *   POST or GET /api/v1/notifications/check-upcoming?secret=...&leadMinutes=10
 *
 * Returns: { sent, scanned }
 */
async function handle(req) {
    try {
        const cronSecret = process.env.CRON_SECRET;
        if (!cronSecret) {
            console.error('check-upcoming: CRON_SECRET is not set — refusing to run');
            return NextResponse.json({ success: false, message: 'Not available' }, { status: 503 });
        }

        const { searchParams } = new URL(req.url);
        const secret = searchParams.get('secret') || req.headers.get('x-cron-secret');
        if (!safeEqualSecret(secret || '', cronSecret)) {
            return NextResponse.json({ success: false, message: 'Forbidden' }, { status: 403 });
        }

        const leadMinutes = Math.max(1, Math.min(parseInt(searchParams.get('leadMinutes') || '10', 10), 60));
        const { scanned, sent } = await sendUpcomingReminders(leadMinutes);

        return NextResponse.json({
            success: true,
            scanned,
            sent,
            leadMinutes,
        }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/notifications/check-upcoming error:', error);
        return NextResponse.json({ success: false, message: 'Something went wrong' }, { status: 500 });
    }
}

export const GET = handle;
export const POST = handle;
