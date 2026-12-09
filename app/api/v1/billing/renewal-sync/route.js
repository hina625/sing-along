import { NextResponse } from "next/server";
import { runRenewalSync } from "@/lib/planRenewal";
import { runGiftSync } from "@/lib/giftSync";
import { safeEqualSecret } from "@/lib/requestGuards";

/**
 * Applies automatic plan renewals charged by Authorize.Net (see lib/planRenewal.js).
 *
 * On the self-hosted deploy this runs itself every hour from instrumentation-node.ts.
 * This route is for manual runs and for serverless deploys driven by an external
 * scheduler (run it at least daily; hourly is better).
 *
 * Auth: `?secret=<CRON_SECRET>`, the `x-cron-secret` header, or
 * `Authorization: Bearer <CRON_SECRET>`. Refuses to run if CRON_SECRET is unset.
 *
 * Also records recurring-gift charges (lib/giftSync.js).
 *
 * Returns: { checked, renewed, failed, pending, stopped, cancelled, errors, gifts: {...} }
 */
async function handle(req) {
    try {
        const cronSecret = process.env.CRON_SECRET;
        if (!cronSecret) {
            console.error('renewal-sync: CRON_SECRET is not set; refusing to run');
            return NextResponse.json({ success: false, message: 'Not available' }, { status: 503 });
        }
        const { searchParams } = new URL(req.url);
        const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
        const secret = searchParams.get('secret') || req.headers.get('x-cron-secret') || bearer;
        if (!safeEqualSecret(secret || '', cronSecret)) {
            return NextResponse.json({ success: false, message: 'Forbidden' }, { status: 403 });
        }

        const result = await runRenewalSync();
        const gifts = await runGiftSync();
        return NextResponse.json({ success: true, ...result, gifts }, { status: 200 });
    } catch (error) {
        console.error('renewal-sync route error:', error);
        return NextResponse.json({ success: false, message: 'Renewal sync failed' }, { status: 500 });
    }
}

export const GET = handle;
export const POST = handle;
