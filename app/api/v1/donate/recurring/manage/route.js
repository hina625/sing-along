import { NextResponse } from 'next/server';
import { badRequest, callerBucket, rateLimit, serverError, tooManyRequests } from '@/lib/requestGuards';
import donationModel from '@/lib/donationModel';
import { cancelGift, findGiftByToken, giftSummary } from '@/lib/giftSync';

/**
 * A donor's "manage your gift" link (emailed when the gift starts), so a
 * signed-out donor can see and cancel their recurring gift.
 *
 * POST   { token } → { gift }       what the manage page shows
 * DELETE { token } → cancels future gifts (the first gift stays paid)
 *
 * The token is 48 hex chars; only its sha256 is stored. Wrong tokens get a
 * plain 404, and both methods are rate limited per caller.
 */
async function readToken(req) {
    const limit = rateLimit(`gift-manage:${callerBucket(req, null) || 'anon'}`, 20, 10 * 60_000);
    if (!limit.ok) return { error: tooManyRequests(limit.retryAfterSec) };
    let body;
    try {
        body = await req.json();
    } catch {
        return { error: badRequest('Invalid JSON body') };
    }
    const row = await findGiftByToken(body?.token);
    if (!row) return { error: NextResponse.json({ success: false, message: 'This link is not valid. Please use the link from your most recent gift email.' }, { status: 404 }) };
    return { row };
}

export async function POST(req) {
    try {
        const { row, error } = await readToken(req);
        if (error) return error;
        return NextResponse.json({ success: true, gift: giftSummary(row) });
    } catch (err) {
        console.error('POST /api/v1/donate/recurring/manage error:', err);
        return serverError('Could not load your gift. Please try again.');
    }
}

export async function DELETE(req) {
    try {
        const { row, error } = await readToken(req);
        if (error) return error;
        const r = await cancelGift(row);
        if (!r.ok) {
            return NextResponse.json({ success: false, message: "We couldn't reach our payment processor. Please try again in a few minutes." }, { status: 502 });
        }
        const fresh = (await donationModel.findById(row._id).lean()) || { ...row, cancelledAt: new Date() };
        return NextResponse.json({ success: true, alreadyCancelled: !!r.already, gift: giftSummary(fresh) });
    } catch (err) {
        console.error('DELETE /api/v1/donate/recurring/manage error:', err);
        return serverError('Cancel failed. Please try again.');
    }
}
