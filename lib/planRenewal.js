import { APIContracts, APIControllers, Constants as SDKConstants } from 'authorizenet';
import { clerkClient } from '@clerk/nextjs/server';
import connectDB from '@/lib/connnectDB';
import subscriptionModel from '@/lib/userModel';
import paymentModel from '@/lib/paymentModel';
import { notify } from '@/lib/notify';
import sendEmail from '@/lib/sendEmail';
import { planslist } from '@/constants';
import { executeGateway, authorizeNetEndpoint } from '@/lib/requestGuards';
import { storeCard } from '@/lib/cardPayment';

/**
 * Automatic plan renewal through Authorize.Net ARB (Automated Recurring Billing).
 *
 * How it fits together:
 *   1. Checkout charges the first period itself (AUTH_CAPTURE, payment route), grants
 *      the plan, then — only if the customer agreed to auto-renew — creates an ARB
 *      schedule that starts ON the new expiry date and repeats every 30 / 365 days,
 *      the same length as a checkout period. One schedule per user; a new purchase
 *      replaces (cancels) the old one.
 *   2. Authorize.Net charges the card on each billing date (~2am Mountain Time).
 *   3. runRenewalSync() (in-process scheduler hourly + CRON route) asks Authorize.Net
 *      for the schedule's charges, confirms each one with getTransactionDetails, and
 *      extends the plan once per payment number. A conditional update on
 *      arb_last_paynum makes this idempotent, and each renewal is written to the
 *      payment ledger as `arb_<transId>`.
 *   4. While a schedule is active the plan stays usable for RENEWAL_GRACE_DAYS after
 *      the expiry, so the gap between the charge and the next sync never locks a
 *      paying church out. A failed charge, or a suspended / cancelled schedule, ends
 *      the grace and the plan lapses to free.
 */

import { RENEWAL_GRACE_DAYS, planIsActive, renewalPlan } from '@/lib/subscriptionStatus';

export { RENEWAL_GRACE_DAYS, planIsActive };
const DAY_MS = 24 * 60 * 60 * 1000;

/** Period length in days; ARB uses the same so expiry dates stay aligned with billing dates. */
export const periodDays = (billing) => (billing === 'yearly' ? 365 : 30);

/** ARB start dates are calendar dates in the merchant's time zone (Mountain Time). */
export function arbDate(d) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function merchantAuth() {
    const m = new APIContracts.MerchantAuthenticationType();
    m.setName(process.env.AUTHORIZENET_API_LOGIN_ID);
    m.setTransactionKey(process.env.AUTHORIZENET_TRANSACTION_KEY);
    return m;
}

/** The SDK's list wrappers choke on the JSON list shape; read these responses raw. */
class RawResponse { constructor(o) { Object.assign(this, o || {}); } }
const asList = (v, key) => (Array.isArray(v) ? v : Array.isArray(v?.[key]) ? v[key] : v?.[key] ? [v[key]] : []);
const resultOk = (r) => String(r?.messages?.resultCode || '').toLowerCase() === 'ok';
const firstMessage = (r) => asList(r?.messages, 'message')[0]?.text || null;

/** An Error that also carries `.error`, the shape executeGateway rejects with. */
function gatewayFailure(message) {
    const e = new Error(message);
    e.error = message;
    return e;
}

function runController(name, request, ResponseClass = RawResponse) {
    const ctrl = new APIControllers[name](request.getJSON());
    ctrl.setEnvironment(authorizeNetEndpoint(SDKConstants));
    return executeGateway(ctrl, ResponseClass);
}

function cardPayment(card) {
    const creditCard = new APIContracts.CreditCardType();
    creditCard.setCardNumber(card.number);
    creditCard.setExpirationDate(card.expiration);
    creditCard.setCardCode(card.cvv);
    const payment = new APIContracts.PaymentType();
    payment.setCreditCard(creditCard);
    return payment;
}

/** ARB `profile`: a customer payment profile stored at Authorize.Net. */
export function profileRef({ customerProfileId, paymentProfileId }) {
    const ref = new APIContracts.CustomerProfileIdType();
    ref.setCustomerProfileId(String(customerProfileId));
    ref.setCustomerPaymentProfileId(String(paymentProfileId));
    return ref;
}

/**
 * Create the ARB schedule for a plan. The first ARB charge is on `startAt` (the
 * expiry of the period the customer just paid for).
 * @returns {Promise<{subscriptionId?: string, error?: string}>}
 */
export async function createPlanRenewal({ planKey, billing, amount, card, profile, startAt, firstName, lastName, email, invoiceNumber }) {
    const interval = new APIContracts.PaymentScheduleType.Interval();
    interval.setLength(periodDays(billing));
    interval.setUnit(APIContracts.ARBSubscriptionUnitEnum.DAYS);

    const schedule = new APIContracts.PaymentScheduleType();
    schedule.setInterval(interval);
    schedule.setStartDate(arbDate(startAt));
    schedule.setTotalOccurrences(9999); // ongoing until cancelled
    schedule.setTrialOccurrences(0);

    const sub = new APIContracts.ARBSubscriptionType();
    sub.setName(`HGSingAlong ${planslist[planKey]?.title || planKey} (${billing})`.slice(0, 50));
    sub.setPaymentSchedule(schedule);
    sub.setAmount(amount);
    if (profile) {
        // Card stored at Authorize.Net (tokenized checkout): bill that profile.
        sub.setProfile(profileRef(profile));
    } else {
        // Legacy raw-card path (ALLOW_RAW_CARD_PAYMENTS=1 only).
        sub.setPayment(cardPayment(card));
        const billTo = new APIContracts.NameAndAddressType();
        billTo.setFirstName(String(firstName || 'HGSingAlong').slice(0, 50));
        billTo.setLastName(String(lastName || 'Customer').slice(0, 50));
        sub.setBillTo(billTo);
    }
    if (invoiceNumber) {
        // A unique invoice keeps a replacement schedule from tripping ARB's duplicate check.
        const order = new APIContracts.OrderType();
        order.setInvoiceNumber(invoiceNumber);
        order.setDescription('Plan auto-renewal');
        sub.setOrder(order);
    }
    if (email && !profile) {
        const customer = new APIContracts.CustomerType();
        customer.setEmail(email);
        sub.setCustomer(customer);
    }

    const req = new APIContracts.ARBCreateSubscriptionRequest();
    req.setMerchantAuthentication(merchantAuth());
    req.setSubscription(sub);

    try {
        const res = await runController('ARBCreateSubscriptionController', req);
        if (resultOk(res) && res.subscriptionId) return { subscriptionId: String(res.subscriptionId) };
        return { error: firstMessage(res) || 'Auto-renew could not be set up' };
    } catch (e) {
        return { error: e?.error || 'Auto-renew could not be set up' };
    }
}

/**
 * Replace the card on an existing ARB schedule. Charges nothing: the next renewal
 * simply uses the new card. Safe to repeat.
 *
 * A token (the normal case) is stored as a new payment profile on the schedule's
 * Authorize.Net customer, and the schedule is pointed at it. `profile` is the
 * customer the caller already knows about ({ customerProfileId }), if any;
 * otherwise it is read from the schedule. A raw card (legacy switch only) is set
 * on the schedule directly.
 * @returns {Promise<{ok: boolean, error?: string, unknown?: boolean, profile?: {customerProfileId, paymentProfileId}}>}
 */
export async function updateRenewalCard(subscriptionId, source, { firstName, lastName, email, customerProfileId = null } = {}) {
    const sub = new APIContracts.ARBSubscriptionType();
    let stored = null;
    if (source.kind === 'token') {
        let customerId = customerProfileId;
        if (!customerId) {
            try {
                customerId = (await getRenewalStatus(subscriptionId)).customerProfileId;
            } catch (e) {
                return { ok: false, unknown: true, error: e?.error || 'The card could not be updated' };
            }
        }
        stored = await storeCard(source, { customerProfileId: customerId, email, firstName, lastName, idPrefix: 'p' });
        if (!stored.paymentProfileId) return { ok: false, unknown: !!stored.unknown, error: stored.error };
        sub.setProfile(profileRef(stored));
    } else {
        sub.setPayment(cardPayment(source.card));
        if (firstName || lastName) {
            const billTo = new APIContracts.NameAndAddressType();
            billTo.setFirstName(String(firstName || 'HGSingAlong').slice(0, 50));
            billTo.setLastName(String(lastName || 'Customer').slice(0, 50));
            sub.setBillTo(billTo);
        }
    }

    const req = new APIContracts.ARBUpdateSubscriptionRequest();
    req.setMerchantAuthentication(merchantAuth());
    req.setSubscriptionId(subscriptionId);
    req.setSubscription(sub);
    try {
        const res = await runController('ARBUpdateSubscriptionController', req);
        if (resultOk(res)) return { ok: true, ...(stored ? { profile: { customerProfileId: stored.customerProfileId, paymentProfileId: stored.paymentProfileId } } : {}) };
        return { ok: false, error: firstMessage(res) || 'The card could not be updated' };
    } catch (e) {
        return { ok: false, unknown: true, error: e?.error || 'The card could not be updated' };
    }
}

/** Cancel an ARB schedule. Already-cancelled schedules count as cancelled. */
export async function cancelRenewal(subscriptionId) {
    const req = new APIContracts.ARBCancelSubscriptionRequest();
    req.setMerchantAuthentication(merchantAuth());
    req.setSubscriptionId(subscriptionId);
    try {
        const res = await runController('ARBCancelSubscriptionController', req);
        if (resultOk(res)) return { ok: true };
        const status = await getRenewalStatus(subscriptionId).catch(() => null);
        if (status && status.status !== 'active' && status.status !== 'suspended') return { ok: true };
        return { ok: false, error: firstMessage(res) || 'Cancel failed' };
    } catch (e) {
        return { ok: false, error: e?.error || 'Cancel failed' };
    }
}

/** Schedule status plus its charges (payNum, attempts, transIds). */
export async function getRenewalStatus(subscriptionId) {
    const req = new APIContracts.ARBGetSubscriptionRequest();
    req.setMerchantAuthentication(merchantAuth());
    req.setSubscriptionId(subscriptionId);
    req.setIncludeTransactions(true);
    const res = await runController('ARBGetSubscriptionController', req);
    if (!resultOk(res) || !res.subscription) throw gatewayFailure(firstMessage(res) || 'Could not read subscription');
    const prof = res.subscription.profile;
    return {
        status: String(res.subscription.status || '').toLowerCase(),
        customerProfileId: prof?.customerProfileId ? String(prof.customerProfileId) : null,
        paymentProfileId: prof?.paymentProfile?.customerPaymentProfileId ? String(prof.paymentProfile.customerPaymentProfileId) : null,
        transactions: asList(res.subscription.arbTransactions, 'arbTransaction')
            .map((t) => ({
                transId: t?.transId ? String(t.transId) : null,
                payNum: Number(t?.payNum) || 0,
                submitTime: t?.submitTimeUTC ? new Date(t.submitTimeUTC) : null,
            }))
            .filter((t) => t.transId && t.transId !== '0' && t.payNum > 0),
    };
}

const SETTLED_OK = new Set(['capturedpendingsettlement', 'settledsuccessfully']);
const STILL_PENDING = new Set(['fdspendingreview', 'fdsauthorizedpendingreview', 'authorizedpendingcapture', 'underreview', 'pendingfinalsettlement', 'pendingsettlement']);

/** @returns {Promise<'paid'|'pending'|'failed'>} plus amount */
export async function checkCharge(transId, subscriptionId) {
    const req = new APIContracts.GetTransactionDetailsRequest();
    req.setMerchantAuthentication(merchantAuth());
    req.setTransId(transId);
    const res = await runController('GetTransactionDetailsController', req);
    const tx = res?.transaction;
    if (!resultOk(res) || !tx) throw gatewayFailure(firstMessage(res) || 'Could not read transaction');
    if (tx.subscription?.id && String(tx.subscription.id) !== String(subscriptionId)) return { state: 'failed' };
    const status = String(tx.transactionStatus || '').toLowerCase();
    if (STILL_PENDING.has(status)) return { state: 'pending' };
    if (String(tx.responseCode) === '1' && SETTLED_OK.has(status)) {
        return { state: 'paid', amount: Number(tx.settleAmount || tx.authAmount) || null, submitTime: tx.submitTimeUTC ? new Date(tx.submitTimeUTC) : null };
    }
    return { state: 'failed' };
}

async function contactFor(userId) {
    try {
        const u = await (await clerkClient()).users.getUser(userId);
        return { email: u?.primaryEmailAddress?.emailAddress || null, name: `${u?.firstName || ''} ${u?.lastName || ''}`.trim() };
    } catch {
        return { email: null, name: '' };
    }
}

async function tellCustomer(userId, title, body) {
    try {
        await notify({ userId, type: 'system', title, body, link: '/dashboard/settings', icon: '💳' });
    } catch { /* non-fatal */ }
    try {
        const { email, name } = await contactFor(userId);
        if (email) await sendEmail(email, title, `Hello ${name || 'there'},\n\n${body}\n\nThe HGSingAlong Team`);
    } catch (e) {
        console.error('renewal email failed (non-fatal):', e?.message);
    }
}

const fmt = (d) => new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

/**
 * Apply one confirmed ARB charge. Idempotent: only applies if payNum is newer
 * than arb_last_paynum for this exact schedule.
 */
async function applyRenewal(sub, { transId, payNum, amount, submitTime }) {
    // The schedule may pay for a different plan than the current one (a scheduled
    // downgrade); its first confirmed charge switches the plan.
    const { plan: planKey, billing } = renewalPlan(sub);
    const switching = planKey !== sub.subscription || billing !== (sub.billing === 'yearly' ? 'yearly' : 'monthly');
    const days = periodDays(billing);
    const now = new Date();
    const current = sub.subscription_expire ? new Date(sub.subscription_expire) : now;
    const paidAt = submitTime || now;
    // Paid within the grace window: continue from the old expiry (no lost or extra days).
    // Paid long after it lapsed: start the new period from the payment.
    const base = current.getTime() + RENEWAL_GRACE_DAYS * DAY_MS >= paidAt.getTime() ? current : paidAt;
    const newExpire = new Date(base.getTime() + days * DAY_MS);

    const res = await subscriptionModel.updateOne(
        { _id: sub._id, arb_subscription_id: sub.arb_subscription_id, arb_last_paynum: { $lt: payNum } },
        {
            $set: {
                subscription_expire: newExpire,
                arb_last_paynum: payNum,
                last_amount: amount ?? sub.last_amount,
                last_transaction_id: transId,
                last_paid_at: paidAt,
                renewal_failed_at: null,
                ...(switching ? {
                    subscription: planKey,
                    billing,
                    subscribe_start: base,
                    pending_plan: null,
                    pending_billing: null,
                    pending_effective_at: null,
                } : {}),
            },
        },
    );
    if (!res.modifiedCount) return false; // another sync got here first

    const plan = planslist[planKey];
    await paymentModel.updateOne(
        { user_id: sub.user_id, idempotencyKey: `arb_${transId}` },
        {
            $setOnInsert: {
                plan: planKey,
                billing,
                amount: amount ?? (billing === 'yearly' ? plan?.yearlyPrice : plan?.price) ?? 0,
                status: 'approved',
                transactionId: transId,
                responseCode: '1',
                subscriptionExpire: newExpire,
                source: 'renewal',
                arbSubscriptionId: sub.arb_subscription_id,
            },
        },
        { upsert: true },
    ).catch((e) => console.error('renewal ledger write failed:', e?.message, transId));

    await tellCustomer(sub.user_id, switching ? `Your HGSingAlong plan is now ${plan?.title || planKey}` : 'Your HGSingAlong plan has renewed',
        `We charged $${amount ?? sub.last_amount} for your ${plan?.title || planKey} plan. ` +
        `It is now active until ${fmt(newExpire)} and will renew automatically. ` +
        'You can turn off auto-renew any time in Settings.');
    sub.subscription_expire = newExpire;
    sub.arb_last_paynum = payNum;
    if (switching) {
        sub.subscription = planKey;
        sub.billing = billing;
        sub.pending_plan = null;
    }
    return true;
}

/**
 * Bring one subscription's renewal state up to date with Authorize.Net.
 * @returns {Promise<'renewed'|'failed'|'pending'|'stopped'|'unchanged'>}
 */
export async function syncRenewal(sub, now = new Date()) {
    const id = sub.arb_subscription_id;
    const { status, transactions } = await getRenewalStatus(id);

    let outcome = 'unchanged';
    const byPayNum = new Map();
    for (const t of transactions) {
        if (t.payNum <= (sub.arb_last_paynum || 0)) continue;
        if (!byPayNum.has(t.payNum)) byPayNum.set(t.payNum, []);
        byPayNum.get(t.payNum).push(t);
    }

    for (const payNum of [...byPayNum.keys()].sort((a, b) => a - b)) {
        let paid = null;
        let pending = false;
        for (const t of byPayNum.get(payNum)) {
            const c = await checkCharge(t.transId, id);
            if (c.state === 'paid') { paid = { ...c, transId: t.transId, payNum, submitTime: c.submitTime || t.submitTime }; break; }
            if (c.state === 'pending') pending = true;
        }
        if (paid) {
            if (await applyRenewal(sub, paid)) outcome = 'renewed';
            continue;
        }
        if (pending) { outcome = 'pending'; break; }
        // Every attempt for this payment failed.
        if (payNum > (sub.arb_failed_paynum || 0)) {
            await subscriptionModel.updateOne({ _id: sub._id }, { $set: { arb_failed_paynum: payNum, renewal_failed_at: now } });
            sub.arb_failed_paynum = payNum;
            await tellCustomer(sub.user_id, 'Your HGSingAlong renewal payment failed',
                'We could not charge your card for your plan renewal, so your plan will move to the free Starter plan. ' +
                'To keep your plan, buy it again from the Pricing page with a working card.');
        }
        outcome = 'failed';
        break;
    }

    if (status && status !== 'active') {
        // Suspended / cancelled / terminated / expired at the gateway: no more renewals,
        // so the grace period no longer applies.
        await subscriptionModel.updateOne({ _id: sub._id, arb_subscription_id: id }, { $set: { arb_status: status, auto_renew: false } });
        if (status === 'suspended' || status === 'terminated') {
            await tellCustomer(sub.user_id, 'Auto-renew for your HGSingAlong plan has stopped',
                `Your card company or our payment processor stopped the automatic renewal (status: ${status}). ` +
                `Your plan stays active until ${fmt(sub.subscription_expire)}. Buy it again from the Pricing page to keep it.`);
        }
        return outcome === 'renewed' ? 'renewed' : 'stopped';
    }
    if (outcome === 'failed') {
        // A failed renewal ends the grace period: stop pretending it will be paid.
        await subscriptionModel.updateOne({ _id: sub._id, arb_subscription_id: id }, { $set: { arb_status: 'payment_failed' } });
    } else if (sub.arb_status !== 'active') {
        await subscriptionModel.updateOne({ _id: sub._id, arb_subscription_id: id }, { $set: { arb_status: 'active' } });
    }
    return outcome;
}

/**
 * Scan every subscription that is due for renewal (expiry within a day, or in the
 * grace window) and every replaced schedule still waiting to be cancelled.
 */
export async function runRenewalSync(now = new Date()) {
    await connectDB();
    const result = { checked: 0, renewed: 0, failed: 0, pending: 0, stopped: 0, cancelled: 0, errors: 0 };

    const due = await subscriptionModel.find({
        auto_renew: true,
        arb_subscription_id: { $ne: null },
        subscription_expire: { $ne: null, $lte: new Date(now.getTime() + DAY_MS) },
    }).limit(500).lean();

    for (const sub of due) {
        // Past the grace window with no payment: stop checking; the plan has lapsed.
        if (new Date(sub.subscription_expire).getTime() + 30 * DAY_MS < now.getTime()) continue;
        result.checked += 1;
        try {
            const outcome = await syncRenewal(sub, now);
            if (outcome in result) result[outcome] += 1;
        } catch (e) {
            result.errors += 1;
            console.error('[renewal-sync] failed for', sub.user_id, e?.error || e?.message || e);
        }
    }

    const orphans = await subscriptionModel.find({ 'arb_cancel_pending.0': { $exists: true } }).limit(200).lean();
    for (const sub of orphans) {
        for (const oldId of sub.arb_cancel_pending) {
            const r = await cancelRenewal(oldId);
            if (r.ok) {
                await subscriptionModel.updateOne({ _id: sub._id }, { $pull: { arb_cancel_pending: oldId } });
                result.cancelled += 1;
            } else {
                result.errors += 1;
                console.error('[renewal-sync] could not cancel replaced schedule', oldId, r.error);
            }
        }
    }
    return result;
}

/**
 * Cancel the user's current schedule (if any) because it's being replaced or the
 * customer turned auto-renew off. If the gateway call fails the id is queued on
 * arb_cancel_pending and runRenewalSync keeps retrying, so the customer is never
 * billed by two schedules.
 */
export async function retireCurrentRenewal(sub) {
    const id = sub?.arb_subscription_id;
    if (!id) return { ok: true };
    const r = await cancelRenewal(id);
    await subscriptionModel.updateOne(
        { _id: sub._id, arb_subscription_id: id },
        {
            $set: {
                arb_subscription_id: null, auto_renew: false, arb_status: 'canceled', arb_last_paynum: 0, arb_failed_paynum: 0,
                arb_plan: null, arb_billing: null, pending_plan: null, pending_billing: null, pending_effective_at: null,
            },
            ...(r.ok ? {} : { $addToSet: { arb_cancel_pending: id } }),
        },
    );
    if (!r.ok) console.error('CRITICAL: could not cancel ARB schedule, queued for retry', { userId: sub.user_id, id, err: r.error });
    return r;
}
