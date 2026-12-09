// Card update for automatic renewal: swap the card on a live schedule without
// charging, and recover from a failed renewal through checkout (one charge, old
// schedule cancelled so it can never retry the missed payment).
// Legacy raw-card path (ALLOW_RAW_CARD_PAYMENTS=1). Tokenized cards: tests/limits/card-tokens.test.mjs.
process.env.ALLOW_RAW_CARD_PAYMENTS = '1';
import { describe, it, expect } from 'vitest';
import { call, route, B } from '../helpers.mjs';
import subscriptionModel from '@/lib/userModel';

const DAY = 864e5;
const NEW_CARD = { cardNumber: '5424000000000015', expiryMonth: 8, expiryYear: new Date().getFullYear() + 3, cvv: '999' };
const OK = { resultCode: 'Ok', message: [{ code: 'I00001', text: 'Successful.' }] };
const ERR = (text) => ({ resultCode: 'Error', message: [{ code: 'E00013', text }] });

function gateway({ update, cancel, create } = {}) {
  globalThis.__anet.handler = (name) => {
    switch (name) {
      case 'ARBUpdateSubscriptionController': return update === undefined ? { messages: OK } : update;
      case 'ARBCancelSubscriptionController': return cancel ?? { messages: OK };
      case 'ARBCreateSubscriptionController': return create ?? { subscriptionId: 'sub_new', messages: OK };
      case 'ARBGetSubscriptionController': return { subscription: { status: 'canceled' }, messages: OK };
      case 'CreateTransactionController': return {
        transactionResponse: { responseCode: '1', transId: 'tx_recover', messages: [{ code: '1', description: 'Approved.' }] },
        messages: OK,
      };
      default: return null;
    }
  };
}
const calls = (name) => globalThis.__anet.log.filter((l) => l.name === name);
const cardRoute = () => route('v1/subscription/card');

const activeSub = (extra = {}) => subscriptionModel.create({
  user_id: B, subscription: 'starter', billing: 'monthly',
  subscription_expire: new Date(Date.now() + 12 * DAY),
  auto_renew: true, arb_subscription_id: 'sub_1', arb_status: 'active',
  renew_card_last4: '1111', renew_card_expiry: '12/27', ...extra,
});
const failedSub = () => subscriptionModel.create({
  user_id: B, subscription: 'starter', billing: 'monthly',
  subscription_expire: new Date(Date.now() - 4 * DAY),
  auto_renew: true, arb_subscription_id: 'sub_1', arb_status: 'payment_failed',
  arb_failed_paynum: 1, renewal_failed_at: new Date(Date.now() - 4 * DAY),
});

describe('card screen state', () => {
  it('shows the card on a live schedule', async () => {
    await activeSub();
    const res = await call(await cardRoute(), 'GET', { user: B });
    expect(res.json).toMatchObject({ state: 'active', plan: 'starter', amount: 12, last4: '1111', expiry: '12/27' });
  });

  it('after a failed renewal, points to paying again (even though the plan lapsed)', async () => {
    await failedSub();
    const res = await call(await cardRoute(), 'GET', { user: B });
    expect(res.json).toMatchObject({ state: 'needs_payment', plan: 'starter', billing: 'monthly', amount: 12 });

    const me = await call(await route('v1/subscription'), 'GET', { user: B });
    expect(me.json.plan).toBe('free');
    expect(me.json.renewalProblem).toEqual({ plan: 'starter', billing: 'monthly' });
  });

  it('nothing to update without auto-renew', async () => {
    await activeSub({ auto_renew: false, arb_status: 'canceled' });
    expect((await call(await cardRoute(), 'GET', { user: B })).json.state).toBe('none');
  });

  it('signed-out callers are refused', async () => {
    expect((await call(await cardRoute(), 'GET', {})).status).toBe(401);
    expect((await call(await cardRoute(), 'PUT', { body: NEW_CARD })).status).toBe(401);
  });
});

describe('updating the card', () => {
  it('swaps the card on the schedule and charges nothing', async () => {
    await activeSub();
    gateway();
    const res = await call(await cardRoute(), 'PUT', { user: B, body: NEW_CARD });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ state: 'active', last4: '0015' });

    const upd = calls('ARBUpdateSubscriptionController');
    expect(upd).toHaveLength(1);
    const req = upd[0].req.ARBUpdateSubscriptionRequest;
    expect(req.subscriptionId).toBe('sub_1');
    expect(req.subscription.payment.creditCard.cardNumber).toBe('5424000000000015');
    expect(calls('CreateTransactionController')).toHaveLength(0);

    const sub = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(sub.renew_card_last4).toBe('0015');
    expect(sub.arb_subscription_id).toBe('sub_1');
    expect(new Date(sub.subscription_expire).getTime()).toBeGreaterThan(Date.now() + 11 * DAY);
  });

  it('a card the processor refuses leaves the old one in place', async () => {
    await activeSub();
    gateway({ update: { messages: ERR('The credit card has expired.') } });
    const res = await call(await cardRoute(), 'PUT', { user: B, body: NEW_CARD });
    expect(res.status).toBe(402);
    expect(res.json.message).toBe('The credit card has expired.');
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).renew_card_last4).toBe('1111');
  });

  it('no answer from the processor asks the user to try again', async () => {
    await activeSub();
    gateway({ update: null });
    const res = await call(await cardRoute(), 'PUT', { user: B, body: NEW_CARD });
    expect(res.status).toBe(502);
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).renew_card_last4).toBe('1111');
  });

  it('after a failed renewal the card is not swapped in place (no gateway calls)', async () => {
    await failedSub();
    gateway();
    const res = await call(await cardRoute(), 'PUT', { user: B, body: NEW_CARD });
    expect(res.status).toBe(409);
    expect(res.json.state).toBe('needs_payment');
    expect(globalThis.__anet.log).toHaveLength(0);
  });

  it('rejects an invalid card before calling the processor', async () => {
    await activeSub();
    gateway();
    const res = await call(await cardRoute(), 'PUT', { user: B, body: { ...NEW_CARD, cardNumber: '123' } });
    expect(res.status).toBe(400);
    expect(globalThis.__anet.log).toHaveLength(0);
  });
});

describe('recovering from a failed renewal at checkout', () => {
  it('charges once, cancels the old schedule, and starts a new one on the new card', async () => {
    await failedSub();
    gateway();
    const res = await call(await route('v1/payment'), 'POST', { user: B, body: { ...NEW_CARD, plan: 'starter', autoRenew: true } });
    expect(res.status).toBe(200);
    expect(calls('CreateTransactionController')).toHaveLength(1);
    expect(calls('ARBCancelSubscriptionController')[0].req.ARBCancelSubscriptionRequest.subscriptionId).toBe('sub_1');
    expect(calls('ARBCreateSubscriptionController')).toHaveLength(1);

    const sub = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(sub).toMatchObject({ arb_subscription_id: 'sub_new', arb_status: 'active', auto_renew: true, renew_card_last4: '0015' });
    // The plan lapsed, so the new period starts now (a full 30 days).
    expect(new Date(sub.subscription_expire) - Date.now()).toBeGreaterThan(29.9 * DAY);

    const state = await call(await cardRoute(), 'GET', { user: B });
    expect(state.json.state).toBe('active');
    const me = await call(await route('v1/subscription'), 'GET', { user: B });
    expect(me.json.renewalProblem).toBeUndefined();
  });
});
