// Small, dependency-free request guards shared by API routes:
// ObjectId validation, generic error responses, an in-memory rate limiter,
// and payment input validation.
//
// NOTE: the rate limiter is per-process memory. It is a speed bump against
// card testing / cost abuse on a single Node instance, not a distributed
// limiter. Swap for Redis if the app is ever scaled horizontally.

import crypto from "crypto";
import { NextResponse } from "next/server";

export const isObjectId = (id) => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);

/**
 * A client-supplied identifier (room id, admission key, LiveKit identity) that
 * is safe to put in a Mongo filter: a plain string, never an object such as
 * {"$in": [...]} or {"$ne": null} (NoSQL operator injection).
 */
export const isIdString = (v) => typeof v === "string" && v.length > 0 && v.length <= 256;

export function badRequest(message = "Bad request") {
    return NextResponse.json({ success: false, message }, { status: 400 });
}

export function serverError(message = "Something went wrong. Please try again.") {
    return NextResponse.json({ success: false, message }, { status: 500 });
}

// ---------------------------------------------------------------------------
// Rate limiting
// ---------------------------------------------------------------------------

const buckets = globalThis.__singRateBuckets || (globalThis.__singRateBuckets = new Map());
let lastSweep = 0;

function sweep(now) {
    if (now - lastSweep < 60_000) return;
    lastSweep = now;
    for (const [key, b] of buckets) {
        if (b.resetAt <= now) buckets.delete(key);
    }
}

/**
 * Client IP for rate limiting, or null when it can't be determined.
 *
 * Order: `X-Real-IP` (nginx sets it to $remote_addr — the TCP peer, which the
 * client cannot forge), then the RIGHT-most `X-Forwarded-For` entry (the one
 * appended by the closest proxy; left-most entries are client-supplied and
 * trivially spoofable), then req.ip.
 *
 * DEPLOYMENT REQUIREMENT — the nginx location proxying to Next must contain:
 *     proxy_set_header X-Real-IP       $remote_addr;
 *     proxy_set_header X-Forwarded-For $remote_addr;   # overwrite, don't append
 * Otherwise a client can pick its own rate-limit bucket.
 *
 * Returns null (never a shared 'unknown' string) so callers don't lump every
 * unidentifiable caller into one bucket that locks everyone out.
 */
export function clientIp(req) {
    const real = (req.headers.get("x-real-ip") || "").trim();
    if (real) return real;
    const xff = req.headers.get("x-forwarded-for");
    if (xff) {
        const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
        if (parts.length) return parts[parts.length - 1];
    }
    return req.ip || null;
}

/**
 * Rate-limit key for "who is calling": the IP when known, else the signed-in
 * user id, else null (caller should skip the IP-scoped limit and rely on its
 * other per-user / per-resource limits).
 */
export function callerBucket(req, userId) {
    const ip = clientIp(req);
    if (ip) return `ip:${ip}`;
    if (userId) return `uid:${userId}`;
    return null;
}

/**
 * Fixed-window counter. Returns { ok, retryAfterSec }.
 *   const rl = rateLimit(`donate:${clientIp(req)}`, 5, 10 * 60_000);
 */
export function rateLimit(key, limit, windowMs) {
    const now = Date.now();
    sweep(now);
    let b = buckets.get(key);
    if (!b || b.resetAt <= now) {
        b = { count: 0, resetAt: now + windowMs };
        buckets.set(key, b);
    }
    b.count += 1;
    if (b.count > limit) {
        return { ok: false, retryAfterSec: Math.ceil((b.resetAt - now) / 1000) };
    }
    return { ok: true, retryAfterSec: 0 };
}

export function tooManyRequests(retryAfterSec, message = "Too many attempts. Please wait a few minutes and try again.") {
    return NextResponse.json(
        { success: false, message },
        { status: 429, headers: { "Retry-After": String(retryAfterSec || 60) } },
    );
}

/**
 * Opaque fingerprint of a card for rate limiting: HMAC of first6 + last4 +
 * expiry. The PAN itself is never stored (buckets live only in memory and are
 * keyed by this hash).
 */
export function cardFingerprint(card) {
    if (!card?.number) return null;
    const n = String(card.number);
    const material = `${n.slice(0, 6)}|${n.slice(-4)}|${card.month}|${card.year}`;
    const secret = process.env.RATE_LIMIT_SECRET || process.env.CLERK_SECRET_KEY || "sing-rl";
    return crypto.createHmac("sha256", secret).update(material).digest("hex").slice(0, 32);
}

/**
 * Card-attempt limits shared across payment / donate / recurring:
 *   5 per 10 min per IP (skipped when the IP is unknown — never one shared
 *   'unknown' bucket), and 5 per 10 min per signed-in user.
 * Call once per attempt before talking to the gateway; then call
 * cardRateLimit(card) after validateCard(). Returns a 429 response or null.
 */
export function paymentRateLimit(req, { userId = null } = {}) {
    const WINDOW = 10 * 60_000;
    const ip = clientIp(req);
    if (ip) {
        const rl = rateLimit(`card:ip:${ip}`, 5, WINDOW);
        if (!rl.ok) return tooManyRequests(rl.retryAfterSec);
    }
    if (userId) {
        const rl = rateLimit(`card:uid:${userId}`, 5, WINDOW);
        if (!rl.ok) return tooManyRequests(rl.retryAfterSec);
    }
    return null;
}

/** 3 attempts per 10 min per card fingerprint (first6+last4+expiry, hashed). */
export function cardRateLimit(card) {
    const fp = cardFingerprint(card);
    if (!fp) return null;
    const rl = rateLimit(`card:fp:${fp}`, 3, 10 * 60_000);
    return rl.ok ? null : tooManyRequests(rl.retryAfterSec);
}

/**
 * Per-IP(+room) write limit for in-meeting endpoints (chat, notes, uploads,
 * knocks, prayer, altar responses). Falls back to the participant identity when
 * the IP is unknown; with neither, no limit applies here.
 */
export function roomWriteLimit(req, { scope, roomId, identity = null, limit, windowMs = 60_000 }) {
    const ip = clientIp(req);
    const who = ip ? `ip:${ip}` : identity ? `id:${identity}` : null;
    if (!who) return null;
    const rl = rateLimit(`${scope}:${roomId || "-"}:${who}`, limit, windowMs);
    return rl.ok ? null : tooManyRequests(rl.retryAfterSec, "You're doing that too often. Please slow down.");
}

/**
 * At most one notification per (key) per window. Returns true if the caller
 * may send now. Used to collapse waiting-room / altar / prayer bursts.
 */
export function notifyThrottle(key, windowMs = 60_000) {
    return rateLimit(`notify:${key}`, 1, windowMs).ok;
}

// ---------------------------------------------------------------------------
// Payment validation
// ---------------------------------------------------------------------------

/** amount: number, >= 1, <= 10000, at most 2 decimals. Returns { value } or { error }. */
export function validateAmount(raw) {
    const n = typeof raw === "string" ? Number(raw.trim()) : raw;
    if (typeof n !== "number" || !Number.isFinite(n)) return { error: "Amount must be a number" };
    if (n < 1) return { error: "Minimum amount is $1" };
    if (n > 10000) return { error: "Maximum amount is $10,000" };
    if (Math.round(n * 100) !== Number((n * 100).toFixed(6))) return { error: "Amount can have at most 2 decimal places" };
    return { value: Math.round(n * 100) / 100 };
}

function luhn(digits) {
    let sum = 0;
    let dbl = false;
    for (let i = digits.length - 1; i >= 0; i--) {
        let d = digits.charCodeAt(i) - 48;
        if (dbl) {
            d *= 2;
            if (d > 9) d -= 9;
        }
        sum += d;
        dbl = !dbl;
    }
    return sum % 10 === 0;
}

/**
 * Validates card fields. Returns { card: { number, month, year, cvv, expiration } }
 * or { error }. `expiration` is the "MM-YY" string the Authorize.Net SDK expects.
 */
export function validateCard({ cardNumber, expiryMonth, expiryYear, cvv }) {
    const number = String(cardNumber || "").replace(/[\s-]/g, "");
    if (!/^\d{13,19}$/.test(number) || !luhn(number)) return { error: "Invalid card number" };
    const code = String(cvv || "").trim();
    if (!/^\d{3,4}$/.test(code)) return { error: "Invalid CVV" };
    const month = parseInt(String(expiryMonth || ""), 10);
    let year = parseInt(String(expiryYear || ""), 10);
    if (!Number.isInteger(month) || month < 1 || month > 12) return { error: "Invalid expiry month" };
    if (!Number.isInteger(year)) return { error: "Invalid expiry year" };
    if (year < 100) year += 2000;
    const now = new Date();
    const curY = now.getFullYear();
    const curM = now.getMonth() + 1;
    if (year < curY || (year === curY && month < curM)) return { error: "Card has expired" };
    if (year > curY + 20) return { error: "Invalid expiry year" };
    const mm = String(month).padStart(2, "0");
    const yy = String(year % 100).padStart(2, "0");
    return { card: { number, cvv: code, month, year, expiration: `${mm}-${yy}` } };
}

/**
 * Runs an Authorize.Net controller and always settles: resolves with the SDK
 * response object, rejects on timeout (default 30s) or if the callback never
 * produces a response. Callers interpret the response themselves.
 */
function gatewayError(message) {
    const err = new Error(message);
    err.error = message; // callers read `.error` for the user-facing text
    return err;
}

export function executeGateway(ctrl, ResponseClass, timeoutMs = 30_000) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            reject(gatewayError("Payment gateway timed out. Please check your statement before retrying."));
        }, timeoutMs);
        try {
            ctrl.execute(() => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                try {
                    const apiResponse = ctrl.getResponse();
                    if (!apiResponse) return reject(gatewayError("No response from payment gateway"));
                    resolve(new ResponseClass(apiResponse));
                } catch (e) {
                    reject(gatewayError("Unexpected payment gateway response"));
                }
            });
        } catch (e) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(gatewayError("Payment gateway unavailable"));
        }
    });
}

export const HELD_FOR_REVIEW_MESSAGE =
    "Your payment is being reviewed by our payment processor. Nothing more is needed from you — " +
    "please don't pay again. We'll confirm by email once it's approved.";

/**
 * Interprets a CreateTransactionResponse.
 *
 * Only Authorize.Net responseCode "1" (Approved) counts as paid. The API-level
 * resultCode "Ok" just means the request was processed: a transaction held by
 * the Fraud Detection Suite (responseCode "4") also comes back Ok and must NOT
 * be treated as paid.
 *
 * Returns one of:
 *   { success: true,  transactionId, responseCode: '1' }
 *   { success: false, held: true, transactionId, responseCode: '4', error }
 *   { success: false, responseCode, error }            (declined / error)
 * Never throws on missing nested objects.
 */
export function interpretTransaction(response, APIContracts) {
    try {
        const tr = response?.getTransactionResponse?.() || null;
        const resultOk = response?.getMessages?.()?.getResultCode?.() === APIContracts.MessageTypeEnum.OK;
        const responseCode = tr?.getResponseCode?.() != null ? String(tr.getResponseCode()) : null;
        const transactionId = tr?.getTransId?.() || null;
        const firstError = tr?.getErrors?.()?.getError?.()?.[0];
        if (resultOk && responseCode === "1" && transactionId && transactionId !== "0") {
            return { success: true, transactionId, responseCode };
        }
        if (resultOk && responseCode === "4") {
            return { success: false, held: true, transactionId, responseCode, error: HELD_FOR_REVIEW_MESSAGE };
        }
        if (firstError) return { success: false, responseCode, error: firstError.getErrorText() };
        const msg = response?.getMessages?.()?.getMessage?.()?.[0];
        if (!resultOk && msg) return { success: false, responseCode, error: msg.getText() };
        return { success: false, responseCode, error: "The card was declined" };
    } catch {
        return { success: false, error: "Unexpected payment gateway response" };
    }
}

/**
 * Authorize.Net endpoint for this deployment.
 *   AUTHORIZENET_ENV=production → live gateway (real charges)
 *   AUTHORIZENET_ENV=sandbox    → test gateway
 *   unset → production only when NODE_ENV is 'production' (the deployed
 *           server); `next dev`, tests and scripts default to the sandbox so
 *           a local run with real keys can never charge a real card.
 */
export function authorizeNetEndpoint(SDKConstants) {
    const env = String(process.env.AUTHORIZENET_ENV || "").trim().toLowerCase();
    if (env === "production") return SDKConstants.endpoint.production;
    if (env === "sandbox") return SDKConstants.endpoint.sandbox;
    return process.env.NODE_ENV === "production"
        ? SDKConstants.endpoint.production
        : SDKConstants.endpoint.sandbox;
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

export function escapeHtml(s) {
    return String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/** Constant-time string compare (for shared secrets). False if either is empty. */
export function safeEqualSecret(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
    const ha = crypto.createHash("sha256").update(a).digest();
    const hb = crypto.createHash("sha256").update(b).digest();
    return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

/** True for same-site relative paths like "/dashboard/x" (not "//evil.com", not "javascript:"). */
export function isInternalPath(link) {
    return typeof link === "string" && /^\/(?![/\\])[^\s]*$/.test(link);
}
