import { APIContracts, APIControllers, Constants as SDKConstants } from 'authorizenet';
import { authorizeNetEndpoint, cardRateLimit, executeGateway, validateCard } from '@/lib/requestGuards';

/**
 * Card input for every payment route (checkout, donations, card update).
 *
 * Card numbers never reach this server. The browser (Accept.js) and the app
 * (Authorize.Net's securePaymentContainerRequest) send the card straight to
 * Authorize.Net with our PUBLIC client key and get back a one-time token
 * ("opaque data"), valid for 15 minutes and usable once. Routes receive:
 *
 *   { opaqueData: { dataDescriptor: 'COMMON.ACCEPT.INAPP.PAYMENT', dataValue },
 *     cardLast4?: '1111', cardExpiry?: 'MM/YY' }   // display hints only
 *
 * Raw card fields (cardNumber / cvv ...) are refused unless
 * ALLOW_RAW_CARD_PAYMENTS=1, a temporary switch for app builds released before
 * tokenization. Leave it off: with it on, card numbers pass through this server
 * and PCI scope goes back to SAQ D.
 *
 * Because a token works once, anything that must charge again later (plan
 * auto-renew, recurring gifts) keeps the card as an Authorize.Net customer
 * payment profile and points the ARB schedule at that profile.
 */

export const ACCEPT_DESCRIPTOR = 'COMMON.ACCEPT.INAPP.PAYMENT';
export const TOKEN_REQUIRED_MESSAGE =
    'Card details must be sent securely through our payment processor. Please refresh the page or update the app and try again.';

const DATA_VALUE_RE = /^[A-Za-z0-9+/=_-]{16,8192}$/;
const hasRawCard = (b) => b && (b.cardNumber != null || b.cvv != null);
export const rawCardsAllowed = () => process.env.ALLOW_RAW_CARD_PAYMENTS === '1';

/**
 * @returns {{ source?: {kind:'token', descriptor, value, last4, expiry} | {kind:'card', card, last4, expiry}, error?: string, code?: string }}
 */
export function readPaymentInput(body) {
    const od = body?.opaqueData;
    if (od && typeof od === 'object') {
        if (od.dataDescriptor !== ACCEPT_DESCRIPTOR) return { error: 'Unsupported payment token', code: 'bad_token' };
        if (typeof od.dataValue !== 'string' || !DATA_VALUE_RE.test(od.dataValue)) return { error: 'Invalid payment token', code: 'bad_token' };
        const last4 = /^\d{4}$/.test(String(body?.cardLast4 ?? '')) ? String(body.cardLast4) : null;
        const expiry = /^(0[1-9]|1[0-2])\/\d{2}$/.test(String(body?.cardExpiry ?? '')) ? String(body.cardExpiry) : null;
        return { source: { kind: 'token', descriptor: od.dataDescriptor, value: od.dataValue, last4, expiry } };
    }
    if (hasRawCard(body)) {
        if (!rawCardsAllowed()) return { error: TOKEN_REQUIRED_MESSAGE, code: 'card_token_required' };
        const { card, error } = validateCard(body);
        if (error) return { error };
        return {
            source: {
                kind: 'card',
                card,
                last4: card.number.slice(-4),
                expiry: `${String(card.month).padStart(2, '0')}/${String(card.year).slice(-2)}`,
            },
        };
    }
    return { error: 'Card details are required', code: 'card_required' };
}

/** The per-card limiter only applies to raw cards; a token is single-use anyway. */
export const sourceRateLimit = (source) => (source?.kind === 'card' ? cardRateLimit(source.card) : null);

/** APIContracts.PaymentType for a charge or a stored payment profile. */
export function paymentTypeFor(source) {
    const payment = new APIContracts.PaymentType();
    if (source.kind === 'token') {
        const od = new APIContracts.OpaqueDataType();
        od.setDataDescriptor(source.descriptor);
        od.setDataValue(source.value);
        payment.setOpaqueData(od);
    } else {
        const cc = new APIContracts.CreditCardType();
        cc.setCardNumber(source.card.number);
        cc.setExpirationDate(source.card.expiration);
        cc.setCardCode(source.card.cvv);
        payment.setCreditCard(cc);
    }
    return payment;
}

/** Authorize.Net's merchantCustomerId is max 20 chars; unique so profiles never collide. */
export const merchantCustomerId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.slice(0, 20);

/** CustomerProfilePaymentType that asks a charge to also store the card. */
export function createProfileOnCharge(transactionRequest, { email, idPrefix = 'c' } = {}) {
    const profile = new APIContracts.CustomerProfilePaymentType();
    profile.setCreateProfile(true);
    transactionRequest.setProfile(profile);
    const customer = new APIContracts.CustomerDataType();
    customer.setId(merchantCustomerId(idPrefix));
    if (email) customer.setEmail(String(email).slice(0, 255));
    transactionRequest.setCustomer(customer);
}

const asList = (v, key) => (Array.isArray(v) ? v : Array.isArray(v?.[key]) ? v[key] : v?.[key] ? [v[key]] : []);

/**
 * The stored profile from a raw CreateTransaction response (the SDK's list
 * wrapper drops `customerPaymentProfileIdList`, so read the raw JSON).
 */
export function profileFromChargeResponse(raw) {
    const p = raw?.profileResponse;
    const customerProfileId = p?.customerProfileId ? String(p.customerProfileId) : null;
    const paymentProfileId = asList(p?.customerPaymentProfileIdList, 'numericString')[0];
    if (!customerProfileId || !paymentProfileId) return null;
    return { customerProfileId, paymentProfileId: String(paymentProfileId) };
}

/** Last 4 digits from the charge response ("XXXX1111"). */
export function last4FromChargeResponse(raw) {
    const m = String(raw?.transactionResponse?.accountNumber || '').match(/(\d{4})$/);
    return m ? m[1] : null;
}

function merchantAuth() {
    const m = new APIContracts.MerchantAuthenticationType();
    m.setName(process.env.AUTHORIZENET_API_LOGIN_ID);
    m.setTransactionKey(process.env.AUTHORIZENET_TRANSACTION_KEY);
    return m;
}
class RawResponse { constructor(o) { Object.assign(this, o || {}); } }
const resultOk = (r) => String(r?.messages?.resultCode || '').toLowerCase() === 'ok';
const firstMessage = (r) => asList(r?.messages, 'message')[0]?.text || null;
function run(name, request) {
    const ctrl = new APIControllers[name](request.getJSON());
    ctrl.setEnvironment(authorizeNetEndpoint(SDKConstants));
    return executeGateway(ctrl, RawResponse);
}

function billToFor({ firstName, lastName }) {
    const billTo = new APIContracts.CustomerAddressType();
    billTo.setFirstName(String(firstName || 'HGSingAlong').slice(0, 50));
    billTo.setLastName(String(lastName || 'Customer').slice(0, 50));
    return billTo;
}

/**
 * Store a card without charging it (plan change that starts later, card update).
 * With `customerProfileId` the card is added to that customer; otherwise a new
 * customer profile is created. Authorize.Net checks the card (liveMode) first.
 * @returns {Promise<{customerProfileId?: string, paymentProfileId?: string, error?: string, unknown?: boolean}>}
 */
export async function storeCard(source, { customerProfileId = null, email, firstName, lastName, idPrefix = 'c' } = {}) {
    const paymentProfile = new APIContracts.CustomerPaymentProfileType();
    paymentProfile.setPayment(paymentTypeFor(source));
    paymentProfile.setBillTo(billToFor({ firstName, lastName }));
    paymentProfile.setCustomerType(APIContracts.CustomerTypeEnum.INDIVIDUAL);
    const validationMode = process.env.AUTHORIZENET_VALIDATION_MODE === 'none'
        ? APIContracts.ValidationModeEnum.NONE
        : APIContracts.ValidationModeEnum.LIVEMODE;
    try {
        if (customerProfileId) {
            const req = new APIContracts.CreateCustomerPaymentProfileRequest();
            req.setMerchantAuthentication(merchantAuth());
            req.setCustomerProfileId(customerProfileId);
            req.setPaymentProfile(paymentProfile);
            req.setValidationMode(validationMode);
            const res = await run('CreateCustomerPaymentProfileController', req);
            // E00039: this card is already on the profile; Authorize.Net returns its id.
            if ((resultOk(res) || asList(res?.messages, 'message')[0]?.code === 'E00039') && res.customerPaymentProfileId) {
                return { customerProfileId: String(customerProfileId), paymentProfileId: String(res.customerPaymentProfileId) };
            }
            return { error: firstMessage(res) || 'The card could not be saved' };
        }
        const profile = new APIContracts.CustomerProfileType();
        profile.setMerchantCustomerId(merchantCustomerId(idPrefix));
        if (email) profile.setEmail(String(email).slice(0, 255));
        profile.setPaymentProfiles([paymentProfile]);
        const req = new APIContracts.CreateCustomerProfileRequest();
        req.setMerchantAuthentication(merchantAuth());
        req.setProfile(profile);
        req.setValidationMode(validationMode);
        const res = await run('CreateCustomerProfileController', req);
        const paymentProfileId = asList(res?.customerPaymentProfileIdList, 'numericString')[0];
        if (resultOk(res) && res.customerProfileId && paymentProfileId) {
            return { customerProfileId: String(res.customerProfileId), paymentProfileId: String(paymentProfileId) };
        }
        return { error: firstMessage(res) || 'The card could not be saved' };
    } catch (e) {
        return { error: e?.error || 'The card could not be saved', unknown: true };
    }
}

/** Public values the browser and app need to tokenize a card. No secrets. */
export function publicPaymentConfig() {
    const sandbox = authorizeNetEndpoint(SDKConstants) === SDKConstants.endpoint.sandbox;
    const clientKey = process.env.AUTHORIZENET_PUBLIC_CLIENT_KEY || null;
    return {
        // 'token': cards go to Authorize.Net first (Accept.js); 'direct': no public
        // client key, so forms send card fields here (ALLOW_RAW_CARD_PAYMENTS=1);
        // 'off': neither is set up.
        mode: clientKey ? 'token' : rawCardsAllowed() ? 'direct' : 'off',
        apiLoginId: process.env.AUTHORIZENET_API_LOGIN_ID || null,
        clientKey,
        environment: sandbox ? 'sandbox' : 'production',
        acceptJsUrl: sandbox ? 'https://jstest.authorize.net/v1/Accept.js' : 'https://js.authorize.net/v1/Accept.js',
        apiUrl: sandbox ? 'https://apitest.authorize.net/xml/v1/request.api' : 'https://api.authorize.net/xml/v1/request.api',
        dataDescriptor: ACCEPT_DESCRIPTOR,
    };
}
