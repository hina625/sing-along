import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { APIContracts, APIControllers, Constants as SDKConstants } from 'authorizenet';
import connectDB from '@/lib/connnectDB';
import subscriptionModel from '@/lib/userModel';
import paymentModel from '@/lib/paymentModel';
import sendEmail from '@/lib/sendEmail';
import { clerkClient } from '@clerk/nextjs/server';
import { generateInvoice } from '@/lib/generateInvoice';
import { planslist } from '@/constants';
import { requireUser } from '@/lib/auth';
import { createPlanRenewal, retireCurrentRenewal } from '@/lib/planRenewal';
import { effectivePlanKey } from '@/lib/subscriptionStatus';
import {
    readPaymentInput,
    sourceRateLimit,
    paymentTypeFor,
    createProfileOnCharge,
    profileFromChargeResponse,
    last4FromChargeResponse,
    storeCard,
} from '@/lib/cardPayment';
import {
    badRequest,
    executeGateway,
    interpretTransaction,
    paymentRateLimit,
    serverError,
    authorizeNetEndpoint,
    HELD_FOR_REVIEW_MESSAGE,
} from '@/lib/requestGuards';

function formatDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}`;
}

/** Client retry key: one per checkout, reused for every retry of it. */
const IDEM_KEY_RE = /^[A-Za-z0-9_-]{16,100}$/;
/** How long an unresolved or just-approved checkout blocks a new charge. */
const RETRY_HOLD_MS = 10 * 60 * 1000;

const unknownMessage = (ref) =>
    "We couldn't confirm this payment with the card processor, so we haven't activated your plan yet. " +
    "Please don't pay again — check your card statement in a few minutes. If you were charged, " +
    `contact support with reference ${ref}.`;

/**
 * Response for a checkout that was already handled (same retry key), or that
 * blocks a new charge (another unresolved / just-approved checkout).
 * Returns null when a new attempt may go ahead (previous one was declined).
 */
function replayPrior(row) {
    const ref = String(row._id);
    switch (row.status) {
        case 'approved':
            return NextResponse.json({
                success: true,
                duplicate: true,
                transactionId: row.transactionId,
                receipt: row.receiptToken,
                plan: row.plan,
                billing: row.billing,
                amount: row.amount,
            }, { status: 200 });
        case 'held':
            return NextResponse.json({ success: false, held: true, reference: ref, message: HELD_FOR_REVIEW_MESSAGE }, { status: 202 });
        case 'pending':
            return NextResponse.json({
                success: false,
                reference: ref,
                message: 'Your previous payment is still being processed. Please wait a minute before trying again.',
            }, { status: 409 });
        case 'unknown':
            return NextResponse.json({ success: false, unknown: true, reference: ref, message: unknownMessage(ref) }, { status: 409 });
        case 'scheduled':
            return scheduledResponse(row.plan, row.billing, row.amount, row.subscriptionExpire);
        default:
            return null; // declined → a new attempt is fine
    }
}

const fmtDay = (d) => new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

function scheduledResponse(planKey, billing, amount, effectiveAt) {
    const title = planslist[planKey]?.title || planKey;
    return NextResponse.json({
        success: true,
        scheduled: true,
        plan: planKey,
        billing,
        amount,
        effectiveAt,
        autoRenew: true,
        message: `Your plan changes to ${title} on ${fmtDay(effectiveAt)}. Nothing is charged today.`,
    }, { status: 200 });
}

/**
 * A downgrade: the caller has a paid plan with time left and picked a cheaper plan,
 * or the same plan billed monthly instead of yearly. It starts when the period
 * they already paid for ends, so nothing is charged now.
 */
function isScheduledChange(current, planKey, billing, now = new Date()) {
    if (!current?.subscription_expire) return false;
    if (new Date(current.subscription_expire) <= now) return false;
    const currentKey = effectivePlanKey(current, now);
    const cur = planslist[currentKey];
    if (!cur?.price) return false;
    if (planslist[planKey].price < cur.price) return true;
    const currentBilling = currentKey === current.subscription ? current.billing : current.pending_billing;
    return planKey === currentKey && currentBilling === 'yearly' && billing === 'monthly';
}

/**
 * Schedule a downgrade: a new renewal schedule for the cheaper plan, on the card
 * just entered, starting the day the current period ends. Its first confirmed
 * charge switches the plan (lib/planRenewal.js). The new schedule is created
 * before the old one is cancelled, so a failure leaves the customer as they were.
 */
async function scheduleDowngrade({ userId, current, planKey, billing, amount, source, idempotencyKey, prior }) {
    let ledger;
    try {
        ledger = prior
            ? await paymentModel.findOneAndUpdate(
                { _id: prior._id, status: 'declined' },
                { $set: { status: 'pending', plan: planKey, billing, amount, message: null }, $inc: { attempts: 1 } },
                { new: true },
            )
            : await paymentModel.create({ user_id: userId, idempotencyKey, plan: planKey, billing, amount, status: 'pending' });
    } catch (e) {
        if (e?.code !== 11000) throw e;
        ledger = null;
    }
    if (!ledger) {
        return NextResponse.json({ success: false, message: 'Your previous request is still being processed. Please wait a minute.' }, { status: 409 });
    }

    const effectiveAt = new Date(current.subscription_expire);
    let userdetail = null;
    try {
        userdetail = await (await clerkClient()).users.getUser(userId);
    } catch { /* names and email are optional */ }

    // Nothing is charged today, so a token is stored as a payment profile first.
    let profile = null;
    if (source.kind === 'token') {
        const stored = await storeCard(source, {
            email: userdetail?.primaryEmailAddress?.emailAddress,
            firstName: userdetail?.firstName,
            lastName: userdetail?.lastName,
            idPrefix: 'p',
        });
        if (!stored.paymentProfileId) {
            await paymentModel.updateOne({ _id: ledger._id }, { $set: { status: 'declined', message: String(stored.error || '').slice(0, 300) } });
            return NextResponse.json({
                success: false,
                message: stored.error || 'We could not save this card. Your current plan is unchanged.',
            }, { status: stored.unknown ? 502 : 402 });
        }
        profile = stored;
    }

    const created = await createPlanRenewal({
        planKey,
        billing,
        amount,
        ...(profile ? { profile } : { card: source.card }),
        startAt: effectiveAt,
        firstName: userdetail?.firstName,
        lastName: userdetail?.lastName,
        email: userdetail?.primaryEmailAddress?.emailAddress,
        invoiceNumber: `D${String(ledger._id).slice(-14)}-${ledger.attempts || 1}`,
    });
    if (!created.subscriptionId) {
        await paymentModel.updateOne({ _id: ledger._id }, { $set: { status: 'declined', message: String(created.error || '').slice(0, 300) } });
        return NextResponse.json({
            success: false,
            message: created.error || 'We could not set up the plan change with this card. Your current plan is unchanged.',
        }, { status: 402 });
    }

    if (current.arb_subscription_id) await retireCurrentRenewal(current);
    await subscriptionModel.updateOne({ user_id: userId }, {
        $set: {
            auto_renew: true,
            arb_subscription_id: created.subscriptionId,
            arb_status: 'active',
            arb_last_paynum: 0,
            arb_failed_paynum: 0,
            renewal_failed_at: null,
            arb_plan: planKey,
            arb_billing: billing,
            pending_plan: planKey,
            pending_billing: billing,
            pending_effective_at: effectiveAt,
            renew_card_last4: source.last4,
            renew_card_expiry: source.expiry,
            anet_customer_profile_id: profile?.customerProfileId || null,
            anet_payment_profile_id: profile?.paymentProfileId || null,
        },
    });
    await paymentModel.updateOne({ _id: ledger._id }, { $set: { status: 'scheduled', subscriptionExpire: effectiveAt } });

    try {
        const email = userdetail?.primaryEmailAddress?.emailAddress;
        if (email) {
            const from = planslist[effectivePlanKey(current)]?.title || current.subscription;
            const to = planslist[planKey]?.title || planKey;
            const period = billing === 'yearly' ? '365 days' : '30 days';
            await sendEmail(email, `Your plan changes to ${to} on ${fmtDay(effectiveAt)}`,
                `Hello ${userdetail?.firstName || 'there'},\n\n` +
                `You keep ${from} until ${fmtDay(effectiveAt)}. On that day your plan changes to ${to}, and we charge $${amount}, ` +
                `then every ${period} until you cancel. Nothing was charged today.\n\n` +
                'You can turn off auto-renew or change your card any time in Dashboard > Settings.\n\nThe HGSingAlong Team');
        }
    } catch (mailErr) {
        console.error('downgrade email failed (non-fatal):', mailErr?.message);
    }

    return scheduledResponse(planKey, billing, amount, effectiveAt);
}

/** Plans that can be bought self-serve through this endpoint. */
function purchasablePlan(key) {
    const plan = planslist[key];
    if (!plan || plan.hidden || !plan.price || plan.price <= 0) return null;
    if (key === 'enterprise') return null; // sold via Contact Sales
    return plan;
}

/**
 * POST /api/v1/payment
 * Body: { opaqueData: { dataDescriptor, dataValue }, cardLast4?, cardExpiry?,
 *         plan, billing?: 'monthly'|'yearly', idempotencyKey?: string, autoRenew?: boolean }
 * opaqueData is the Accept.js / Accept mobile token; card numbers are refused
 * (see lib/cardPayment.js).
 *
 * autoRenew must be literally `true` (the checkout shows the renewal terms next to
 * the Pay button). Older clients that never showed the terms get no schedule.
 * Any purchase replaces the user's existing renewal schedule.
 *
 * The price is ALWAYS taken from the server-side plan list; any client-sent
 * `amount` / `user_id` is ignored. The plan is granted to the signed-in caller.
 *
 * Every attempt is recorded in the payment ledger (lib/paymentModel.js).
 * `idempotencyKey` (one per checkout, reused on retry) makes retries safe: an
 * approved key replays its receipt, an unresolved one refuses to charge again.
 * Only Authorize.Net responseCode 1 grants the plan; a fraud-review hold (4)
 * is recorded as `held` and grants nothing.
 *
 *   200 approved (or replay)   202 held for review   402 declined
 *   409 earlier attempt unresolved / in progress     502 gateway didn't answer
 */
export const POST = async (req) => {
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
        const { plan: planKey } = body || {};
        const billing = body?.billing === 'yearly' ? 'yearly' : 'monthly';

        const plan = purchasablePlan(planKey);
        if (!plan) return badRequest('Unknown or non-purchasable plan');
        if (billing === 'yearly' && !plan.yearlyPrice) return badRequest('Yearly billing is not available for this plan');

        const amount = billing === 'yearly' ? plan.yearlyPrice : plan.price;
        const durationDays = billing === 'yearly' ? 365 : 30;

        const { source, error: cardError, code: cardCode } = readPaymentInput(body);
        if (cardError) return NextResponse.json({ success: false, message: cardError, ...(cardCode ? { code: cardCode } : {}) }, { status: 400 });
        const cardLimited = sourceRateLimit(source);
        if (cardLimited) return cardLimited;

        // ---- Retry protection (payment ledger) ----
        const clientKey = typeof body?.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
        const idempotencyKey = IDEM_KEY_RE.test(clientKey) ? clientKey : `srv_${crypto.randomUUID()}`;
        await connectDB();

        const prior = await paymentModel.findOne({ user_id: userId, idempotencyKey }).lean();
        if (prior) {
            const replay = replayPrior(prior);
            if (replay) return replay;
        }
        // Another checkout by this user that is unresolved, or the same plan
        // bought moments ago (e.g. a double-click that generated a new key):
        // never charge on top of it.
        const blocking = await paymentModel.findOne({
            user_id: userId,
            idempotencyKey: { $ne: idempotencyKey },
            createdAt: { $gte: new Date(Date.now() - RETRY_HOLD_MS) },
            $or: [
                { status: { $in: ['pending', 'unknown', 'held'] } },
                { status: 'approved', plan: planKey, billing },
            ],
        }).sort({ createdAt: -1 }).lean();
        if (blocking) {
            const blocked = replayPrior(blocking);
            if (blocked) return blocked;
        }

        // ---- Downgrade: starts when the paid period ends; nothing charged now ----
        const currentSub = await subscriptionModel.findOne({ user_id: userId }).lean();
        if (isScheduledChange(currentSub, planKey, billing)) {
            if (body?.autoRenew !== true) {
                return badRequest('A plan change starts when your current period ends, so automatic renewal must be on.');
            }
            return scheduleDowngrade({ userId, current: currentSub, planKey, billing, amount, source, idempotencyKey, prior });
        }

        let ledger;
        try {
            ledger = prior
                // Same key, previous attempt declined: retry under the same row.
                ? await paymentModel.findOneAndUpdate(
                    { _id: prior._id, status: 'declined' },
                    {
                        $set: { status: 'pending', plan: planKey, billing, amount, message: null, responseCode: null, transactionId: null },
                        $inc: { attempts: 1 },
                    },
                    { new: true },
                )
                : await paymentModel.create({ user_id: userId, idempotencyKey, plan: planKey, billing, amount, status: 'pending' });
        } catch (e) {
            if (e?.code !== 11000) throw e; // 11000: a concurrent request with this key won the race
            ledger = null;
        }
        if (!ledger) {
            return NextResponse.json({
                success: false,
                message: 'Your previous payment is still being processed. Please wait a minute before trying again.',
            }, { status: 409 });
        }
        const reference = String(ledger._id);
        const invoiceNumber = `P${reference.slice(-14)}-${ledger.attempts}`.slice(0, 20);
        await paymentModel.updateOne({ _id: ledger._id }, { $set: { invoiceNumber } });

        const merchantAuthenticationType = new APIContracts.MerchantAuthenticationType();
        merchantAuthenticationType.setName(process.env.AUTHORIZENET_API_LOGIN_ID);
        merchantAuthenticationType.setTransactionKey(process.env.AUTHORIZENET_TRANSACTION_KEY);

        const paymentType = paymentTypeFor(source);

        const transactionSetting = new APIContracts.SettingType();
        transactionSetting.setSettingName('recurringBilling');
        transactionSetting.setSettingValue('false');
        const transactionSettings = new APIContracts.ArrayOfSetting();
        transactionSettings.setSetting([transactionSetting]);

        const transactionRequestType = new APIContracts.TransactionRequestType();
        transactionRequestType.setTransactionType(APIContracts.TransactionTypeEnum.AUTHCAPTURETRANSACTION);
        transactionRequestType.setPayment(paymentType);
        transactionRequestType.setAmount(amount);
        transactionRequestType.setTransactionSettings(transactionSettings);
        const order = new APIContracts.OrderType();
        order.setInvoiceNumber(invoiceNumber);
        order.setDescription(`${plan.title} plan (${billing})`.slice(0, 255));
        transactionRequestType.setOrder(order);
        // A token works once: to renew later, the charge also stores the card
        // as an Authorize.Net payment profile that the ARB schedule bills.
        const wantsRenewal = body?.autoRenew === true && source.kind === 'token';
        if (wantsRenewal) createProfileOnCharge(transactionRequestType, { idPrefix: 'p' });

        const createRequest = new APIContracts.CreateTransactionRequest();
        createRequest.setMerchantAuthentication(merchantAuthenticationType);
        createRequest.setTransactionRequest(transactionRequestType);

        const ctrl = new APIControllers.CreateTransactionController(createRequest.getJSON());
        ctrl.setEnvironment(authorizeNetEndpoint(SDKConstants));

        let result;
        let rawCharge = null;
        try {
            const gatewayResponse = await executeGateway(ctrl, APIContracts.CreateTransactionResponse);
            result = interpretTransaction(gatewayResponse, APIContracts);
            rawCharge = ctrl.getResponse?.() || null;
        } catch (gwErr) {
            // Timed out or no usable response: the card MAY have been charged.
            console.error('payment gateway error:', { reference, err: gwErr?.message || gwErr });
            await paymentModel.updateOne({ _id: ledger._id }, { $set: { status: 'unknown', message: String(gwErr?.error || gwErr?.message || 'gateway error').slice(0, 300) } });
            return NextResponse.json({ success: false, unknown: true, reference, message: unknownMessage(reference) }, { status: 502 });
        }

        if (result.held) {
            await paymentModel.updateOne({ _id: ledger._id }, { $set: { status: 'held', transactionId: result.transactionId, responseCode: result.responseCode } });
            console.warn('payment held for review — plan not granted', { reference, userId, planKey, transactionId: result.transactionId });
            return NextResponse.json({ success: false, held: true, reference, transactionId: result.transactionId, message: HELD_FOR_REVIEW_MESSAGE }, { status: 202 });
        }

        if (!result.success) {
            await paymentModel.updateOne({ _id: ledger._id }, { $set: { status: 'declined', responseCode: result.responseCode || null, message: String(result.error || '').slice(0, 300) } });
            return NextResponse.json({ success: false, message: result.error || 'Payment declined' }, { status: 402 });
        }

        // Recorded before the grant so a captured payment is never lost.
        const receiptToken = crypto.randomBytes(16).toString('hex');
        await paymentModel.updateOne({ _id: ledger._id }, {
            $set: { status: 'approved', transactionId: result.transactionId, responseCode: result.responseCode, receiptToken },
        });

        // ---- Grant the plan to the authenticated caller ----
        const now = new Date();
        let subscription_expire;
        try {
            const current = await subscriptionModel.findOne({ user_id: userId }).lean();
            // Renewing the same plan before it expires adds to the days already
            // paid for instead of restarting the clock.
            const currentExpire = current?.subscription_expire ? new Date(current.subscription_expire) : null;
            const extending = current?.subscription === planKey && currentExpire && currentExpire > now;
            const base = extending ? currentExpire : now;
            subscription_expire = new Date(base.getTime() + durationDays * 24 * 60 * 60 * 1000);
            await subscriptionModel.findOneAndUpdate(
                { user_id: userId },
                {
                    $set: {
                        subscription: planKey,
                        ...(extending ? {} : { subscribe_start: now }),
                        // Paying now replaces any scheduled downgrade.
                        pending_plan: null,
                        pending_billing: null,
                        pending_effective_at: null,
                        subscription_expire,
                        billing,
                        last_amount: amount,
                        last_transaction_id: result.transactionId,
                        last_receipt_token: receiptToken,
                        last_paid_at: now,
                    },
                },
                { upsert: true, new: true },
            );
        } catch (dbErr) {
            // The card was charged — surface it so support can reconcile.
            console.error('CRITICAL: payment captured but plan grant failed', { reference, userId, planKey, transactionId: result.transactionId, err: dbErr?.message });
            await paymentModel.updateOne({ _id: ledger._id }, { $set: { grantError: String(dbErr?.message || 'grant failed').slice(0, 300) } }).catch(() => {});
            return NextResponse.json({
                success: false,
                charged: true,
                transactionId: result.transactionId,
                message: 'Your payment went through but we could not activate your plan. Please contact support with your transaction ID.',
            }, { status: 500 });
        }

        await paymentModel.updateOne({ _id: ledger._id }, { $set: { subscriptionExpire: subscription_expire } }).catch(() => {});

        let userdetail = null;
        try {
            userdetail = await (await clerkClient()).users.getUser(userId);
        } catch (e) {
            console.error('payment: could not load Clerk user (non-fatal):', e?.message);
        }

        // ---- Automatic renewal ----
        // This purchase replaces any earlier schedule (plan change or early renewal).
        let autoRenew = false;
        let autoRenewError = null;
        const AUTO_RENEW_FAILED = 'Your plan is active, but we could not turn on automatic renewal. You can buy it again before it ends.';
        try {
            const existing = await subscriptionModel.findOne({ user_id: userId }).lean();
            if (existing?.arb_subscription_id) await retireCurrentRenewal(existing);
            const chargeProfile = wantsRenewal ? profileFromChargeResponse(rawCharge) : null;
            if (wantsRenewal && !chargeProfile) {
                console.error('payment: card not stored with the charge; no auto-renew', { userId, reference });
                autoRenewError = AUTO_RENEW_FAILED;
            } else if (body?.autoRenew === true) {
                const created = await createPlanRenewal({
                    planKey,
                    billing,
                    amount,
                    ...(chargeProfile ? { profile: chargeProfile } : { card: source.card }),
                    startAt: subscription_expire,
                    firstName: userdetail?.firstName,
                    lastName: userdetail?.lastName,
                    email: userdetail?.primaryEmailAddress?.emailAddress,
                    invoiceNumber: `R${String(ledger._id).slice(-14)}-${ledger.attempts || 1}`,
                });
                if (created.subscriptionId) {
                    await subscriptionModel.updateOne({ user_id: userId }, {
                        $set: {
                            auto_renew: true,
                            arb_subscription_id: created.subscriptionId,
                            arb_status: 'active',
                            arb_last_paynum: 0,
                            arb_failed_paynum: 0,
                            renewal_failed_at: null,
                            renew_card_last4: source.last4 || last4FromChargeResponse(rawCharge),
                            renew_card_expiry: source.expiry,
                            anet_customer_profile_id: chargeProfile?.customerProfileId || null,
                            anet_payment_profile_id: chargeProfile?.paymentProfileId || null,
                            arb_plan: planKey,
                            arb_billing: billing,
                        },
                    });
                    autoRenew = true;
                } else {
                    console.error('payment: auto-renew schedule not created', { userId, reference, err: created.error });
                    autoRenewError = AUTO_RENEW_FAILED;
                }
            }
        } catch (renewErr) {
            console.error('payment: auto-renew setup failed (non-fatal):', renewErr?.message || renewErr);
            if (body?.autoRenew === true) autoRenewError = AUTO_RENEW_FAILED;
        }

        try {
            const email = userdetail?.primaryEmailAddress?.emailAddress;
            if (email) {
                const period = billing === 'yearly' ? '365 days' : '30 days';
                const renewNote = autoRenew
                    ? `Your plan renews automatically every ${period} at $${amount}, starting ${formatDate(subscription_expire).slice(0, 10)}, until you cancel. ` +
                      'Turn off auto-renew any time in Dashboard > Settings; your plan then stays active until the end of the period you paid for.'
                    : '';
                const invoice = generateInvoice(
                    formatDate(now),
                    amount,
                    formatDate(subscription_expire),
                    `${userdetail?.firstName || ''} ${userdetail?.lastName || ''}`,
                    email,
                    renewNote,
                    {
                        planTitle: plan.title,
                        billing,
                        transactionId: result.transactionId,
                        cardLast4: source.last4 || last4FromChargeResponse(rawCharge),
                    },
                );
                await sendEmail(email, `Your SingAlong Connect receipt: ${plan.title} plan`, '', invoice);
            }
        } catch (mailErr) {
            console.error('payment receipt email failed (non-fatal):', mailErr?.message);
        }

        return NextResponse.json({
            success: true,
            transactionId: result.transactionId,
            receipt: receiptToken,
            plan: planKey,
            billing,
            amount,
            autoRenew,
            ...(autoRenew ? { renewsOn: subscription_expire } : {}),
            ...(autoRenewError ? { autoRenewError } : {}),
        }, { status: 200 });
    } catch (error) {
        console.error('POST /api/v1/payment error:', error);
        return serverError('Payment could not be processed. Please try again.');
    }
};
