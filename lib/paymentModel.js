import mongoose from "mongoose";

/**
 * Ledger of every plan-checkout attempt. One row per (user, idempotencyKey):
 * the client sends the same key when it retries the same checkout, so a retry
 * after a timeout or a double-click can never charge the card twice.
 *
 * status:
 *   pending   — sent to Authorize.Net, no answer yet
 *   approved  — responseCode 1; plan granted (grantError set if that failed)
 *   held      — responseCode 4 (Fraud Detection Suite review); plan NOT granted
 *   declined  — declined or gateway error response; safe to retry
 *   unknown   — timed out / no response: the card MAY have been charged.
 *               Retries are blocked until support reconciles or the hold expires.
 *   scheduled — a downgrade: nothing charged now; a renewal schedule for the
 *               cheaper plan starts when the current period ends.
 */
const paymentSchema = new mongoose.Schema({
    user_id: { type: String, required: true, index: true },
    idempotencyKey: { type: String, required: true },
    plan: { type: String, required: true },
    billing: { type: String, enum: ['monthly', 'yearly'], required: true },
    amount: { type: Number, required: true },
    status: {
        type: String,
        enum: ['pending', 'approved', 'held', 'declined', 'unknown', 'scheduled'],
        default: 'pending',
        index: true,
    },
    attempts: { type: Number, default: 1 },
    invoiceNumber: { type: String, default: null },
    transactionId: { type: String, default: null },
    responseCode: { type: String, default: null },
    message: { type: String, default: null },
    receiptToken: { type: String, default: null },
    grantError: { type: String, default: null },
    subscriptionExpire: { type: Date, default: null },
    // 'checkout' = card payment on the checkout page; 'renewal' = automatic ARB charge
    // (idempotencyKey is then `arb_<transId>`, so a renewal is never applied twice).
    source: { type: String, enum: ['checkout', 'renewal'], default: 'checkout' },
    arbSubscriptionId: { type: String, default: null },
}, { timestamps: true });

paymentSchema.index({ user_id: 1, idempotencyKey: 1 }, { unique: true });

export default mongoose.models.payment || mongoose.model('payment', paymentSchema);
