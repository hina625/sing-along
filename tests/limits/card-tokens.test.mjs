// Card numbers never reach the server: checkout, donations and card update take
// an Accept.js / Accept mobile token (opaqueData) and refuse raw card fields.
// Renewals and recurring gifts bill a payment profile stored at Authorize.Net.
// Recurring gifts are reconciled from ARB, and donors can cancel from an email link.
import { describe, it, expect, beforeEach } from 'vitest';
import nodemailer from 'nodemailer';
import { call, route, B } from '../helpers.mjs';
import subscriptionModel from '@/lib/userModel';
import donationModel from '@/lib/donationModel';

const DAY = 864e5;
const OK = { resultCode: 'Ok', message: [{ code: 'I00001', text: 'Successful.' }] };
const TOKEN = { opaqueData: { dataDescriptor: 'COMMON.ACCEPT.INAPP.PAYMENT', dataValue: 'eyJjb2RlIjoiNTBfMl8wNjAwMDUzOTk1NjgxQjBCMTFGQ0Y2RjEzRkJFRUU4NDQ0In0=' }, cardLast4: '1111', cardExpiry: '12/30' };
const RAW = { cardNumber: '4111111111111111', expiryMonth: 12, expiryYear: new Date().getFullYear() + 2, cvv: '123' };
const DONOR = { firstName: 'Dana', lastName: 'Giver', email: 'dana@example.test' };

const log = (name) => globalThis.__anet.log.filter((l) => l.name === name).map((l) => l.req);
const sent = () => nodemailer.createTransport().sendMail.mock.calls.map((c) => c[0]);

function gateway(over = {}) {
  globalThis.__anet.handler = (name, req) => {
    if (over[name]) return over[name](req);
    switch (name) {
      case 'CreateTransactionController': return {
        transactionResponse: { responseCode: '1', transId: `tx_${globalThis.__anet.calls}`, accountNumber: 'XXXX1111', messages: [{ code: '1', description: 'Approved.' }] },
        profileResponse: { messages: OK, customerProfileId: 'cp_1', customerPaymentProfileIdList: ['pp_1'] },
        messages: OK,
      };
      case 'ARBCreateSubscriptionController': return { subscriptionId: 'sub_new', messages: OK };
      case 'ARBUpdateSubscriptionController': return { messages: OK };
      case 'ARBCancelSubscriptionController': return { messages: OK };
      case 'CreateCustomerProfileController': return { messages: OK, customerProfileId: 'cp_9', customerPaymentProfileIdList: ['pp_9'] };
      case 'CreateCustomerPaymentProfileController': return { messages: OK, customerProfileId: 'cp_old', customerPaymentProfileId: 'pp_new' };
      case 'ARBGetSubscriptionController': return { messages: OK, subscription: { status: 'active', profile: { customerProfileId: 'cp_arb', paymentProfile: { customerPaymentProfileId: 'pp_arb' } } } };
      default: return null;
    }
  };
}

beforeEach(() => {
  delete process.env.ALLOW_RAW_CARD_PAYMENTS;
  delete process.env.AUTHORIZENET_PUBLIC_CLIENT_KEY;
  nodemailer.createTransport().sendMail.mockClear();
  gateway();
});

describe('raw card numbers are refused', () => {
  const cases = [
    ['plan checkout', 'v1/payment', 'POST', { plan: 'starter' }],
    ['one-time gift', 'v1/donate', 'POST', { amount: 25, ...DONOR }],
    ['recurring gift', 'v1/donate/recurring', 'POST', { amount: 25, frequency: 'monthly', ...DONOR }],
    ['card update', 'v1/subscription/card', 'PUT', {}],
  ];
  for (const [label, path, method, extra] of cases) {
    it(`${label}: 400 card_token_required and nothing sent to the gateway`, async () => {
      const res = await call(await route(path), method, { user: B, body: { ...RAW, ...extra } });
      expect(res.status).toBe(400);
      expect(res.json.code).toBe('card_token_required');
      expect(globalThis.__anet.calls).toBe(0);
    });
  }

  it('a malformed or foreign token is refused', async () => {
    const bad = [{ dataDescriptor: 'OTHER', dataValue: TOKEN.opaqueData.dataValue }, { dataDescriptor: TOKEN.opaqueData.dataDescriptor, dataValue: 'x<script>' }];
    for (const opaqueData of bad) {
      const res = await call(await route('v1/donate'), 'POST', { user: B, body: { opaqueData, amount: 5, ...DONOR } });
      expect(res.status).toBe(400);
    }
    expect(globalThis.__anet.calls).toBe(0);
  });

  it('the legacy switch still accepts raw cards (old app builds)', async () => {
    process.env.ALLOW_RAW_CARD_PAYMENTS = '1';
    const res = await call(await route('v1/donate'), 'POST', { user: B, body: { ...RAW, amount: 5, ...DONOR } });
    expect(res.status).toBe(200);
    expect(log('CreateTransactionController')[0].createTransactionRequest.transactionRequest.payment.creditCard.cardNumber).toBe('4111111111111111');
  });
});

describe('plan checkout with a token', () => {
  it('charges the token, stores the card with the charge, and renews from the stored profile', async () => {
    const res = await call(await route('v1/payment'), 'POST', { user: B, body: { ...TOKEN, plan: 'starter', autoRenew: true } });
    expect(res.status).toBe(200);
    expect(res.json.autoRenew).toBe(true);

    const tx = log('CreateTransactionController')[0].createTransactionRequest.transactionRequest;
    expect(tx.payment.opaqueData).toEqual({ dataDescriptor: 'COMMON.ACCEPT.INAPP.PAYMENT', dataValue: TOKEN.opaqueData.dataValue });
    expect(tx.payment.creditCard).toBeFalsy();
    expect(tx.profile.createProfile).toBe(true);
    expect(JSON.stringify(globalThis.__anet.log)).not.toMatch(/4111111111111111/);

    const arb = log('ARBCreateSubscriptionController')[0].ARBCreateSubscriptionRequest.subscription;
    expect(arb.profile).toMatchObject({ customerProfileId: 'cp_1', customerPaymentProfileId: 'pp_1' });
    expect(arb.payment).toBeFalsy();

    const sub = await subscriptionModel.findOne({ user_id: B }).lean();
    expect(sub).toMatchObject({ arb_subscription_id: 'sub_new', anet_customer_profile_id: 'cp_1', anet_payment_profile_id: 'pp_1', renew_card_last4: '1111', renew_card_expiry: '12/30' });
  });

  it('without auto-renew, no card is stored', async () => {
    const res = await call(await route('v1/payment'), 'POST', { user: B, body: { ...TOKEN, plan: 'starter' } });
    expect(res.status).toBe(200);
    expect(log('CreateTransactionController')[0].createTransactionRequest.transactionRequest.profile).toBeFalsy();
    expect(log('ARBCreateSubscriptionController')).toHaveLength(0);
  });

  it('if the card could not be stored, the plan is still granted and the user is told auto-renew is off', async () => {
    gateway({
      CreateTransactionController: () => ({
        transactionResponse: { responseCode: '1', transId: 'tx_np', messages: [{ code: '1', description: 'Approved.' }] },
        profileResponse: { messages: { resultCode: 'Error', message: [{ code: 'E00039', text: 'duplicate' }] } },
        messages: OK,
      }),
    });
    const res = await call(await route('v1/payment'), 'POST', { user: B, body: { ...TOKEN, plan: 'starter', autoRenew: true } });
    expect(res.status).toBe(200);
    expect(res.json.autoRenew).toBe(false);
    expect(res.json.autoRenewError).toBeTruthy();
    expect(log('ARBCreateSubscriptionController')).toHaveLength(0);
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).subscription).toBe('starter');
  });

  it('a downgrade stores the token as a profile (nothing charged) and schedules on it', async () => {
    await subscriptionModel.create({ user_id: B, subscription: 'growth', billing: 'monthly', subscription_expire: new Date(Date.now() + 10 * DAY) });
    const res = await call(await route('v1/payment'), 'POST', { user: B, body: { ...TOKEN, plan: 'starter', autoRenew: true } });
    expect(res.status).toBe(200);
    expect(res.json.scheduled).toBe(true);
    expect(log('CreateTransactionController')).toHaveLength(0);
    const profile = log('CreateCustomerProfileController')[0].createCustomerProfileRequest;
    expect(profile.profile.paymentProfiles[0].payment.opaqueData.dataValue).toBe(TOKEN.opaqueData.dataValue);
    const arb = log('ARBCreateSubscriptionController')[0].ARBCreateSubscriptionRequest.subscription;
    expect(arb.profile).toMatchObject({ customerProfileId: 'cp_9', customerPaymentProfileId: 'pp_9' });
  });

  it('a downgrade with a card the processor refuses changes nothing', async () => {
    await subscriptionModel.create({ user_id: B, subscription: 'growth', billing: 'monthly', subscription_expire: new Date(Date.now() + 10 * DAY) });
    gateway({ CreateCustomerProfileController: () => ({ messages: { resultCode: 'Error', message: [{ code: 'E00027', text: 'The card was declined.' }] } }) });
    const res = await call(await route('v1/payment'), 'POST', { user: B, body: { ...TOKEN, plan: 'starter', autoRenew: true } });
    expect(res.status).toBe(402);
    expect(log('ARBCreateSubscriptionController')).toHaveLength(0);
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).pending_plan).toBeFalsy();
  });
});

describe('card update with a token', () => {
  const live = (extra = {}) => subscriptionModel.create({
    user_id: B, subscription: 'starter', billing: 'monthly', subscription_expire: new Date(Date.now() + 12 * DAY),
    auto_renew: true, arb_subscription_id: 'sub_1', arb_status: 'active', renew_card_last4: '0000', ...extra,
  });

  it('adds the card to the stored customer and points the schedule at it', async () => {
    await live({ anet_customer_profile_id: 'cp_old' });
    const res = await call(await route('v1/subscription/card'), 'PUT', { user: B, body: TOKEN });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ last4: '1111', expiry: '12/30' });
    const add = log('CreateCustomerPaymentProfileController')[0].createCustomerPaymentProfileRequest;
    expect(add.customerProfileId).toBe('cp_old');
    expect(add.paymentProfile.payment.opaqueData.dataValue).toBe(TOKEN.opaqueData.dataValue);
    const upd = log('ARBUpdateSubscriptionController')[0].ARBUpdateSubscriptionRequest;
    expect(upd.subscriptionId).toBe('sub_1');
    expect(upd.subscription.profile).toMatchObject({ customerProfileId: 'cp_old', customerPaymentProfileId: 'pp_new' });
    expect(log('CreateTransactionController')).toHaveLength(0);
    expect(await subscriptionModel.findOne({ user_id: B }).lean()).toMatchObject({ anet_payment_profile_id: 'pp_new', renew_card_last4: '1111' });
  });

  it('for a schedule made before tokenization, finds its customer from Authorize.Net', async () => {
    await live();
    const res = await call(await route('v1/subscription/card'), 'PUT', { user: B, body: TOKEN });
    expect(res.status).toBe(200);
    expect(log('CreateCustomerPaymentProfileController')[0].createCustomerPaymentProfileRequest.customerProfileId).toBe('cp_arb');
  });

  it('a refused card leaves the schedule alone', async () => {
    await live({ anet_customer_profile_id: 'cp_old' });
    gateway({ CreateCustomerPaymentProfileController: () => ({ messages: { resultCode: 'Error', message: [{ code: 'E00027', text: 'The card was declined.' }] } }) });
    const res = await call(await route('v1/subscription/card'), 'PUT', { user: B, body: TOKEN });
    expect(res.status).toBe(402);
    expect(log('ARBUpdateSubscriptionController')).toHaveLength(0);
    expect((await subscriptionModel.findOne({ user_id: B }).lean()).renew_card_last4).toBe('0000');
  });
});

describe('payment config for the browser and app', () => {
  it('is unavailable until the public client key is set', async () => {
    expect((await call(await route('v1/payment/config'), 'GET')).status).toBe(503);
  });
  it('returns only public values', async () => {
    process.env.AUTHORIZENET_PUBLIC_CLIENT_KEY = 'pub_client_key';
    const res = await call(await route('v1/payment/config'), 'GET');
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ apiLoginId: 'test', clientKey: 'pub_client_key', environment: 'sandbox', dataDescriptor: 'COMMON.ACCEPT.INAPP.PAYMENT' });
    expect(res.json.acceptJsUrl).toBe('https://jstest.authorize.net/v1/Accept.js');
    expect(JSON.stringify(res.json)).not.toMatch(/transaction/i);
    expect(res.json.mode).toBe('token');
  });
  it('falls back to direct card fields when raw cards are allowed and there is no client key', async () => {
    process.env.ALLOW_RAW_CARD_PAYMENTS = '1';
    const res = await call(await route('v1/payment/config'), 'GET');
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ mode: 'direct', clientKey: null });
    expect(JSON.stringify(res.json)).not.toMatch(/transaction/i);
  });
  it('direct mode: the website form body (2-digit year) charges the card', async () => {
    process.env.ALLOW_RAW_CARD_PAYMENTS = '1';
    gateway();
    const yy = String((new Date().getFullYear() + 2) % 100);
    const body = { cardNumber: '4111111111111111', expiryMonth: '12', expiryYear: yy, cvv: '123', cardLast4: '1111', cardExpiry: `12/${yy}`, amount: 10, ...DONOR };
    const res = await call(await route('v1/donate'), 'POST', { body });
    expect(res.status).toBe(200);
    const cc = log('CreateTransactionController').at(-1)?.createTransactionRequest?.transactionRequest?.payment?.creditCard;
    expect(cc?.cardNumber).toBe('4111111111111111');
  });
});

async function startGift(user = null) {
  const res = await call(await route('v1/donate/recurring'), 'POST', { user, body: { ...TOKEN, amount: 25, frequency: 'monthly', ...DONOR } });
  const mail = sent().find((m) => m.to === DONOR.email);
  const token = mail?.text?.match(/donate\/manage\?token=([a-f0-9]{48})/)?.[1];
  return { res, token };
}

describe('recurring gifts', () => {
  it('charge the first gift now and bill later gifts to the stored card, starting next period', async () => {
    const { res, token } = await startGift();
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({ success: true, subscriptionId: 'sub_new' });

    const tx = log('CreateTransactionController')[0].createTransactionRequest.transactionRequest;
    expect(tx.payment.opaqueData).toBeTruthy();
    expect(tx.profile.createProfile).toBe(true);
    const arb = log('ARBCreateSubscriptionController')[0].ARBCreateSubscriptionRequest.subscription;
    expect(arb.profile).toMatchObject({ customerProfileId: 'cp_1', customerPaymentProfileId: 'pp_1' });
    const start = new Date(arb.paymentSchedule.startDate);
    expect(start.getTime() - Date.now()).toBeGreaterThan(26 * DAY);

    const row = await donationModel.findOne({ subscriptionId: 'sub_new' }).lean();
    expect(row).toMatchObject({ status: 'succeeded', isRecurring: true, frequency: 'monthly', arbStatus: 'active' });
    expect(row.transactionId).toBeTruthy();
    expect(token).toBeTruthy();
    expect(row.manageTokenHash).toBeTruthy();
    expect(row.manageTokenHash).not.toBe(token);
  });

  it('a declined first gift creates nothing', async () => {
    gateway({ CreateTransactionController: () => ({ transactionResponse: { responseCode: '2', errors: [{ errorCode: '2', errorText: 'This transaction has been declined.' }] }, messages: OK }) });
    const { res } = await startGift();
    expect(res.status).toBe(402);
    expect(log('ARBCreateSubscriptionController')).toHaveLength(0);
    expect(await donationModel.countDocuments()).toBe(0);
  });

  it('if the schedule cannot be created, the gift is kept as one-time and the donor is told', async () => {
    gateway({ ARBCreateSubscriptionController: () => ({ messages: { resultCode: 'Error', message: [{ code: 'E00012', text: 'duplicate' }] } }) });
    const { res, token } = await startGift();
    expect(res.status).toBe(201);
    expect(res.json.recurringError).toBeTruthy();
    expect(token).toBeFalsy();
    const row = await donationModel.findOne({}).lean();
    expect(row).toMatchObject({ isRecurring: false, status: 'succeeded', subscriptionId: null });
  });

  it('a signed-out donor can view and cancel the gift with the email link', async () => {
    const { token } = await startGift();
    const manage = await route('v1/donate/recurring/manage');

    const view = await call(manage, 'POST', { body: { token } });
    expect(view.status).toBe(200);
    expect(view.json.gift).toMatchObject({ amount: 25, frequency: 'monthly', status: 'active' });
    expect(JSON.stringify(view.json)).not.toMatch(/dana|sub_new|cp_1/i);

    const del = await call(manage, 'DELETE', { body: { token } });
    expect(del.status).toBe(200);
    expect(del.json.gift.status).toBe('cancelled');
    expect(log('ARBCancelSubscriptionController')[0].ARBCancelSubscriptionRequest.subscriptionId).toBe('sub_new');
    const row = await donationModel.findOne({ subscriptionId: 'sub_new' }).lean();
    expect(row.cancelledAt).toBeTruthy();
    expect(row.status).toBe('succeeded'); // the first gift was paid and still counts

    const again = await call(manage, 'DELETE', { body: { token } });
    expect(again.json.alreadyCancelled).toBe(true);
    expect(log('ARBCancelSubscriptionController')).toHaveLength(1);
  });

  it('a wrong or missing token gets 404 and cancels nothing', async () => {
    await startGift();
    const manage = await route('v1/donate/recurring/manage');
    for (const token of ['0'.repeat(48), 'abc', undefined]) {
      expect((await call(manage, 'DELETE', { body: { token } })).status).toBe(404);
    }
    expect(log('ARBCancelSubscriptionController')).toHaveLength(0);
  });
});

describe('recurring gift reconciliation', () => {
  const schedule = (status, txs) => ({ messages: OK, subscription: { status, arbTransactions: txs } });
  const details = (state = 'settledSuccessfully', code = '1', amount = '25') => ({ messages: OK, transaction: { transactionStatus: state, responseCode: code, settleAmount: amount, submitTimeUTC: new Date().toISOString(), subscription: { id: 'sub_new' } } });
  const sync = async () => (await import('@/lib/giftSync')).runGiftSync(new Date(Date.now() + 32 * DAY));

  it('records each later charge once, as its own gift', async () => {
    await startGift();
    gateway({
      ARBGetSubscriptionController: () => schedule('active', [{ transId: 'arb_t1', payNum: 1, submitTimeUTC: new Date().toISOString() }]),
      GetTransactionDetailsController: () => details(),
    });
    const r1 = await sync();
    expect(r1).toMatchObject({ checked: 1, recorded: 1 });
    const child = await donationModel.findOne({ transactionId: 'arb_t1' }).lean();
    expect(child).toMatchObject({ recurringOf: 'sub_new', status: 'succeeded', amount: 25, subscriptionId: null, email: DONOR.email });

    await donationModel.updateMany({}, { $set: { lastSyncedAt: null } });
    await sync();
    expect(await donationModel.countDocuments({ recurringOf: 'sub_new' })).toBe(1);

    // Totals count both gifts; the active-gifts list shows the schedule once.
    await donationModel.updateMany({}, { $set: { hostUserId: B } });
    const list = await call(await route('v1/donations'), 'GET', { user: B });
    expect(list.status).toBe(200);
    expect(list.json.recurring).toHaveLength(1);
  });

  it('completes an older gift whose first charge was left to ARB', async () => {
    await donationModel.create({ subscriptionId: 'sub_new', isRecurring: true, frequency: 'monthly', amount: 10, status: 'pending', nextChargeDate: new Date() });
    gateway({
      ARBGetSubscriptionController: () => schedule('active', [{ transId: 'arb_first', payNum: 1 }]),
      GetTransactionDetailsController: () => details('settledSuccessfully', '1', '10'),
    });
    await sync();
    const rows = await donationModel.find({}).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'succeeded', transactionId: 'arb_first', arbLastPayNum: 1 });
  });

  it('a declined charge is recorded and the donor is told once', async () => {
    await startGift();
    nodemailer.createTransport().sendMail.mockClear();
    gateway({
      ARBGetSubscriptionController: () => schedule('active', [{ transId: 'arb_bad', payNum: 1 }]),
      GetTransactionDetailsController: () => details('declined', '2'),
    });
    expect((await sync()).failed).toBe(1);
    await donationModel.updateMany({}, { $set: { lastSyncedAt: null } });
    await sync();
    expect(sent().filter((m) => /did not go through/.test(m.subject))).toHaveLength(1);
    expect(await donationModel.countDocuments({ recurringOf: 'sub_new' })).toBe(0);
  });

  it('a schedule cancelled at the gateway stops showing as active', async () => {
    await startGift();
    gateway({ ARBGetSubscriptionController: () => schedule('canceled', []) });
    expect((await sync()).stopped).toBe(1);
    const row = await donationModel.findOne({ subscriptionId: 'sub_new' }).lean();
    expect(row.cancelledAt).toBeTruthy();
    expect(row.arbStatus).toBe('canceled');
  });

  it('runs from the cron route next to plan renewals', async () => {
    const res = await call(await route('v1/billing/renewal-sync'), 'GET', { headers: { 'x-cron-secret': 'test_cron_secret' } });
    expect(res.status).toBe(200);
    expect(res.json.gifts).toMatchObject({ checked: 0, errors: 0 });
  });
});
