// Downgrades take effect when the period already paid for ends: nothing is
// charged at checkout, the customer keeps the current plan until then, and the
// new plan starts when its first renewal charge is confirmed.
// Legacy raw-card path (ALLOW_RAW_CARD_PAYMENTS=1). Tokenized cards: tests/limits/card-tokens.test.mjs.
process.env.ALLOW_RAW_CARD_PAYMENTS = '1';
import { describe, it, expect } from 'vitest';
import { call, route, B } from '../helpers.mjs';
import subscriptionModel from '@/lib/userModel';
import paymentModel from '@/lib/paymentModel';
import { resolveUserPlan } from '@/lib/planLimits';
import { runRenewalSync, arbDate } from '@/lib/planRenewal';
import { planslist } from '@/constants';

const DAY = 864e5;
const CARD = { cardNumber: '4111111111111111', expiryMonth: 12, expiryYear: new Date().getFullYear() + 2, cvv: '123' };
const OK = { resultCode: 'Ok', message: [{ code: 'I00001', text: 'Successful.' }] };
const ERR = (text) => ({ resultCode: 'Error', message: [{ code: 'E00012', text }] });

function gateway({ create, get, details } = {}) {
  let n = 0;
  globalThis.__anet.handler = (name, req) => {
    switch (name) {
      case 'CreateTransactionController': return {
        transactionResponse: { responseCode: '1', transId: 'tx_now', messages: [{ code: '1', description: 'Approved.' }] },
        messages: OK,
      };
      case 'ARBCreateSubscriptionController': return create ?? { subscriptionId: `sub_new${++n}`, messages: OK };
      case 'ARBCancelSubscriptionController': return { messages: OK };
      case 'ARBGetSubscriptionController': return typeof get === 'function' ? get(req) : get;
      case 'GetTransactionDetailsController': return typeof details === 'function' ? details(req) : details;
      default: return null;
    }
  };
}
const calls = (name) => globalThis.__anet.log.filter((l) => l.name === name);
const buy = async (body) => call(await route('v1/payment'), 'POST', { user: B, body: { ...CARD, autoRenew: true, ...body } });

/** B is on Business (monthly), 20 days left, auto-renewing on sub_old. */
const onBusiness = (extra = {}) => subscriptionModel.create({
  user_id: B, subscription: 'growth', billing: 'monthly',
  subscribe_start: new Date(Date.now() - 10 * DAY),
  subscription_expire: new Date(Date.now() + 20 * DAY),
  auto_renew: true, arb_subscription_id: 'sub_old', arb_status: 'active',
  arb_plan: 'growth', arb_billing: 'monthly', ...extra,
});

describe('scheduling a downgrade', () => {
  it('charges nothing, keeps the current plan, and schedules the cheaper one for the end of the period', async () => {
    const before = await onBusiness();
    gateway();
    const res = await buy({ plan: 'starter' });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ success: true, scheduled: true, plan: 'starter', billing: 'monthly', amount: 12 });
    expect(res.json.message).toMatch(/Nothing is charged today/);

    expect(calls('CreateTransactionController')).toHaveLength(0);
    const created = calls('ARBCreateSubscriptionController');
    expect(created).toHaveLength(1);
    const arb = created[0].req.ARBCreateSubscriptionRequest.subscription;
    expect(Number(arb.amount)).toBe(12);
    expect(arb.paymentSchedule.startDate).toBe(arbDate(before.subscription_expire));
    expect(calls('ARBCancelSubscriptionController')[0].req.ARBCancelSubscriptionRequest.subscriptionId).toBe('sub_old');

    const sub = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(sub).toMatchObject({
      subscription: 'growth', billing: 'monthly',
      pending_plan: 'starter', pending_billing: 'monthly',
      arb_subscription_id: 'sub_new1', arb_plan: 'starter', arb_status: 'active', auto_renew: true,
    });
    expect(new Date(sub.subscription_expire).getTime()).toBe(before.subscription_expire.getTime());
    expect((await resolveUserPlan(B)).title).toBe(planslist.growth.title);

    const me = await call(await route('v1/subscription'), 'GET', { user: B });
    expect(me.json.plan).toBe('growth');
    expect(me.json.details.pending_plan).toBe('starter');
    expect((await paymentModel.findOne({ user_id: B }).lean()).status).toBe('scheduled');
  });

  it('a retry with the same key gives the same answer and creates no second schedule', async () => {
    await onBusiness();
    gateway();
    const key = 'web_' + 'd'.repeat(32);
    await buy({ plan: 'starter', idempotencyKey: key });
    const again = await buy({ plan: 'starter', idempotencyKey: key });
    expect(again.json.scheduled).toBe(true);
    expect(calls('ARBCreateSubscriptionController')).toHaveLength(1);
  });

  it('needs the renewal terms to have been accepted', async () => {
    await onBusiness();
    gateway();
    const res = await buy({ plan: 'starter', autoRenew: undefined });
    expect(res.status).toBe(400);
    expect(globalThis.__anet.log).toHaveLength(0);
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).pending_plan).toBeNull();
  });

  it('if the new schedule cannot be created, nothing changes (the old one is not cancelled)', async () => {
    await onBusiness();
    gateway({ create: { messages: ERR('A duplicate subscription already exists.') } });
    const res = await buy({ plan: 'starter' });
    expect(res.status).toBe(402);
    expect(calls('ARBCancelSubscriptionController')).toHaveLength(0);
    const sub = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(sub).toMatchObject({ subscription: 'growth', arb_subscription_id: 'sub_old', auto_renew: true, pending_plan: null });
  });

  it('yearly to monthly on the same plan waits for the year to end; monthly to yearly is charged now', async () => {
    await onBusiness({ billing: 'yearly', arb_billing: 'yearly', subscription_expire: new Date(Date.now() + 200 * DAY) });
    gateway();
    expect((await buy({ plan: 'growth', billing: 'monthly' })).json.scheduled).toBe(true);
    expect(calls('CreateTransactionController')).toHaveLength(0);

    await subscriptionModel.deleteMany({});
    globalThis.__anet.reset();
    await onBusiness();
    gateway();
    const up = await buy({ plan: 'growth', billing: 'yearly' });
    expect(up.json.scheduled).toBeUndefined();
    expect(calls('CreateTransactionController')).toHaveLength(1);
  });

  it('upgrades are still charged now', async () => {
    await subscriptionModel.create({ user_id: B, subscription: 'starter', billing: 'monthly', subscription_expire: new Date(Date.now() + 20 * DAY) });
    gateway();
    const res = await buy({ plan: 'growth' });
    expect(res.json.scheduled).toBeUndefined();
    expect(calls('CreateTransactionController')).toHaveLength(1);
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).subscription).toBe('growth');
  });

  it('with no time left on the current plan, a cheaper plan is charged now', async () => {
    await onBusiness({ subscription_expire: new Date(Date.now() - 10 * DAY), auto_renew: false, arb_status: 'canceled' });
    gateway();
    const res = await buy({ plan: 'starter' });
    expect(res.json.scheduled).toBeUndefined();
    expect(calls('CreateTransactionController')).toHaveLength(1);
  });
});

describe('when the period ends', () => {
  const scheduleCharges = (status) => ({
    get: { subscription: { status: 'active', arbTransactions: [{ transId: 'r1', payNum: 1, submitTimeUTC: new Date().toISOString() }] }, messages: OK },
    details: { transaction: { transactionStatus: status, responseCode: status === 'declined' ? 2 : 1, settleAmount: 12, subscription: { id: 'sub_new1' }, submitTimeUTC: new Date().toISOString() }, messages: OK },
  });

  it('the first charge for the new plan switches it, from the old end date', async () => {
    await onBusiness();
    gateway();
    await buy({ plan: 'starter' });
    const end = new Date(Date.now() - 3600e3);
    await subscriptionModel.updateOne({ user_id: B }, { $set: { subscription_expire: end, pending_effective_at: end } });

    // Before the sync runs, the cheaper plan already applies (no free extra hours of Business).
    expect((await resolveUserPlan(B)).title).toBe(planslist.starter.title);

    gateway(scheduleCharges('settledSuccessfully'));
    const r = await runRenewalSync();
    expect(r.renewed).toBe(1);
    const sub = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(sub).toMatchObject({ subscription: 'starter', billing: 'monthly', pending_plan: null, pending_effective_at: null, arb_last_paynum: 1 });
    expect(new Date(sub.subscription_expire).getTime()).toBe(end.getTime() + 30 * DAY);
    expect(await paymentModel.findOne({ user_id: B, idempotencyKey: 'arb_r1' }).lean()).toMatchObject({ plan: 'starter', amount: 12 });
  });

  it('if that charge fails, the plan lapses and the failed-renewal screen offers the new plan', async () => {
    await onBusiness();
    gateway();
    await buy({ plan: 'starter' });
    const end = new Date(Date.now() - 3600e3);
    await subscriptionModel.updateOne({ user_id: B }, { $set: { subscription_expire: end, pending_effective_at: end } });
    gateway(scheduleCharges('declined'));
    expect((await runRenewalSync()).failed).toBe(1);

    const me = await call(await route('v1/subscription'), 'GET', { user: B });
    expect(me.json.plan).toBe('free');
    expect(me.json.renewalProblem).toEqual({ plan: 'starter', billing: 'monthly' });
  });
});

describe('changing your mind', () => {
  it('paying for the current plan again cancels the scheduled downgrade', async () => {
    await onBusiness();
    gateway();
    await buy({ plan: 'starter' });
    globalThis.__anet.log = [];
    const keep = await buy({ plan: 'growth' });
    expect(keep.json.scheduled).toBeUndefined();
    expect(calls('CreateTransactionController')).toHaveLength(1);
    expect(calls('ARBCancelSubscriptionController')[0].req.ARBCancelSubscriptionRequest.subscriptionId).toBe('sub_new1');
    const sub = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(sub).toMatchObject({ subscription: 'growth', pending_plan: null, arb_plan: 'growth', arb_subscription_id: 'sub_new2' });
  });

  it('turning off auto-renew drops the scheduled downgrade; the current plan just ends', async () => {
    await onBusiness();
    gateway();
    await buy({ plan: 'starter' });
    const res = await call(await route('v1/subscription/auto-renew'), 'DELETE', { user: B });
    expect(res.status).toBe(200);
    const sub = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(sub).toMatchObject({ subscription: 'growth', auto_renew: false, pending_plan: null });
  });

  it('the card screen shows what the next charge is for', async () => {
    await onBusiness();
    gateway();
    await buy({ plan: 'starter' });
    const res = await call(await route('v1/subscription/card'), 'GET', { user: B });
    expect(res.json).toMatchObject({ state: 'active', plan: 'starter', amount: 12 });
  });
});
