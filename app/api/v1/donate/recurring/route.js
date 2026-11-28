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
    isObjectId,
    paymentRateLimit,
    cardRateLimit,
    serverError,
    validateAmount,
    validateCard,
} from '@/lib/requestGuards';

function formatDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${month}/${day}/${year}`;
}

/**
 * Recurring donations via Authorize.Net ARB (Automated Recurring Billing).
 *
 * POST   { cardNumber, expiryMonth, expiryYear, cvv, amount, email,
 *          firstName, lastName, frequency: 'weekly'|'monthly'|'yearly',
 *          room_id?, workspace_id? }
 *        → creates an ARB subscription that bills indefinitely until cancelled.
 *          Donor = signed-in caller (cookie or Bearer), if any.
 *
 * DELETE { subscriptionId }
 *        → cancels an active subscription. Caller must be signed in and be the
 *          donor recorded on the row, or an admin / donations:manage member of
 *          the donation's workspace. Any body `donorUserId` is ignored.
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

function nextChargeAfter(frequency, fromDate = new Date()) {
    const d = new Date(fromDate);
    if (frequency === 'weekly') d.setDate(d.getDate() + 7);
    else if (frequency === 'yearly') d.setFullYear(d.getFullYear() + 1);
    else d.setMonth(d.getMonth() + 1);
    return d;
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
        const { card, error: cardError } = validateCard(body || {});
        if (cardError) return badRequest(cardError);
        const cardLimited = cardRateLimit(card);
        if (cardLimited) return cardLimited;
        const { email, firstName, lastName } = cleanDonor(body || {});

        const donorUserId = getCallerId(req);
        const target = await resolveDonationTarget(body);

        // ---- Build ARB request ----
        const interval = intervalForFrequency(frequency);
        const intervalObj = new APIContracts.PaymentScheduleType.Interval();
        intervalObj.setLength(interval.length);
        intervalObj.setUnit(interval.unit);

        const today = new Date();
        const startDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

        const schedule = new APIContracts.PaymentScheduleType();
        schedule.setInterval(intervalObj);
        schedule.setStartDate(startDate);
        schedule.setTotalOccurrences(9999); // ongoing
        schedule.setTrialOccurrences(0);

        const creditCard = new APIContracts.CreditCardType();
        creditCard.setCardNumber(card.number);
        creditCard.setExpirationDate(card.expiration);
        creditCard.setCardCode(card.cvv);

        const payment = new APIContracts.PaymentType();
        payment.setCreditCard(creditCard);

        const billTo = new APIContracts.NameAndAddressType();
        billTo.setFirstName(firstName);
        billTo.setLastName(lastName);

        const customerData = new APIContracts.CustomerType();
        if (email) customerData.setEmail(email);

        const subscription = new APIContracts.ARBSubscriptionType();
        subscription.setName(`Singalong ${frequency} gift`);
        subscription.setPaymentSchedule(schedule);
        subscription.setAmount(amount);
        subscription.setPayment(payment);
        subscription.setBillTo(billTo);
        if (email) subscription.setCustomer(customerData);

        const createReq = new APIContracts.ARBCreateSubscriptionRequest();
        createReq.setMerchantAuthentication(getMerchantAuth());
        createReq.setSubscription(subscription);

        const ctrl = new APIControllers.ARBCreateSubscriptionController(createReq.getJSON());
        ctrl.setEnvironment(SDKConstants.endpoint.production);

        let subscriptionId;
        try {
            const response = await executeGateway(ctrl, APIContracts.ARBCreateSubscriptionResponse);
            if (response?.getMessages?.()?.getResultCode?.() === APIContracts.MessageTypeEnum.OK && response.getSubscriptionId?.()) {
                subscriptionId = response.getSubscriptionId();
            } else {
                const msg = response?.getMessages?.()?.getMessage?.()?.[0];
                return NextResponse.json({ success: false, message: msg ? msg.getText() : 'Subscription could not be created' }, { status: 402 });
            }
        } catch (gwErr) {
            console.error('recurring gateway error:', gwErr);
            return NextResponse.json({ success: false, message: gwErr?.error || 'Subscription failed' }, { status: 502 });
        }

        // ---- Persist ----
        const receiptToken = crypto.randomBytes(16).toString('hex');
        let created = null;
        try {
            await connectDB();
            created = await donationModel.create({
                transactionId: null,
                subscriptionId,
                isRecurring: true,
                frequency,
                nextChargeDate: nextChargeAfter(frequency, today),
                donorUserId: donorUserId || null,
                hostUserId: target.hostUserId,
                workspaceId: target.workspaceId,
                firstName,
                lastName,
                email,
                amount,
                method: 'card',
                // Authorize.Net charges the first occurrence on/near the start date — but
                // not synchronously here. Mark as 'pending' until a Silent Post / IPN
                // confirms the first charge.
                status: 'pending',
                receiptToken,
            });
        } catch (dbErr) {
            console.error('CRITICAL: ARB subscription created but not persisted', { subscriptionId, err: dbErr?.message });
        }

        // Thank-you notification for signed-in donors.
        if (donorUserId) {
            await notify({
                userId: donorUserId,
                type: 'donation.received',
                title: '🎉 Partnership Support Received Successfully!',
                body: `Thank you for partnering with Hallelujah Gospel Globally. ${frequency[0].toUpperCase() + frequency.slice(1)} Partnership Amount: $${amount.toLocaleString()}.`,
                link: '/dashboard',
                icon: '🎉',
            });
        }

        // Send confirmation email to donor.
        if (email) {
            try {
                const fullName = `${firstName} ${lastName}`.trim();
                const message = `🎉 Partnership Support Received Successfully!

Hello ${fullName},

Thank you for partnering with Hallelujah Gospel Globally. Your support and generosity help us continue building meaningful connections and creating a platform that brings people together worldwide.

Partnership Amount: $${amount} (${frequency})
Date: ${formatDate(today)}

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
            subscriptionId,
            receipt: created ? receiptToken : null,
            donation: created ? {
                _id: created._id,
                subscriptionId,
                frequency,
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
        if (!allowed && row.hostUserId && row.hostUserId === userId) allowed = true;
        if (!allowed && row.workspaceId) {
            allowed = await hasPermission({
                workspaceId: String(row.workspaceId), userId, resource: 'donations', action: 'manage',
            });
        }
        if (!allowed) {
            return NextResponse.json({ success: false, message: 'Forbidden' }, { status: 403 });
        }
        if (row.status === 'cancelled') {
            return NextResponse.json({ success: true, alreadyCancelled: true }, { status: 200 });
        }

        // ---- Cancel via ARB ----
        const cancelReq = new APIContracts.ARBCancelSubscriptionRequest();
        cancelReq.setMerchantAuthentication(getMerchantAuth());
        cancelReq.setSubscriptionId(row.subscriptionId);

        const ctrl = new APIControllers.ARBCancelSubscriptionController(cancelReq.getJSON());
        ctrl.setEnvironment(SDKConstants.endpoint.production);

        try {
            const response = await executeGateway(ctrl, APIContracts.ARBCancelSubscriptionResponse);
            if (response?.getMessages?.()?.getResultCode?.() !== APIContracts.MessageTypeEnum.OK) {
                const msg = response?.getMessages?.()?.getMessage?.()?.[0];
                return NextResponse.json({ success: false, message: msg ? msg.getText() : 'Cancel failed' }, { status: 502 });
            }
        } catch (gwErr) {
            console.error('recurring cancel gateway error:', gwErr);
            return NextResponse.json({ success: false, message: gwErr?.error || 'Cancel failed' }, { status: 502 });
        }

        await donationModel.updateOne(
            { subscriptionId: row.subscriptionId },
            { status: 'cancelled', cancelledAt: new Date(), nextChargeDate: null }
        );

        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error('DELETE /api/v1/donate/recurring error:', error);
        return serverError('Cancel failed. Please try again.');
    }
}
