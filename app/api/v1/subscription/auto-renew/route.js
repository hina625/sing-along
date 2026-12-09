import { NextResponse } from "next/server";
import connectDB from '@/lib/connnectDB';
import subscriptionModel from '@/lib/userModel';
import { requireUser } from '@/lib/auth';
import { cancelRenewal } from '@/lib/planRenewal';
import { paymentRateLimit } from '@/lib/requestGuards';

/**
 * DELETE /api/v1/subscription/auto-renew
 * Turns off automatic renewal for the signed-in caller's plan. The plan stays
 * active until the end of the period already paid for. (Turning it back on
 * needs a card, so that happens by buying the plan again.)
 *
 *   200 { success, autoRenew: false, activeUntil }
 *   502 the payment processor didn't confirm the cancel; nothing changed
 */
export const DELETE = async (req) => {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        const limited = paymentRateLimit(req, { userId });
        if (limited) return limited;

        await connectDB();
        const sub = await subscriptionModel.findOne({ user_id: userId }).lean();
        if (!sub?.arb_subscription_id || !sub.auto_renew) {
            return NextResponse.json({ success: true, autoRenew: false, activeUntil: sub?.subscription_expire || null });
        }

        const r = await cancelRenewal(sub.arb_subscription_id);
        if (!r.ok) {
            // Don't tell the customer it's off unless Authorize.Net confirmed it.
            console.error('auto-renew cancel failed', { userId, id: sub.arb_subscription_id, err: r.error });
            return NextResponse.json({
                success: false,
                message: "We couldn't turn off auto-renew right now. Please try again in a few minutes.",
            }, { status: 502 });
        }

        await subscriptionModel.updateOne(
            { _id: sub._id, arb_subscription_id: sub.arb_subscription_id },
            { $set: { auto_renew: false, arb_status: 'canceled', pending_plan: null, pending_billing: null, pending_effective_at: null } },
        );
        return NextResponse.json({ success: true, autoRenew: false, activeUntil: sub.subscription_expire });
    } catch (err) {
        console.error('DELETE /api/v1/subscription/auto-renew error:', err);
        return NextResponse.json({ success: false, message: 'Could not update auto-renew' }, { status: 500 });
    }
};
