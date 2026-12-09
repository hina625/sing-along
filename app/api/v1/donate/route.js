import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { APIContracts, APIControllers, Constants as SDKConstants } from 'authorizenet';
import donationModel from '@/lib/donationModel';
import connectDB from '@/lib/connnectDB';
import { notify } from '@/lib/notify';
import sendEmail from '@/lib/sendEmail';
import { getCallerId } from '@/lib/auth';
import { resolveDonationTarget, cleanDonor } from '@/lib/donationContext';
import {
    badRequest,
    executeGateway,
    interpretTransaction,
    paymentRateLimit,
    serverError,
    validateAmount,
    authorizeNetEndpoint,
} from '@/lib/requestGuards';
import { readPaymentInput, sourceRateLimit, paymentTypeFor } from '@/lib/cardPayment';

function formatDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${month}/${day}/${year}`;
}

/**
 * POST /api/v1/donate — one-time card gift.
 * Body: { opaqueData: { dataDescriptor, dataValue }, amount, email, firstName, lastName,
 *         room_id?, workspace_id? }
 * Donor attribution comes from the Clerk session (cookie or Bearer), never the body.
 */
export const POST = async (req) => {
    try {
        const limited = paymentRateLimit(req, { userId: getCallerId(req) });
        if (limited) return limited;

        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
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

        const createRequest = new APIContracts.CreateTransactionRequest();
        createRequest.setMerchantAuthentication(merchantAuthenticationType);
        createRequest.setTransactionRequest(transactionRequestType);

        const ctrl = new APIControllers.CreateTransactionController(createRequest.getJSON());
        ctrl.setEnvironment(authorizeNetEndpoint(SDKConstants));

        let result;
        try {
            const gatewayResponse = await executeGateway(ctrl, APIContracts.CreateTransactionResponse);
            result = interpretTransaction(gatewayResponse, APIContracts);
        } catch (gwErr) {
            console.error('donate gateway error:', gwErr);
            return NextResponse.json({ success: false, message: gwErr?.error || 'Donation failed' }, { status: 502 });
        }
        if (result.held) {
            // Approved by the bank but held by the merchant's fraud filters: the charge may
            // still be voided, so record it as pending (excluded from totals) and send no thank-you yet.
            try {
                await connectDB();
                await donationModel.create({
                    transactionId: result.transactionId,
                    donorUserId: donorUserId || null,
                    hostUserId: target.hostUserId,
                    workspaceId: target.workspaceId,
                    firstName,
                    lastName,
                    email,
                    amount,
                    method: 'card',
                    status: 'pending',
                });
            } catch (logErr) {
                console.error('Held donation logging failed:', logErr?.message, 'transactionId:', result.transactionId);
            }
            return NextResponse.json({
                success: false,
                held: true,
                transactionId: result.transactionId,
                message: result.error,
            }, { status: 202 });
        }
        if (!result.success) {
            return NextResponse.json({ success: false, message: result.error || 'Card declined' }, { status: 402 });
        }

        const receiptToken = crypto.randomBytes(16).toString('hex');

        // Log the donation so it shows up in dashboard analytics.
        try {
            await connectDB();
            await donationModel.create({
                transactionId: result.transactionId,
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
            if (donorUserId) {
                await notify({
                    userId: donorUserId,
                    type: 'donation.received',
                    title: '🎉 Partnership Support Received Successfully!',
                    body: `Thank you for partnering with Hallelujah Gospel Globally. Partnership Amount: $${amount.toLocaleString()}.`,
                    link: '/dashboard',
                    icon: '🎉',
                });
            }
        } catch (logErr) {
            console.error('Donation logging failed (non-fatal):', logErr?.message, 'transactionId:', result.transactionId);
        }

        if (email) {
            try {
                const fullName = `${firstName} ${lastName}`.trim();
                const message = `🎉 Partnership Support Received Successfully!

Hello ${fullName},

Thank you for partnering with Hallelujah Gospel Globally. Your support and generosity help us continue building meaningful connections and creating a platform that brings people together worldwide.

Partnership Amount: $${amount}
Date: ${formatDate(new Date())}

We truly appreciate your trust and support. Thank you for being part of our journey.

Warm regards,
The Hallelujah Gospel Globally Team`;

                await sendEmail(email, '🎉 Partnership Support Received Successfully!', message);
            } catch (mailErr) {
                console.error('donation email failed (non-fatal):', mailErr?.message);
            }
        }

        return NextResponse.json({
            success: true,
            transactionId: result.transactionId,
            receipt: receiptToken,
        }, { status: 200 });
    } catch (error) {
        console.error('POST /api/v1/donate error:', error);
        return serverError('Donation could not be processed. Please try again.');
    }
};
