// Automatic plan renewal (Authorize.Net ARB): schedule created at checkout, renewals
// applied by the sync job exactly once, grace period, failures, and turning it off.
// Legacy raw-card path (ALLOW_RAW_CARD_PAYMENTS=1). Tokenized cards: tests/limits/card-tokens.test.mjs.
process.env.ALLOW_RAW_CARD_PAYMENTS = '1';
import { describe, it, expect } from 'vitest';
import { call, route, B } from '../helpers.mjs';
import subscriptionModel from '@/lib/userModel';
import paymentModel from '@/lib/paymentModel';
import notificationModel from '@/lib/notificationModel';
import { resolveUserPlan } from '@/lib/planLimits';
import { runRenewalSync, arbDate } from '@/lib/planRenewal';
import { planIsActive } from '@/lib/subscriptionStatus';

const DAY = 864e5;
const CARD = { cardNumber: '4111111111111111', expiryMonth: 12, expiryYear: new Date().getFullYear() + 2, cvv: '123' };
const OK = { resultCode: 'Ok', message: [{ code: 'I00001', text: 'Successful.' }] };
const ERR = (text) => ({ resultCode: 'Error', message: [{ code: 'E00001', text }] });
const approvedCharge = {
  transactionResponse: { responseCode: '1', transId: 'tx_first', messages: [{ code: '1', description: 'Approved.' }] },
  messages: OK,
};

/** Gateway double: per-controller answers, with sensible defaults. */
function gateway({ create, get, details, cancel } = {}) {
  globalThis.__anet.handler = (name, req) => {
    switch (name) {
      case 'CreateTransactionController': return approvedCharge;
      case 'ARBCreateSubscriptionController': return create ?? { subscriptionId: 'sub_new', messages: OK };
      case 'ARBCancelSubscriptionController': return cancel ?? { messages: OK };
      case 'ARBGetSubscriptionController': return typeof get === 'function' ? get(req) : get;
      case 'GetTransactionDetailsController': {
        const id = req.getTransactionDetailsRequest.transId;
        return typeof details === 'function' ? details(id) : details;
      }
      default: return null;
    }
  };
}
const calls = (name) => globalThis.__anet.log.filter((l) => l.name === name);
const arbCreateSub = () => calls('ARBCreateSubscriptionController')[0]?.req.ARBCreateSubscriptionRequest.subscription;

const buy = async (body = {}) => call(await route('v1/payment'), 'POST', { user: B, body: { ...CARD, plan: 'starter', autoRenew: true, ...body } });

const dueSub = (extra = {}) => subscriptionModel.create({
  user_id: B, subscription: 'starter', billing: 'monthly',
  subscription_expire: new Date(Date.now() - 2 * 3600e3),
  auto_renew: true, arb_subscription_id: 'sub_1', arb_status: 'active', ...extra,
});
const schedule = (status, txs) => ({
  subscription: { status, arbTransactions: txs.map(([transId, payNum]) => ({ transId, payNum, submitTimeUTC: new Date(Date.now() - 3600e3).toISOString() })) },
  messages: OK,
});
const tx = (transactionStatus, { responseCode = 1, subId = 'sub_1' } = {}) => ({
  transaction: { transactionStatus, responseCode, settleAmount: 12, subscription: { id: subId, payNum: 1 }, submitTimeUTC: new Date(Date.now() - 3600e3).toISOString() },
  messages: OK,
});

describe('auto-renew at checkout', () => {
  it('creates a schedule starting on the new expiry, every 30 days, at the plan price', async () => {
    gateway();
    const res = await buy();
    expect(res.status).toBe(200);
    expect(res.json.autoRenew).toBe(true);

    const sub = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(sub.auto_renew).toBe(true);
    expect(sub.arb_subscription_id).toBe('sub_new');
    expect(sub.arb_status).toBe('active');

    const arb = arbCreateSub();
    expect(Number(arb.amount)).toBe(12);
    expect(arb.paymentSchedule.interval).toMatchObject({ length: 30, unit: 'days' });
    expect(arb.paymentSchedule.startDate).toBe(arbDate(new Date(sub.subscription_expire)));
  });

  it('yearly plans renew every 365 days at the yearly price', async () => {
    gateway();
    await buy({ plan: 'growth', billing: 'yearly' });
    const arb = arbCreateSub();
    expect(Number(arb.amount)).toBe(290);
    expect(arb.paymentSchedule.interval.length).toBe(365);
  });

  it('no schedule unless the client explicitly agreed (older app builds send nothing)', async () => {
    gateway();
    const res = await buy({ autoRenew: undefined });
    expect(res.status).toBe(200);
    expect(res.json.autoRenew).toBe(false);
    expect(calls('ARBCreateSubscriptionController')).toHaveLength(0);
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).auto_renew).toBe(false);
  });

  it('if the schedule cannot be created the plan is still granted and the user is told', async () => {
    gateway({ create: { messages: ERR('ARB is not enabled for this merchant.') } });
    const res = await buy();
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.autoRenew).toBe(false);
    expect(res.json.autoRenewError).toMatch(/could not turn on automatic renewal/);
    const sub = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(sub.subscription).toBe('starter');
    expect(sub.auto_renew).toBe(false);
  });

  it('a new purchase cancels the old schedule before creating the new one', async () => {
    await subscriptionModel.create({ user_id: B, subscription: 'starter', billing: 'monthly', subscription_expire: new Date(Date.now() + 5 * DAY), auto_renew: true, arb_subscription_id: 'sub_old', arb_status: 'active' });
    gateway();
    await buy({ plan: 'growth' });
    const cancels = calls('ARBCancelSubscriptionController');
    expect(cancels).toHaveLength(1);
    expect(cancels[0].req.ARBCancelSubscriptionRequest.subscriptionId).toBe('sub_old');
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).arb_subscription_id).toBe('sub_new');
  });

  it('if cancelling the old schedule fails it is queued and the sync retries it', async () => {
    await subscriptionModel.create({ user_id: B, subscription: 'starter', billing: 'monthly', subscription_expire: new Date(Date.now() + 5 * DAY), auto_renew: true, arb_subscription_id: 'sub_old', arb_status: 'active' });
    gateway({ cancel: { messages: ERR('Temporary failure') }, get: schedule('active', []) });
    await buy({ plan: 'growth' });
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).arb_cancel_pending).toEqual(['sub_old']);

    gateway({ cancel: { messages: OK } });
    const r = await runRenewalSync();
    expect(r.cancelled).toBe(1);
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).arb_cancel_pending).toEqual([]);
  });
});

describe('grace period', () => {
  const now = new Date();
  const base = { subscription: 'starter', auto_renew: true, arb_subscription_id: 'sub_1', arb_status: 'active' };
  it('an auto-renewing plan stays usable for 3 days after expiry, then lapses', () => {
    expect(planIsActive({ ...base, subscription_expire: new Date(now - 2 * DAY) }, now)).toBe(true);
    expect(planIsActive({ ...base, subscription_expire: new Date(now - 4 * DAY) }, now)).toBe(false);
  });
  it('no grace without a live schedule', () => {
    const expired = new Date(now - 3600e3);
    expect(planIsActive({ ...base, auto_renew: false, subscription_expire: expired }, now)).toBe(false);
    expect(planIsActive({ ...base, arb_status: 'payment_failed', subscription_expire: expired }, now)).toBe(false);
    expect(planIsActive({ ...base, arb_status: 'canceled', subscription_expire: expired }, now)).toBe(false);
  });
  it('plan limits use it', async () => {
    await dueSub();
    expect((await resolveUserPlan(B)).title).toBe('Professional');
  });
});

describe('renewal sync', () => {
  it('a settled ARB charge extends the plan by one period from the old expiry, exactly once', async () => {
    const sub = await dueSub();
    gateway({ get: schedule('active', [['r1', 1]]), details: () => tx('settledSuccessfully') });

    const r = await runRenewalSync();
    expect(r.renewed).toBe(1);
    const after = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(new Date(after.subscription_expire) - new Date(sub.subscription_expire)).toBe(30 * DAY);
    expect(after.arb_last_paynum).toBe(1);
    expect(after.last_transaction_id).toBe('r1');

    const ledger = await paymentModel.findOne({ user_id: B, idempotencyKey: 'arb_r1' }).lean();
    expect(ledger).toMatchObject({ status: 'approved', source: 'renewal', plan: 'starter', amount: 12 });

    // Run again (and with the row back in the due window): nothing is applied twice.
    await subscriptionModel.updateOne({ user_id: B }, { $set: { subscription_expire: sub.subscription_expire } });
    const again = await runRenewalSync();
    expect(again.renewed).toBe(0);
    expect(await paymentModel.countDocuments({ user_id: B })).toBe(1);
  });

  it('two syncs running at once (two server processes) apply a renewal only once', async () => {
    const sub = await dueSub();
    gateway({ get: schedule('active', [['r1', 1]]), details: () => tx('settledSuccessfully') });
    const [a, b] = await Promise.all([runRenewalSync(), runRenewalSync()]);
    expect(a.renewed + b.renewed).toBe(1);
    const after = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(new Date(after.subscription_expire) - new Date(sub.subscription_expire)).toBe(30 * DAY);
  });

  it('a charge captured but not yet settled also counts', async () => {
    await dueSub();
    gateway({ get: schedule('active', [['r1', 1]]), details: () => tx('capturedPendingSettlement') });
    expect((await runRenewalSync()).renewed).toBe(1);
  });

  it('a charge held for fraud review waits; the plan stays in grace', async () => {
    await dueSub();
    gateway({ get: schedule('active', [['r1', 1]]), details: () => tx('FDSPendingReview') });
    const r = await runRenewalSync();
    expect(r.pending).toBe(1);
    const after = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(after.arb_last_paynum).toBe(0);
    expect(planIsActive(after)).toBe(true);
  });

  it('a declined renewal ends the grace period and tells the customer once', async () => {
    await dueSub();
    gateway({ get: schedule('active', [['r1', 1]]), details: () => tx('declined', { responseCode: 2 }) });
    expect((await runRenewalSync()).failed).toBe(1);
    const after = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(after.arb_status).toBe('payment_failed');
    expect(after.arb_failed_paynum).toBe(1);
    expect((await resolveUserPlan(B)).title).toBe(( await import('@/constants')).planslist.free.title);
    expect(await notificationModel.countDocuments({ userId: B, title: /renewal payment failed/ })).toBe(1);
  });

  it('a charge belonging to a different schedule is never applied', async () => {
    await dueSub();
    gateway({ get: schedule('active', [['r1', 1]]), details: () => tx('settledSuccessfully', { subId: 'someone_else' }) });
    await runRenewalSync();
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).arb_last_paynum).toBe(0);
  });

  it('a schedule suspended at the gateway turns auto-renew off', async () => {
    await dueSub();
    gateway({ get: schedule('suspended', []) });
    expect((await runRenewalSync()).stopped).toBe(1);
    const after = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(after.auto_renew).toBe(false);
    expect(after.arb_status).toBe('suspended');
  });

  it('plans not yet due are not checked', async () => {
    await dueSub({ subscription_expire: new Date(Date.now() + 10 * DAY) });
    gateway({ get: schedule('active', []) });
    expect((await runRenewalSync()).checked).toBe(0);
    expect(calls('ARBGetSubscriptionController')).toHaveLength(0);
  });

  it('the cron route needs the secret', async () => {
    const res = await call(await route('v1/billing/renewal-sync'), 'GET', {});
    expect(res.status).toBe(403);
    gateway({ get: schedule('active', []) });
    const ok = await call(await route('v1/billing/renewal-sync'), 'GET', { query: { secret: process.env.CRON_SECRET } });
    expect(ok.status).toBe(200);
  });
});

describe('turning auto-renew off', () => {
  it('cancels the schedule; the plan stays until the paid period ends', async () => {
    const expire = new Date(Date.now() + 10 * DAY);
    await dueSub({ subscription_expire: expire });
    gateway();
    const res = await call(await route('v1/subscription/auto-renew'), 'DELETE', { user: B });
    expect(res.status).toBe(200);
    expect(calls('ARBCancelSubscriptionController')[0].req.ARBCancelSubscriptionRequest.subscriptionId).toBe('sub_1');
    const after = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(after.auto_renew).toBe(false);
    expect(new Date(after.subscription_expire).getTime()).toBe(expire.getTime());

    const me = await call(await route('v1/subscription'), 'GET', { user: B });
    expect(me.json.plan).toBe('starter');
    expect(me.json.details.auto_renew).toBe(false);
    expect(me.json.details.arb_subscription_id).toBeUndefined();
  });

  it('if the processor does not confirm, nothing changes and the user is told', async () => {
    await dueSub({ subscription_expire: new Date(Date.now() + 10 * DAY) });
    gateway({ cancel: { messages: ERR('Temporary failure') }, get: schedule('active', []) });
    const res = await call(await route('v1/subscription/auto-renew'), 'DELETE', { user: B });
    expect(res.status).toBe(502);
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).auto_renew).toBe(true);
  });

  it('signed-out callers are refused', async () => {
    const res = await call(await route('v1/subscription/auto-renew'), 'DELETE', {});
    expect(res.status).toBe(401);
  });
});
