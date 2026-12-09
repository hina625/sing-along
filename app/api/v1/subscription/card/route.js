import { NextResponse } from "next/server";
import connectDB from '@/lib/connnectDB';
import subscriptionModel from '@/lib/userModel';
import { requireUser } from '@/lib/auth';
import { getPlan } from '@/constants';
import { updateRenewalCard } from '@/lib/planRenewal';
import { renewalState, renewalPlan } from '@/lib/subscriptionStatus';
import { badRequest, paymentRateLimit } from '@/lib/requestGuards';
import { readPaymentInput, sourceRateLimit } from '@/lib/cardPayment';
import { clerkClient } from '@clerk/nextjs/server';

function summary(sub) {
    const state = renewalState(sub);
    if (state === 'none') return { state };
    const { plan: planKey, billing } = renewalPlan(sub);
    const plan = getPlan(planKey);
    return {
        state,
        plan: planKey,
        planTitle: plan.title,
        billing,
        amount: billing === 'yearly' ? plan.yearlyPrice : plan.price,
        renewsOn: state === 'active' ? sub.subscription_expire : null,
        last4: sub.renew_card_last4 || null,
        expiry: sub.renew_card_expiry || null,
    };
}

/**
 * GET /api/v1/subscription/card
 * The card that pays for the caller's automatic renewal, and whether it can be
 * swapped ('active') or a failed renewal must be paid at checkout ('needs_payment').
 */
export const GET = async (req) => {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        await connectDB();
        const sub = await subscriptionModel.findOne({ user_id: userId }).lean();
        return NextResponse.json({ success: true, ...summary(sub) });
    } catch (err) {
        console.error('GET /api/v1/subscription/card error:', err);
        return NextResponse.json({ success: false, message: 'Could not load your card' }, { status: 500 });
    }
};

/**
 * PUT /api/v1/subscription/card
 * Body: { opaqueData: { dataDescriptor, dataValue }, cardLast4?, cardExpiry? }
 * (an Accept.js / Accept mobile token; card numbers are refused, see lib/cardPayment.js)
 * Replaces the card on the caller's live renewal schedule. Charges nothing.
 *
 *   200 updated   400 bad card   402 processor refused the card
 *   409 no live schedule (state tells the client what to do instead)
 *   502 processor didn't answer; safe to try again
 */
export const PUT = async (req) => {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        const limited = paymentRateLimit(req, { userId });
        if (limited) return limited;

        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
        }
        const { source, error: cardError, code: cardCode } = readPaymentInput(body);
        if (cardError) return NextResponse.json({ success: false, message: cardError, ...(cardCode ? { code: cardCode } : {}) }, { status: 400 });
        const cardLimited = sourceRateLimit(source);
        if (cardLimited) return cardLimited;

        await connectDB();
        const sub = await subscriptionModel.findOne({ user_id: userId }).lean();
        const state = renewalState(sub);
        if (state !== 'active') {
            return NextResponse.json({
                success: false,
                ...summary(sub),
                message: state === 'needs_payment'
                    ? 'Your last renewal payment failed. Pay for your plan with the new card to restore it.'
                    : "Auto-renew isn't on, so there's no card on file to update.",
            }, { status: 409 });
        }

        let names = {};
        try {
            const u = await (await clerkClient()).users.getUser(userId);
            names = { firstName: u?.firstName, lastName: u?.lastName, email: u?.primaryEmailAddress?.emailAddress };
        } catch { /* names are optional */ }

        const r = await updateRenewalCard(sub.arb_subscription_id, source, { ...names, customerProfileId: sub.anet_customer_profile_id || null });
        if (!r.ok) {
            return NextResponse.json({
                success: false,
                message: r.unknown
                    ? "We couldn't reach the payment processor. Please try again in a few minutes."
                    : r.error,
            }, { status: r.unknown ? 502 : 402 });
        }

        const last4 = source.last4;
        const expiry = source.expiry;
        await subscriptionModel.updateOne(
            { _id: sub._id, arb_subscription_id: sub.arb_subscription_id },
            {
                $set: {
                    renew_card_last4: last4,
                    renew_card_expiry: expiry,
                    ...(r.profile ? { anet_customer_profile_id: r.profile.customerProfileId, anet_payment_profile_id: r.profile.paymentProfileId } : {}),
                },
            },
        );
        return NextResponse.json({ success: true, ...summary({ ...sub, renew_card_last4: last4, renew_card_expiry: expiry }) });
    } catch (err) {
        console.error('PUT /api/v1/subscription/card error:', err);
        return NextResponse.json({ success: false, message: 'Could not update your card' }, { status: 500 });
    }
};
