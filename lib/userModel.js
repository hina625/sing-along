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
})



export default mongoose.models.subscription ||  mongoose.model('subscription',subscriptionSchema);