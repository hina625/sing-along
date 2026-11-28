import { NextResponse } from "next/server";
import connectDB from '@/lib/connnectDB';
import subscriptionModel from '@/lib/userModel';
import { getCallerId } from '@/lib/auth';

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
            { user_id: 1, subscription: 1, subscribe_start: 1, subscription_expire: 1, billing: 1 },
        ).lean();

        if (!subscription || (subscription.subscription_expire && new Date() > new Date(subscription.subscription_expire))) {
            return NextResponse.json({ plan: 'free' });
        }
        return NextResponse.json({
            plan: subscription.subscription,
            details: subscription,
        });
    } catch (error) {
        console.error('GET /api/v1/subscription error:', error);
        return NextResponse.json({ success: false, message: 'Could not load subscription' }, { status: 500 });
    }
};
