import mongoose from "mongoose";



const subscriptionSchema = new mongoose.Schema({
    user_id: {type: String, unique: true},
    subscription: {
        type: String,
        // 'plus' kept as a legacy alias for backwards compat with existing rows;
        // new signups land on 'free' / 'starter' / 'growth' / 'ministry_pro' / 'enterprise'.
        enum: ["free", "starter", "plus", "growth", "ministry_pro", "enterprise"],
        default: "free"
    },
    subscription_expire: {
        type: Date,
        default: null
    },
    subscribe_start: {
        type: Date,
        default: null
    },
    // 'monthly' | 'yearly' — billing period of the last self-serve purchase.
    billing: { type: String, enum: [null, 'monthly', 'yearly'], default: null },
    // Last plan purchase (server-verified receipt for /success).
    last_amount: { type: Number, default: null },
    last_transaction_id: { type: String, default: null },
    last_receipt_token: { type: String, default: null, index: true },
    last_paid_at: { type: Date, default: null },
    // ---- Automatic renewal (Authorize.Net ARB; see lib/planRenewal.js) ----
    // auto_renew: the customer agreed to renew and an ARB schedule exists.
    auto_renew: { type: Boolean, default: false },
    arb_subscription_id: { type: String, default: null, index: true },
    // Last ARB status we saw: active | suspended | canceled | terminated | expired.
    arb_status: { type: String, default: null },
    // Highest ARB payment number already applied (each one extends the plan once).
    arb_last_paynum: { type: Number, default: 0 },
    // Highest ARB payment number we already told the customer had failed.
    arb_failed_paynum: { type: Number, default: 0 },
    renewal_failed_at: { type: Date, default: null },
    // Last 4 digits + MM/YY of the card the schedule charges (display only).
    // Authorize.Net customer + payment profile that the renewal schedule bills
    // (tokenized checkout stores the card there; we never hold card numbers).
    anet_customer_profile_id: { type: String, default: null },
    anet_payment_profile_id: { type: String, default: null },
    renew_card_last4: { type: String, default: null },
    renew_card_expiry: { type: String, default: null },
    // Plan + billing the current ARB schedule pays for. Differs from `subscription`
    // while a downgrade is scheduled; null on schedules created before this field.
    arb_plan: { type: String, default: null },
    arb_billing: { type: String, enum: [null, 'monthly', 'yearly'], default: null },
    // Scheduled downgrade: the customer keeps `subscription` until pending_effective_at
    // (the end of the period already paid for), then moves to pending_plan when the
    // new schedule's first charge is confirmed. Nothing is charged until then.
    pending_plan: { type: String, default: null },
    pending_billing: { type: String, enum: [null, 'monthly', 'yearly'], default: null },
    pending_effective_at: { type: Date, default: null },
    // Replaced schedules whose cancel call failed; the renewal sync retries them.
    arb_cancel_pending: { type: [String], default: [] },
})



export default mongoose.models.subscription ||  mongoose.model('subscription',subscriptionSchema);