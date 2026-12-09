import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { APIContracts, APIControllers, Constants as SDKConstants } from 'authorizenet';
import connectDB from '@/lib/connnectDB';
import donationModel from '@/lib/donationModel';
import { notify } from '@/lib/notify';
import sendEmail from '@/lib/sendEmail';
import { getCallerId } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { resolveDonationTarget, cleanDonor } from '@/lib/donationContext';
import {
    badRequest,
    executeGateway,
    interpretTransaction,
    isObjectId,
    paymentRateLimit,
    serverError,
    validateAmount,
    authorizeNetEndpoint,
} from '@/lib/requestGuards';
import {
    readPaymentInput,
    sourceRateLimit,
    paymentTypeFor,
    createProfileOnCharge,
    profileFromChargeResponse,
} from '@/lib/cardPayment';
import { profileRef } from '@/lib/planRenewal';
import { cancelGift, manageLink, newManageToken, nextChargeAfter } from '@/lib/giftSync';

function formatDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${month}/${day}/${year}`;
}

/**
 * Recurring donations via Authorize.Net ARB (Automated Recurring Billing).
 *
 * POST   { opaqueData: { dataDescriptor, dataValue }, amount, email, firstName,
 *          lastName, frequency: 'weekly'|'monthly'|'yearly', room_id?, workspace_id? }
 *        → charges the first gift now (storing the card as an Authorize.Net
 *          payment profile), then creates an ARB schedule on that profile for
 *          every later gift, starting one period from today.
 *          Donor = signed-in caller (cookie or Bearer), if any.
 *          Later charges are recorded by lib/giftSync.js (hourly).
 *          The donor is emailed a private link to cancel without an account.
 *
 * DELETE { subscriptionId }
 *        → cancels an active schedule. Caller must be signed in and be the
 *          donor recorded on the row, the recipient host of a personal gift, or
 *          a donations:manage member of the gift's workspace. Signed-out donors
 *          use /api/v1/donate/recurring/manage with their email link token.
 */

function getMerchantAuth() {
    const auth = new APIContracts.MerchantAuthenticationType();
    auth.setName(process.env.AUTHORIZENET_API_LOGIN_ID);
    auth.setTransactionKey(process.env.AUTHORIZENET_TRANSACTION_KEY);
    return auth;
}

function intervalForFrequency(frequency) {
    // ARB schedule.interval: { length, unit }
    // unit: 'days' (1-365) | 'months' (1-12). Yearly = 12 months.
    if (frequency === 'weekly')  return { length: 7, unit: APIContracts.ARBSubscriptionUnitEnum.DAYS };
    if (frequency === 'yearly')  return { length: 12, unit: APIContracts.ARBSubscriptionUnitEnum.MONTHS };
    return { length: 1, unit: APIContracts.ARBSubscriptionUnitEnum.MONTHS };
}

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Charge the first gift; with a token, also store the card for the schedule. */
async function chargeFirstGift({ source, amount, email, frequency }) {
    const transactionRequest = new APIContracts.TransactionRequestType();
    transactionRequest.setTransactionType(APIContracts.TransactionTypeEnum.AUTHCAPTURETRANSACTION);
    transactionRequest.setPayment(paymentTypeFor(source));
    transactionRequest.setAmount(amount);
    const order = new APIContracts.OrderType();
    order.setDescription(`${frequency[0].toUpperCase() + frequency.slice(1)} partnership gift`);
    transactionRequest.setOrder(order);
    createProfileOnCharge(transactionRequest, { email, idPrefix: 'g' });

    const createRequest = new APIContracts.CreateTransactionRequest();
    createRequest.setMerchantAuthentication(getMerchantAuth());
    createRequest.setTransactionRequest(transactionRequest);
    const ctrl = new APIControllers.CreateTransactionController(createRequest.getJSON());
    ctrl.setEnvironment(authorizeNetEndpoint(SDKConstants));
    const response = await executeGateway(ctrl, APIContracts.CreateTransactionResponse);
    const result = interpretTransaction(response, APIContracts);
    return { result, profile: profileFromChargeResponse(ctrl.getResponse?.()) };
}

/** ARB schedule for every later gift, billed to the stored profile (or, legacy, the card). */
async function createGiftSchedule({ frequency, amount, startAt, profile, source, firstName, lastName, email }) {
    const interval = intervalForFrequency(frequency);
    const intervalObj = new APIContracts.PaymentScheduleType.Interval();
    intervalObj.setLength(interval.length);
    intervalObj.setUnit(interval.unit);
    const schedule = new APIContracts.PaymentScheduleType();
    schedule.setInterval(intervalObj);
    schedule.setStartDate(ymd(startAt));
    schedule.setTotalOccurrences(9999); // ongoing
    schedule.setTrialOccurrences(0);

    const subscription = new APIContracts.ARBSubscriptionType();
    subscription.setName(`Singalong ${frequency} gift`);
    subscription.setPaymentSchedule(schedule);
    subscription.setAmount(amount);
    if (profile) {
        subscription.setProfile(profileRef(profile));
    } else {
        subscription.setPayment(paymentTypeFor(source));
        const billTo = new APIContracts.NameAndAddressType();
        billTo.setFirstName(firstName);
        billTo.setLastName(lastName);
        subscription.setBillTo(billTo);
        if (email) {
            const customerData = new APIContracts.CustomerType();
            customerData.setEmail(email);
            subscription.setCustomer(customerData);
        }
    }

    const createReq = new APIContracts.ARBCreateSubscriptionRequest();
    createReq.setMerchantAuthentication(getMerchantAuth());
    createReq.setSubscription(subscription);
    const ctrl = new APIControllers.ARBCreateSubscriptionController(createReq.getJSON());
    ctrl.setEnvironment(authorizeNetEndpoint(SDKConstants));
    try {
        const response = await executeGateway(ctrl, APIContracts.ARBCreateSubscriptionResponse);
        if (response?.getMessages?.()?.getResultCode?.() === APIContracts.MessageTypeEnum.OK && response.getSubscriptionId?.()) {
            return { subscriptionId: String(response.getSubscriptionId()) };
        }
        const msg = response?.getMessages?.()?.getMessage?.()?.[0];
        return { error: msg ? msg.getText() : 'Subscription could not be created' };
    } catch (gwErr) {
        return { error: gwErr?.error || 'Subscription could not be created' };
    }
}

export async function POST(req) {
    try {
        const limited = paymentRateLimit(req, { userId: getCallerId(req) });
        if (limited) return limited;

        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
        }
        const frequency = body?.frequency || 'monthly';
        if (!['weekly', 'monthly', 'yearly'].includes(frequency)) {
            return badRequest('Invalid frequency');
        }
        const { value: amount, error: amountError } = validateAmount(body?.amount);
        if (amountError) return badRequest(amountError);
        const { source, error: cardError, code: cardCode } = readPaymentInput(body);
        if (cardError) return NextResponse.json({ success: false, message: cardError, ...(cardCode ? { code: cardCode } : {}) }, { status: 400 });
        const cardLimited = sourceRateLimit(source);
        if (cardLimited) return cardLimited;
        const { email, firstName, lastName } = cleanDonor(body || {});

        const donorUserId = getCallerId(req);
        const target = await resolveDonationTarget(body);
        const today = new Date();

        // ---- 1. First gift, charged now ----
        let charged;
        try {
            charged = await chargeFirstGift({ source, amount, email, frequency });
        } catch (gwErr) {
            console.error('recurring first-gift gateway error:', gwErr);
            return NextResponse.json({
                success: false,
                message: (gwErr?.error || 'We could not reach the payment processor.') + ' Please check your statement before trying again.',
            }, { status: 502 });
        }
        const { result } = charged;
        if (result.held) {
            await connectDB();
            await donationModel.create({
                transactionId: result.transactionId || null, donorUserId: donorUserId || null,
                hostUserId: target.hostUserId, workspaceId: target.workspaceId,
                firstName, lastName, email, amount, method: 'card', status: 'pending',
            }).catch((e) => console.error('held gift not recorded', e?.message));
            return NextResponse.json({
                success: false, held: true,
                message: 'Your gift is being reviewed by our payment processor, so the recurring schedule was not started. Please don\'t give again; we\'ll email you once it clears.',
            }, { status: 202 });
        }
        if (!result.success) {
            return NextResponse.json({ success: false, message: result.error || 'The card was declined' }, { status: 402 });
        }

        // ---- 2. Schedule for every later gift ----
        const nextDate = nextChargeAfter(frequency, today);
        let scheduleError = null;
        let subscriptionId = null;
        if (charged.profile || source.kind === 'card') {
            const created = await createGiftSchedule({
                frequency, amount, startAt: nextDate, profile: charged.profile, source, firstName, lastName, email,
            });
            subscriptionId = created.subscriptionId || null;
            scheduleError = created.error || null;
        } else {
            scheduleError = 'The card could not be saved for future gifts';
        }
        if (!subscriptionId) {
            console.error('recurring gift: first gift charged but no schedule', { transactionId: result.transactionId, err: scheduleError });
        }

        // ---- 3. Persist ----
        const receiptToken = crypto.randomBytes(16).toString('hex');
        const manage = subscriptionId ? newManageToken() : null;
        let created = null;
        try {
            await connectDB();
            created = await donationModel.create({
                transactionId: result.transactionId,
                subscriptionId,
                isRecurring: !!subscriptionId,
                frequency: subscriptionId ? frequency : null,
                nextChargeDate: subscriptionId ? nextDate : null,
                arbStatus: subscriptionId ? 'active' : null,
                customerProfileId: charged.profile?.customerProfileId || null,
                paymentProfileId: charged.profile?.paymentProfileId || null,
                manageTokenHash: manage?.hash || null,
                donorUserId: donorUserId || null,
                hostUserId: target.hostUserId,
                workspaceId: target.workspaceId,
                firstName,
                lastName,
                email,
                amount,
                method: 'card',
                status: 'succeeded',
                receiptToken,
            });
        } catch (dbErr) {
            console.error('CRITICAL: recurring gift charged but not persisted', { subscriptionId, transactionId: result.transactionId, err: dbErr?.message });
        }

        const label = frequency[0].toUpperCase() + frequency.slice(1);
        if (donorUserId) {
            await notify({
                userId: donorUserId,
                type: 'donation.received',
                title: '🎉 Partnership Support Received Successfully!',
                body: `Thank you for partnering with Hallelujah Gospel Globally. ${subscriptionId ? label + ' ' : ''}Partnership Amount: $${amount.toLocaleString()}.`,
                link: '/dashboard',
                icon: '🎉',
            });
        }

        if (email) {
            try {
                const fullName = `${firstName} ${lastName}`.trim();
                const scheduleNote = subscriptionId
                    ? `Your next gift of $${amount} will be charged on ${formatDate(nextDate)}, then ${frequency} until you cancel.

To cancel future gifts at any time, open this private link (keep it to yourself):
${manageLink(manage.token)}`
                    : 'We could not set up your recurring schedule, so this was a one-time gift. You can set up a recurring gift again on our Donate page.';
                const message = `🎉 Partnership Support Received Successfully!

Hello ${fullName},

Thank you for partnering with Hallelujah Gospel Globally. Your support and generosity help us continue building meaningful connections and creating a platform that brings people together worldwide.

Partnership Amount: $${amount}${subscriptionId ? ` (${frequency})` : ''}
Date: ${formatDate(today)}

${scheduleNote}

We truly appreciate your trust and support. Thank you for being part of our journey.

Warm regards,
The Hallelujah Gospel Globally Team`;

                await sendEmail(email, '🎉 Partnership Support Received Successfully!', message);
            } catch (mailErr) {
                console.error('recurring donation email failed (non-fatal):', mailErr?.message);
            }
        }

        return NextResponse.json({
            success: true,
            transactionId: result.transactionId,
            subscriptionId,
            receipt: created ? receiptToken : null,
            ...(subscriptionId ? {} : { recurringError: 'Your gift went through, but we could not set up the recurring schedule. It was a one-time gift.' }),
            donation: created ? {
                _id: created._id,
                subscriptionId,
                frequency: subscriptionId ? frequency : null,
                amount,
                status: created.status,
                nextChargeDate: created.nextChargeDate,
            } : null,
        }, { status: 201 });
    } catch (error) {
        console.error('POST /api/v1/donate/recurring error:', error);
        return serverError('Recurring partnership could not be set up. Please try again.');
    }
}

export async function DELETE(req) {
    try {
        const userId = getCallerId(req);
        if (!userId) {
            return NextResponse.json({ success: false, message: 'Sign in required' }, { status: 401 });
        }

        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
        }
        // `id` (donation row _id) accepted as a fallback for older app builds.
        const subscriptionId = body?.subscriptionId != null && body.subscriptionId !== '' ? String(body.subscriptionId) : null;
        const rowId = isObjectId(body?.id) ? body.id : null;
        if (!subscriptionId && !rowId) {
            return badRequest('subscriptionId is required');
        }

        await connectDB();
        const row = subscriptionId
            ? await donationModel.findOne({ subscriptionId }).lean()
            : await donationModel.findOne({ _id: rowId, isRecurring: true }).lean();
        if (!row || !row.subscriptionId) {
            return NextResponse.json({ success: false, message: 'Subscription not found' }, { status: 404 });
        }

        // Authorization:
        //   - the donor themselves (signed-in gifts), or
        //   - the recipient host recorded on the gift (personal-room gifts —
        //     also how anonymous/guest gifts get cancelled), or
        //   - a workspace admin / donations:manage member of the gift's workspace.
        let allowed = !!row.donorUserId && row.donorUserId === userId;
        // Personal-room gifts only: workspace gifts are managed through the
        // workspace's donations:manage permission (checked below).
        if (!allowed && !row.workspaceId && row.hostUserId && row.hostUserId === userId) allowed = true;
        if (!allowed && row.workspaceId) {
            allowed = await hasPermission({
                workspaceId: String(row.workspaceId), userId, resource: 'donations', action: 'manage',
            });
        }
        if (!allowed) {
            return NextResponse.json({ success: false, message: 'Forbidden' }, { status: 403 });
        }

        const r = await cancelGift(row);
        if (!r.ok) {
            return NextResponse.json({ success: false, message: r.error || 'Cancel failed' }, { status: 502 });
        }
        if (r.already) return NextResponse.json({ success: true, alreadyCancelled: true }, { status: 200 });

        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error('DELETE /api/v1/donate/recurring error:', error);
        return serverError('Cancel failed. Please try again.');
    }
}
