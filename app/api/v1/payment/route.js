import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { APIContracts, APIControllers, Constants as SDKConstants } from 'authorizenet';
import connectDB from '@/lib/connnectDB';
import subscriptionModel from '@/lib/userModel';
import sendEmail from '@/lib/sendEmail';
import { clerkClient } from '@clerk/nextjs/server';
import { generateInvoice } from '@/lib/generateInvoice';
import { planslist } from '@/constants';
import { requireUser } from '@/lib/auth';
import {
    badRequest,
    executeGateway,
    interpretTransaction,
    paymentRateLimit,
    cardRateLimit,
    serverError,
    validateCard,
} from '@/lib/requestGuards';

function formatDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}`;
}

/** Plans that can be bought self-serve through this endpoint. */
function purchasablePlan(key) {
    const plan = planslist[key];
    if (!plan || plan.hidden || !plan.price || plan.price <= 0) return null;
    if (key === 'enterprise') return null; // sold via Contact Sales
    return plan;
}

/**
 * POST /api/v1/payment
 * Body: { cardNumber, expiryMonth, expiryYear, cvv, plan, billing?: 'monthly'|'yearly' }
 *
 * The price is ALWAYS taken from the server-side plan list; any client-sent
 * `amount` / `user_id` is ignored. The plan is granted to the signed-in caller.
 */
export const POST = async (req) => {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;

        const limited = paymentRateLimit(req, { userId });
        if (limited) return limited;

        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
        }
        const { cardNumber, expiryMonth, expiryYear, cvv, plan: planKey } = body || {};
        const billing = body?.billing === 'yearly' ? 'yearly' : 'monthly';

        const plan = purchasablePlan(planKey);
        if (!plan) return badRequest('Unknown or non-purchasable plan');
        if (billing === 'yearly' && !plan.yearlyPrice) return badRequest('Yearly billing is not available for this plan');

        const amount = billing === 'yearly' ? plan.yearlyPrice : plan.price;
        const durationDays = billing === 'yearly' ? 365 : 30;

        const { card, error: cardError } = validateCard({ cardNumber, expiryMonth, expiryYear, cvv });
        if (cardError) return badRequest(cardError);
        const cardLimited = cardRateLimit(card);
        if (cardLimited) return cardLimited;

        const merchantAuthenticationType = new APIContracts.MerchantAuthenticationType();
        merchantAuthenticationType.setName(process.env.AUTHORIZENET_API_LOGIN_ID);
        merchantAuthenticationType.setTransactionKey(process.env.AUTHORIZENET_TRANSACTION_KEY);

        const creditCard = new APIContracts.CreditCardType();
        creditCard.setCardNumber(card.number);
        creditCard.setExpirationDate(card.expiration);
        creditCard.setCardCode(card.cvv);

        const paymentType = new APIContracts.PaymentType();
        paymentType.setCreditCard(creditCard);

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
        ctrl.setEnvironment(SDKConstants.endpoint.production);

        let result;
        try {
            const gatewayResponse = await executeGateway(ctrl, APIContracts.CreateTransactionResponse);
            result = interpretTransaction(gatewayResponse, APIContracts);
        } catch (gwErr) {
            console.error('payment gateway error:', gwErr);
            return NextResponse.json({ success: false, message: gwErr?.error || 'Payment failed' }, { status: 502 });
        }

        if (!result.success) {
            return NextResponse.json({ success: false, message: result.error || 'Payment declined' }, { status: 402 });
        }

        // ---- Grant the plan to the authenticated caller ----
        const receiptToken = crypto.randomBytes(16).toString('hex');
        const now = new Date();
        const subscription_expire = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
        try {
            await connectDB();
            await subscriptionModel.findOneAndUpdate(
                { user_id: userId },
                {
                    $set: {
                        subscription: planKey,
                        subscribe_start: now,
                        subscription_expire,
                        billing,
                        last_amount: amount,
                        last_transaction_id: result.transactionId,
                        last_receipt_token: receiptToken,
                        last_paid_at: now,
                    },
                },
                { upsert: true, new: true },
            );
        } catch (dbErr) {
            // The card was charged — surface it so support can reconcile.
            console.error('CRITICAL: payment captured but plan grant failed', { userId, planKey, transactionId: result.transactionId, err: dbErr?.message });
            return NextResponse.json({
                success: false,
                charged: true,
                transactionId: result.transactionId,
                message: 'Your payment went through but we could not activate your plan. Please contact support with your transaction ID.',
            }, { status: 500 });
        }

        try {
            const userdetail = await clerkClient.users.getUser(userId);
            const email = userdetail?.primaryEmailAddress?.emailAddress;
            if (email) {
                const invoice = generateInvoice(
                    formatDate(now),
                    amount,
                    formatDate(subscription_expire),
                    `${userdetail?.firstName || ''} ${userdetail?.lastName || ''}`,
                    email,
                );
                await sendEmail(email, 'Subscription Successful! 🎉', '', invoice);
            }
        } catch (mailErr) {
            console.error('payment receipt email failed (non-fatal):', mailErr?.message);
        }

        return NextResponse.json({
            success: true,
            transactionId: result.transactionId,
            receipt: receiptToken,
            plan: planKey,
            billing,
            amount,
        }, { status: 200 });
    } catch (error) {
        console.error('POST /api/v1/payment error:', error);
        return serverError('Payment could not be processed. Please try again.');
    }
};
