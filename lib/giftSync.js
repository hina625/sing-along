import crypto from 'crypto';
import connectDB from '@/lib/connnectDB';
import donationModel from '@/lib/donationModel';
import sendEmail from '@/lib/sendEmail';
import { notify } from '@/lib/notify';
import { cancelRenewal, getRenewalStatus, checkCharge } from '@/lib/planRenewal';
import { SITE_URL } from '@/lib/siteUrl';

/**
 * Recurring gifts (Authorize.Net ARB), kept in step with the gateway.
 *
 *   - The gift's own row (the one holding `subscriptionId`) is the first gift,
 *     charged when the donor signs up. ARB charges every later one.
 *   - runGiftSync() (hourly, with the plan renewal sync) asks Authorize.Net for
 *     each schedule's charges, confirms each with getTransactionDetails and
 *     records it as its own donation row (`recurringOf` = the schedule), once
 *     per payment number. It also records failed charges and a schedule that was
 *     suspended, cancelled or ended at the gateway.
 *   - Older gifts (before charges were taken at sign-up) have a `pending` row
 *     with no transaction; their first ARB charge completes that row.
 *   - Donors get a private "manage your gift" link by email, so they can cancel
 *     without an account. Only a sha256 of its token is stored.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const STOPPED = new Set(['canceled', 'cancelled', 'terminated', 'expired']);

export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export function newManageToken() {
    const token = crypto.randomBytes(24).toString('hex');
    return { token, hash: hashToken(token) };
}

export const manageLink = (token) => `${SITE_URL}/donate/manage?token=${token}`;

export function nextChargeAfter(frequency, fromDate = new Date()) {
    const d = new Date(fromDate);
    if (frequency === 'weekly') d.setDate(d.getDate() + 7);
    else if (frequency === 'yearly') d.setFullYear(d.getFullYear() + 1);
    else d.setMonth(d.getMonth() + 1);
    return d;
}

/** The schedule row for a manage-link token, or null. */
export async function findGiftByToken(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{48}$/.test(token)) return null;
    await connectDB();
    return donationModel.findOne({ manageTokenHash: hashToken(token), subscriptionId: { $type: 'string' } }).lean();
}

/** What a donor sees on the manage page. No card or contact data. */
export function giftSummary(row) {
    const stopped = !!row.cancelledAt || STOPPED.has(String(row.arbStatus || ''));
    return {
        amount: row.amount,
        currency: row.currency || 'USD',
        frequency: row.frequency,
        startedAt: row.timestamp,
        nextChargeDate: stopped ? null : row.nextChargeDate,
        status: stopped ? 'cancelled' : row.arbStatus === 'suspended' ? 'suspended' : 'active',
        cancelledAt: row.cancelledAt || null,
    };
}

/**
 * Stop a recurring gift at Authorize.Net and mark it cancelled. The first
 * gift keeps its 'succeeded' status (it was paid); only a gift that was never
 * charged becomes 'cancelled'.
 * @returns {Promise<{ok: boolean, already?: boolean, error?: string}>}
 */
export async function cancelGift(row) {
    if (row.cancelledAt || STOPPED.has(String(row.arbStatus || ''))) {
        if (!row.cancelledAt) {
            await donationModel.updateOne({ _id: row._id }, { $set: { cancelledAt: new Date(), nextChargeDate: null } });
        }
        return { ok: true, already: true };
    }
    const r = await cancelRenewal(row.subscriptionId);
    if (!r.ok) return { ok: false, error: r.error };
    const neverCharged = row.status === 'pending' && !row.transactionId;
    await donationModel.updateOne(
        { _id: row._id },
        {
            $set: {
                cancelledAt: new Date(),
                nextChargeDate: null,
                arbStatus: 'canceled',
                ...(neverCharged ? { status: 'cancelled' } : {}),
            },
        },
    );
    return { ok: true };
}

const money = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

async function tellDonor(row, subject, text) {
    if (row.donorUserId) {
        try {
            await notify({ userId: row.donorUserId, type: 'donation.received', title: subject, body: text, link: '/dashboard', icon: '💳' });
        } catch { /* non-fatal */ }
    }
    if (row.email) {
        try {
            const name = `${row.firstName || ''} ${row.lastName || ''}`.trim() || 'friend';
            await sendEmail(row.email, subject, `Hello ${name},\n\n${text}\n\nWarm regards,\nThe Hallelujah Gospel Globally Team`);
        } catch (e) {
            console.error('gift email failed (non-fatal):', e?.message);
        }
    }
}

/** Record one confirmed ARB charge. Idempotent per transaction and per payNum. */
async function recordCharge(row, { transId, payNum, amount, submitTime }) {
    const paidAt = submitTime || new Date();
    const claimed = await donationModel.updateOne(
        { _id: row._id, arbLastPayNum: { $lt: payNum } },
        { $set: { arbLastPayNum: payNum, nextChargeDate: nextChargeAfter(row.frequency, paidAt) } },
    );
    if (!claimed.modifiedCount) return false; // another sync recorded it

    if (payNum === 1 && row.status === 'pending' && !row.transactionId) {
        // Older gift: ARB's first charge IS the first gift.
        await donationModel.updateOne({ _id: row._id }, { $set: { status: 'succeeded', transactionId: transId, timestamp: paidAt } });
    } else {
        await donationModel.updateOne(
            { transactionId: transId },
            {
                $setOnInsert: {
                    transactionId: transId,
                    recurringOf: row.subscriptionId,
                    isRecurring: true,
                    frequency: row.frequency,
                    donorUserId: row.donorUserId,
                    hostUserId: row.hostUserId,
                    workspaceId: row.workspaceId,
                    firstName: row.firstName,
                    lastName: row.lastName,
                    email: row.email,
                    amount: amount ?? row.amount,
                    currency: row.currency || 'USD',
                    method: 'card',
                    status: 'succeeded',
                    receiptToken: crypto.randomBytes(16).toString('hex'),
                    timestamp: paidAt,
                },
            },
            { upsert: true },
        );
    }
    await tellDonor(row, 'Thank you for your gift',
        `We received your ${row.frequency} partnership gift of ${money(amount ?? row.amount)}. ` +
        'Thank you for partnering with Hallelujah Gospel Globally. ' +
        'You can cancel future gifts any time with the "manage your gift" link in your first confirmation email.');
    return true;
}

/**
 * Bring one recurring gift up to date with Authorize.Net.
 * @returns {Promise<'recorded'|'failed'|'pending'|'stopped'|'unchanged'>}
 */
export async function syncGift(row, now = new Date()) {
    const { status, transactions } = await getRenewalStatus(row.subscriptionId);
    let outcome = 'unchanged';

    const byPayNum = new Map();
    for (const t of transactions) {
        if (t.payNum <= (row.arbLastPayNum || 0)) continue;
        if (!byPayNum.has(t.payNum)) byPayNum.set(t.payNum, []);
        byPayNum.get(t.payNum).push(t);
    }
    for (const payNum of [...byPayNum.keys()].sort((a, b) => a - b)) {
        let paid = null;
        let pending = false;
        for (const t of byPayNum.get(payNum)) {
            const c = await checkCharge(t.transId, row.subscriptionId);
            if (c.state === 'paid') { paid = { ...c, transId: t.transId, payNum, submitTime: c.submitTime || t.submitTime }; break; }
            if (c.state === 'pending') pending = true;
        }
        if (paid) {
            if (await recordCharge(row, paid)) outcome = 'recorded';
            row.arbLastPayNum = payNum;
            continue;
        }
        if (pending) { outcome = 'pending'; break; }
        if (payNum > (row.arbFailedPayNum || 0)) {
            await donationModel.updateOne({ _id: row._id }, { $set: { arbFailedPayNum: payNum, nextChargeDate: nextChargeAfter(row.frequency, now) } });
            row.arbFailedPayNum = payNum;
            await tellDonor(row, 'Your gift did not go through',
                `We could not charge your card for your ${row.frequency} gift of ${money(row.amount)}. ` +
                'Your card company may have declined it. No action is needed if you meant to stop giving; ' +
                'to keep giving, set up a new gift on our Donate page.');
        }
        outcome = 'failed';
        break;
    }

    const set = { lastSyncedAt: now };
    if (status) set.arbStatus = status;
    if (status && STOPPED.has(status) && !row.cancelledAt) {
        set.cancelledAt = now;
        set.nextChargeDate = null;
        outcome = outcome === 'recorded' ? 'recorded' : 'stopped';
    }
    if (status === 'suspended' && row.arbStatus !== 'suspended') {
        await tellDonor(row, 'Your recurring gift is paused',
            `Our payment processor paused your ${row.frequency} gift of ${money(row.amount)} after a payment did not go through. ` +
            'To keep giving, set up a new gift on our Donate page.');
        if (outcome === 'unchanged') outcome = 'stopped';
    }
    await donationModel.updateOne({ _id: row._id }, { $set: set });
    return outcome;
}

/**
 * Check every recurring gift that is due (next charge within a day), never
 * checked, or not checked for a day. Runs hourly with the plan renewal sync.
 */
export async function runGiftSync(now = new Date()) {
    await connectDB();
    const result = { checked: 0, recorded: 0, failed: 0, pending: 0, stopped: 0, errors: 0 };
    const rows = await donationModel.find({
        isRecurring: true,
        subscriptionId: { $type: 'string' },
        cancelledAt: null,
        arbStatus: { $nin: [...STOPPED] },
        $or: [
            { nextChargeDate: { $lte: new Date(now.getTime() + DAY_MS) } },
            { lastSyncedAt: null },
            { lastSyncedAt: { $lte: new Date(now.getTime() - DAY_MS) } },
        ],
    }).sort({ lastSyncedAt: 1 }).limit(300).lean();

    for (const row of rows) {
        result.checked += 1;
        try {
            const outcome = await syncGift(row, now);
            if (outcome in result) result[outcome] += 1;
        } catch (e) {
            result.errors += 1;
            console.error('[gift-sync] failed for', row.subscriptionId, e?.error || e?.message || e);
        }
    }
    return result;
}
