// Pure helpers about a subscription row; no DB or SDK imports so any route can use them.

export const RENEWAL_GRACE_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Is this subscription row currently a paid plan?
 * Single source of truth for "expired?" (plan resolution and GET /subscription).
 * While an auto-renew schedule is active the plan stays usable for
 * RENEWAL_GRACE_DAYS after the expiry, covering the gap between the
 * Authorize.Net charge and the renewal sync that records it.
 */
export function planIsActive(sub, now = new Date()) {
    if (!sub) return false;
    if (!sub.subscription_expire) return true; // no expiry (free / manually granted)
    const expire = new Date(sub.subscription_expire).getTime();
    if (expire > now.getTime()) return true;
    return Boolean(sub.auto_renew && sub.arb_subscription_id && sub.arb_status === 'active'
        && expire + RENEWAL_GRACE_DAYS * DAY_MS > now.getTime());
}

/**
 * The plan the customer is on right now. A scheduled downgrade takes over once its
 * date has passed, even in the few hours before the renewal sync records the charge.
 */
export function effectivePlanKey(sub, now = new Date()) {
    if (!sub) return 'free';
    if (sub.pending_plan && sub.pending_effective_at && new Date(sub.pending_effective_at) <= now) return sub.pending_plan;
    return sub.subscription;
}

/** The plan and billing period the current renewal schedule charges for. */
export function renewalPlan(sub) {
    return {
        plan: sub?.arb_plan || sub?.subscription,
        billing: (sub?.arb_billing || sub?.billing) === 'yearly' ? 'yearly' : 'monthly',
    };
}

/**
 * Where the customer's automatic renewal stands, for the card screen:
 *   'active'        a live schedule; the card on it can be swapped.
 *   'needs_payment' the last renewal failed or the schedule was suspended within the
 *                   last 30 days; the customer pays again at checkout (which starts a
 *                   fresh schedule on the new card).
 *   'none'          no automatic renewal (never set up, or turned off).
 */
export function renewalState(sub, now = new Date()) {
    if (!sub?.arb_subscription_id) return 'none';
    if (sub.auto_renew && sub.arb_status === 'active') return 'active';
    if (sub.arb_status === 'payment_failed' || sub.arb_status === 'suspended') {
        const expire = sub.subscription_expire ? new Date(sub.subscription_expire).getTime() : 0;
        if (expire + 30 * DAY_MS > now.getTime()) return 'needs_payment';
    }
    return 'none';
}
