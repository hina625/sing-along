// Response objects use the shape the authorizenet SDK's contract classes parse
// (transactionResponse.messages / .errors are plain arrays).
// Plan checkout: price, plan and beneficiary can't be changed by the client,
// and a plan is only granted on an approved Authorize.Net transaction.
// Legacy raw-card path (ALLOW_RAW_CARD_PAYMENTS=1). Tokenized cards: tests/limits/card-tokens.test.mjs.
process.env.ALLOW_RAW_CARD_PAYMENTS = '1';
import { describe, it, expect, afterEach } from 'vitest';
import { call, route, A, B } from '../helpers.mjs';
import subscriptionModel from '@/lib/userModel';
import paymentModel from '@/lib/paymentModel';
import donationModel from '@/lib/donationModel';
import { authorizeNetEndpoint } from '@/lib/requestGuards';
import { Constants as SDKConstants } from 'authorizenet';

const CARD = { cardNumber: '4111111111111111', expiryMonth: 12, expiryYear: new Date().getFullYear() + 2, cvv: '123' };

const approved = (responseCode = '1') => ({
  transactionResponse: {
    responseCode, transId: 'tx_123',
    messages: [{ code: '1', description: 'This transaction has been approved.' }],
  },
  messages: { resultCode: 'Ok', message: [{ code: 'I00001', text: 'Successful.' }] },
});
const declined = () => ({
  transactionResponse: { responseCode: '2', transId: '0', errors: [{ errorCode: '2', errorText: 'This transaction has been declined.' }] },
  messages: { resultCode: 'Error', message: [{ code: 'E00027', text: 'The transaction was unsuccessful.' }] },
});
const amountSent = () => Number(globalThis.__anet.lastReq?.createTransactionRequest?.transactionRequest?.amount);

describe('plan checkout', () => {
  it('signed-out callers cannot pay', async () => {
    const res = await call(await route('v1/payment'), 'POST', { body: { ...CARD, plan: 'starter' } });
    expect(res.status).toBe(401);
    expect(globalThis.__anet.calls).toBe(0);
  });

  it('Enterprise and hidden legacy plans cannot be bought', async () => {
    for (const p of ['enterprise', 'ministry_pro', 'plus', 'free', 'nope']) {
      const res = await call(await route('v1/payment'), 'POST', { user: B, body: { ...CARD, plan: p } });
      expect(res.status, p).toBe(400);
    }
    expect(globalThis.__anet.calls).toBe(0);
  });

  it('the server sets the price; a client-sent amount is ignored', async () => {
    globalThis.__anet.next = approved();
    await call(await route('v1/payment'), 'POST', { user: B, body: { ...CARD, plan: 'growth', billing: 'yearly', amount: 1 } });
    expect(amountSent()).toBe(290);
    globalThis.__anet.next = approved();
    await call(await route('v1/payment'), 'POST', { user: 'user_price_check', body: { ...CARD, plan: 'starter', amount: 0.01 } });
    expect(amountSent()).toBe(12);
  });

  it('the plan goes to the signed-in caller, never to a user_id in the body', async () => {
    globalThis.__anet.next = approved();
    const res = await call(await route('v1/payment'), 'POST', { user: B, body: { ...CARD, plan: 'starter', user_id: A } });
    expect(res.status).toBe(200);
    expect(await subscriptionModel.findOne({ user_id: A }).lean()).toBeNull();
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).subscription).toBe('starter');
  });

  it('a declined card grants nothing', async () => {
    globalThis.__anet.next = declined();
    const res = await call(await route('v1/payment'), 'POST', { user: B, body: { ...CARD, plan: 'growth' } });
    expect(res.status).toBe(402);
    expect(await subscriptionModel.findOne({ user_id: B }).lean()).toBeNull();
  });

  it('a transaction held for review (responseCode 4) does not grant the plan', async () => {
    globalThis.__anet.next = approved('4');
    const res = await call(await route('v1/payment'), 'POST', { user: B, body: { ...CARD, plan: 'growth' } });
    expect(res.status).toBe(202);
    expect(res.json.held).toBe(true);
    expect(await subscriptionModel.findOne({ user_id: B }).lean()).toBeNull();
    expect((await paymentModel.findOne({ user_id: B }).lean()).status).toBe('held');
  });

  it('renewing early keeps the days already paid for', async () => {
    const expire = new Date(Date.now() + 20 * 864e5);
    await subscriptionModel.create({ user_id: B, subscription: 'starter', subscription_expire: expire });
    globalThis.__anet.next = approved();
    await call(await route('v1/payment'), 'POST', { user: B, body: { ...CARD, plan: 'starter' } });
    const sub = await subscriptionModel.findOne({ user_id: B }).lean();
    const days = (new Date(sub.subscription_expire) - Date.now()) / 864e5;
    expect(days).toBeGreaterThan(49);
  });
});

describe('plan checkout retry protection', () => {
  const KEY = 'web_' + 'a'.repeat(32);
  const pay = async (body) => call(await route('v1/payment'), 'POST', { user: B, body: { ...CARD, plan: 'starter', ...body } });

  it('the same key sent twice charges once and returns the same receipt', async () => {
    globalThis.__anet.next = approved();
    const first = await pay({ idempotencyKey: KEY });
    expect(first.status).toBe(200);
    const second = await pay({ idempotencyKey: KEY });
    expect(second.status).toBe(200);
    expect(second.json.receipt).toBe(first.json.receipt);
    expect(globalThis.__anet.calls).toBe(1);
    expect(await paymentModel.countDocuments({ user_id: B })).toBe(1);
  });

  it('a lost gateway response blocks retries until someone checks the charge', async () => {
    globalThis.__anet.next = null; // no response = timeout / dropped connection
    const first = await pay({ idempotencyKey: KEY });
    expect(first.status).toBe(502);
    expect(first.json.unknown).toBe(true);
    expect(await subscriptionModel.findOne({ user_id: B }).lean()).toBeNull();

    globalThis.__anet.next = approved();
    const sameKey = await pay({ idempotencyKey: KEY });
    const newKey = await pay({ idempotencyKey: 'web_' + 'b'.repeat(32) });
    expect(sameKey.status).toBe(409);
    expect(newKey.status).toBe(409);
    expect(globalThis.__anet.calls).toBe(1);
  });

  it('after a decline, retrying with the same key may charge again', async () => {
    globalThis.__anet.next = declined();
    expect((await pay({ idempotencyKey: KEY })).status).toBe(402);
    globalThis.__anet.next = approved();
    const retry = await pay({ idempotencyKey: KEY });
    expect(retry.status).toBe(200);
    expect(globalThis.__anet.calls).toBe(2);
    const row = await paymentModel.findOne({ user_id: B }).lean();
    expect(row.status).toBe('approved');
    expect(row.attempts).toBe(2);
  });

  it('a second purchase of the same plan within minutes is not charged, even with a new key', async () => {
    globalThis.__anet.next = approved();
    const first = await pay({ idempotencyKey: KEY });
    expect(first.status).toBe(200);
    const again = await pay({ idempotencyKey: 'web_' + 'c'.repeat(32) });
    // Answered with the first purchase, so a double-click still lands on the success page.
    expect(again.status).toBe(200);
    expect(again.json.duplicate).toBe(true);
    expect(again.json.receipt).toBe(first.json.receipt);
    expect(globalThis.__anet.calls).toBe(1);
  });

  it('a client without a key (older app build) still gets the duplicate guard', async () => {
    globalThis.__anet.next = approved();
    expect((await pay({})).status).toBe(200);
    const again = await pay({});
    expect(again.json.duplicate).toBe(true);
    expect(globalThis.__anet.calls).toBe(1);
  });

  it('every charge carries a unique invoice number', async () => {
    globalThis.__anet.next = approved();
    await pay({ idempotencyKey: KEY });
    const inv = globalThis.__anet.lastReq?.createTransactionRequest?.transactionRequest?.order?.invoiceNumber;
    expect(inv).toMatch(/^P[0-9a-f]{14}-1$/);
    expect(inv.length).toBeLessThanOrEqual(20);
  });
});

describe('Authorize.Net environment', () => {
  const saved = { env: process.env.AUTHORIZENET_ENV, node: process.env.NODE_ENV };
  afterEach(() => {
    if (saved.env === undefined) delete process.env.AUTHORIZENET_ENV; else process.env.AUTHORIZENET_ENV = saved.env;
    process.env.NODE_ENV = saved.node;
  });

  it('uses sandbox outside production unless told otherwise', () => {
    delete process.env.AUTHORIZENET_ENV;
    process.env.NODE_ENV = 'test';
    expect(authorizeNetEndpoint(SDKConstants)).toBe(SDKConstants.endpoint.sandbox);
    process.env.NODE_ENV = 'production';
    expect(authorizeNetEndpoint(SDKConstants)).toBe(SDKConstants.endpoint.production);
  });

  it('AUTHORIZENET_ENV overrides the default', () => {
    process.env.NODE_ENV = 'production';
    process.env.AUTHORIZENET_ENV = 'sandbox';
    expect(authorizeNetEndpoint(SDKConstants)).toBe(SDKConstants.endpoint.sandbox);
    process.env.NODE_ENV = 'development';
    process.env.AUTHORIZENET_ENV = 'Production';
    expect(authorizeNetEndpoint(SDKConstants)).toBe(SDKConstants.endpoint.production);
  });
});

describe('donations held for review', () => {
  it('are recorded as pending, not as a received gift', async () => {
    globalThis.__anet.next = approved('4');
    const res = await call(await route('v1/donate'), 'POST', {
      user: B, body: { ...CARD, amount: 25, firstName: 'D', lastName: 'D', email: 'd@example.test' },
    });
    expect(res.status).toBe(202);
    expect(res.json.success).toBe(false);
    const rows = await donationModel.find({}).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('pending');
  });
});

describe('donations input validation', () => {
  it('rejects zero, negative, non-numeric, too large and over-precise amounts', async () => {
    for (const amount of [0, -5, 'abc', 10001, 1.234]) {
      const res = await call(await route('v1/donate'), 'POST', {
        user: B, body: { ...CARD, amount, firstName: 'D', lastName: 'D', email: 'd@example.test' },
      });
      expect(res.status, `amount ${amount}`).toBe(400);
    }
    expect(globalThis.__anet.calls).toBe(0);
  });
});
