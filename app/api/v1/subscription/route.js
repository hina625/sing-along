import { NextResponse } from "next/server";
import connectDB from '@/lib/connnectDB';
import subscriptionModel from '@/lib/userModel';
import { getCallerId } from '@/lib/auth';
import { planIsActive, renewalState, effectivePlanKey, renewalPlan } from '@/lib/subscriptionStatus';

/**
 * GET /api/v1/subscription
 * Returns the signed-in caller's own plan. Any `user_id` query param is
 * accepted for backward compatibility but ignored — the user always comes from
 * the Clerk session (cookie on web, Bearer token from the app). Signed-out
 * callers get { plan: 'free' }.
 */
export const GET = async (req) => {
    try {
        const userId = getCallerId(req);
        if (!userId) return NextResponse.json({ plan: 'free' });

        await connectDB();
        const subscription = await subscriptionModel.findOne(
            { user_id: userId },
            { user_id: 1, subscription: 1, subscribe_start: 1, subscription_expire: 1, billing: 1, auto_renew: 1, arb_subscription_id: 1, arb_status: 1, renewal_failed_at: 1, arb_plan: 1, arb_billing: 1, pending_plan: 1, pending_billing: 1, pending_effective_at: 1 },
        ).lean();

        // A failed renewal is reported even after the plan lapsed, so Settings can
        // point the customer to the card screen.
        const renewalProblem = renewalState(subscription) === 'needs_payment' ? renewalPlan(subscription) : null;
        if (!planIsActive(subscription)) {
            return NextResponse.json({ plan: 'free', ...(renewalProblem ? { renewalProblem } : {}) });
        }
        const { arb_subscription_id, arb_status, arb_plan, arb_billing, ...details } = subscription;
        // auto_renew is only reported while the schedule is actually live.
        details.auto_renew = Boolean(subscription.auto_renew && arb_subscription_id && arb_status === 'active');
        const plan = effectivePlanKey(subscription);
        if (plan !== subscription.subscription) {
            // The scheduled downgrade has started; show it as the current plan.
            details.subscription = plan;
            details.billing = subscription.pending_billing;
            details.pending_plan = null;
            details.pending_billing = null;
            details.pending_effective_at = null;
        }
        return NextResponse.json({
            plan,
            details,
            ...(renewalProblem ? { renewalProblem } : {}),
        });
    } catch (error) {
        console.error('GET /api/v1/subscription error:', error);
        return NextResponse.json({ success: false, message: 'Could not load subscription' }, { status: 500 });
    }
};
