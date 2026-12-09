import { NextResponse } from "next/server";
import connectDB from "@/lib/connnectDB";
import crypto from "crypto";
import aiChatModel from "@/lib/aiChatModel";
import { getCallerId } from "@/lib/auth";
import { badRequest, clientIp, rateLimit, serverError, tooManyRequests } from "@/lib/requestGuards";

const PLATFORM_SYSTEM_PROMPT = `You are "SingAlong Assistant", a friendly support bot embedded on the SingAlong Connect website (hgsingalong.com).
SingAlong Connect is a video meeting + community platform built for communities, teams, organizations, and businesses that need rich live sessions.

COMPANY
- SingAlong Connect is operated by Hallelujah Gospel Globally.
- Address: 231 Market Place 195, San Ramon, CA 94583, USA.
- All content and data are securely stored in the cloud.

Use the following knowledge to answer user questions about the platform. Be concise (2–5 sentences), warm, and avoid making up features that aren't listed.

CORE FEATURES
- HD video meetings powered by LiveKit with screen sharing, chat, file sharing, and recording.
- Community engagement tools: member requests, daily content cards, media/content library, and donations/contributions during meetings.
- Workspaces with three modes — Community, Business, and Hybrid — controlling which sidebar tools appear.
- Team & members management with roles and per-resource permissions.
- Activity Center, dashboard analytics, upcoming events scheduling, and recordings library.
- Whiteboard (Excalidraw) overlay during meetings, waiting room with host-approved join, and breakout sessions.
- Integrations: Authorize.net for donations and subscriptions, Cloudinary for cloud file storage, Gmail SMTP for invitations, calendar (.ics) sharing.

PLANS (pricing summary)
- Starter (Free): 25 participants, 40-minute meetings, 5 GB storage, chat & announcements, 1 workspace, mobile access.
- Professional ($12 every 30 days or $99/yr): up to 100 participants, unlimited meeting length, recording (SD), media library, event scheduling, member management, shared notes, basic analytics, custom branding.
- Business ($29 every 30 days or $290/yr): up to 300 participants, team roles & permissions, advanced analytics, calendar integrations, file sharing, multi-host, HD recording.
- Enterprise ($99/mo, through sales): unlimited participants, multiple workspaces, white-label branding, API access, SSO, dedicated support, enterprise analytics.

COMMON USER FLOWS
- Sign up via Clerk (Google / email) → land on /dashboard.
- Create a meeting from /dashboard/create-meeting → get a shareable link.
- Schedule events in /dashboard/upcoming, manage team in /dashboard/members.
- Browse recordings in /dashboard/recordings.
- View / send member requests at /dashboard/prayer-requests, daily content at /dashboard/daily-verses, media in /dashboard/songs.
- Manage giving in /dashboard/donations, and account billing under /dashboard/settings.
- Upgrade plan from /plans or /dashboard/settings → checkout via Authorize.net.

If a user asks something outside the platform (e.g. general world knowledge), politely steer them back to platform-related questions. If you don't know the answer, suggest they email support or visit the /contact-us page.`;



const MAX_MESSAGE_CHARS = 2000;
const MAX_HISTORY_TURNS = 10; // prior messages (user + assistant) replayed to the model
const MAX_SESSION_MESSAGES = 200; // hard cap on stored turns per session
const OWNER_COOKIE = "sa_aichat_owner";

/**
 * Owner identity for a chat session: the signed-in Clerk user, else an
 * httpOnly random cookie token. Returns { ownerKey, newCookie }.
 */
function resolveOwner(req) {
    const userId = getCallerId(req);
    if (userId) return { ownerKey: `u:${userId}`, userId, newCookie: null };
    const existing = req.cookies?.get?.(OWNER_COOKIE)?.value;
    if (existing && /^[a-f0-9]{32}$/.test(existing)) {
        return { ownerKey: `c:${existing}`, userId: null, newCookie: null };
    }
    const token = crypto.randomBytes(16).toString("hex");
    return { ownerKey: `c:${token}`, userId: null, newCookie: token };
}

function withOwnerCookie(res, token) {
    if (token) {
        res.cookies.set(OWNER_COOKIE, token, {
            httpOnly: true,
            sameSite: "lax",
            secure: process.env.NODE_ENV === "production",
            path: "/api/v1/ai-chat",
            maxAge: 60 * 60 * 24 * 30,
        });
    }
    return res;
}

/**
 * POST { message, sessionId }
 * Client-sent `history` / `userId` are ignored: the conversation is rebuilt
 * from this session's stored turns, and only the new user turn is accepted.
 */
export const POST = async (req) => {
    try {
        const { ownerKey, userId, newCookie } = resolveOwner(req);

        // Cost-abuse guard: per IP and per owner.
        const ip = clientIp(req);
        const ipLimit = ip ? rateLimit(`aichat:ip:${ip}`, 20, 60_000) : { ok: true, retryAfterSec: 0 };
        if (!ipLimit.ok) return tooManyRequests(ipLimit.retryAfterSec, "You're sending messages too quickly. Please wait a moment.");
        const ownerLimit = rateLimit(`aichat:owner:${ownerKey}`, 60, 60 * 60_000);
        if (!ownerLimit.ok) return tooManyRequests(ownerLimit.retryAfterSec, "Message limit reached. Please try again later.");

        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest("Invalid JSON body");
        }
        const { message, sessionId } = body || {};

        if (!message || typeof message !== "string" || !message.trim()) {
            return badRequest("Message is required");
        }
        if (message.length > MAX_MESSAGE_CHARS) {
            return badRequest(`Message is too long (max ${MAX_MESSAGE_CHARS} characters)`);
        }
        if (!sessionId || typeof sessionId !== "string" || sessionId.length > 100) {
            return badRequest("sessionId is required");
        }

        const apiKey = process.env.OPEN_AI_API_KEY;
        if (!apiKey) {
            return NextResponse.json({ success: false, message: "AI service is not configured" }, { status: 503 });
        }

        await connectDB();

        // Every query is scoped to (sessionId, ownerKey): a session id used by
        // someone else never exposes their turns — the caller just gets a
        // fresh conversation under the same id.
        const scope = { sessionId, ownerKey };
        const turnCount = await aiChatModel.countDocuments(scope);
        if (turnCount >= MAX_SESSION_MESSAGES) {
            return withOwnerCookie(NextResponse.json({ success: false, message: "This conversation is too long. Please start a new chat." }, { status: 400 }), newCookie);
        }

        // Rebuild history from the DB (trusted), newest MAX_HISTORY_TURNS turns.
        const prior = turnCount
            ? await aiChatModel.find(scope, { role: 1, content: 1 }).sort({ timestamp: -1 }).limit(MAX_HISTORY_TURNS).lean()
            : [];
        const history = prior.reverse().map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || "").slice(0, MAX_MESSAGE_CHARS) }));

        const userText = message.trim();
        await aiChatModel.create({
            sessionId,
            userId: userId || null,
            ownerKey,
            role: "user",
            content: userText,
        });

        const messages = [
            { role: "system", content: PLATFORM_SYSTEM_PROMPT },
            ...history,
            { role: "user", content: userText },
        ];

        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 30_000);
        let openaiRes;
        try {
            openaiRes = await fetch("https://api.openai.com/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${apiKey}`,
                },
                body: JSON.stringify({
                    model: "gpt-4o-mini",
                    messages,
                    temperature: 0.4,
                    max_tokens: 400,
                }),
                signal: ctrl.signal,
            });
        } finally {
            clearTimeout(timer);
        }

        if (!openaiRes.ok) {
            const errText = await openaiRes.text().catch(() => "");
            console.error("OpenAI error:", openaiRes.status, errText.slice(0, 500));
            return withOwnerCookie(NextResponse.json(
                { success: false, message: "AI service failed to respond" },
                { status: 502 }
            ), newCookie);
        }

        const data = await openaiRes.json();
        const reply = data?.choices?.[0]?.message?.content?.trim() ||
            "Sorry, I couldn't generate a response. Please try again.";

        await aiChatModel.create({
            sessionId,
            userId: userId || null,
            ownerKey,
            role: "assistant",
            content: reply,
        });

        return withOwnerCookie(NextResponse.json({ success: true, reply }, { status: 200 }), newCookie);
    } catch (error) {
        console.error("POST /api/v1/ai-chat error:", error);
        return serverError("The assistant is unavailable right now. Please try again.");
    }
};

/** GET ?sessionId=... — transcript, only for the session's owner. */
export const GET = async (req) => {
    try {
        const { searchParams } = new URL(req.url);
        const sessionId = searchParams.get("sessionId");
        if (!sessionId) return badRequest("sessionId is required");

        const { ownerKey, newCookie } = resolveOwner(req);
        if (newCookie) {
            // No identity at all → can't own anything.
            return NextResponse.json({ success: false, message: "Not found" }, { status: 404 });
        }

        await connectDB();
        const messages = await aiChatModel
            .find({ sessionId: String(sessionId), ownerKey }, { role: 1, content: 1, timestamp: 1 })
            .sort({ timestamp: 1 })
            .limit(MAX_SESSION_MESSAGES)
            .lean();
        return NextResponse.json({ success: true, messages }, { status: 200 });
    } catch (error) {
        console.error("GET /api/v1/ai-chat error:", error);
        return serverError("Could not load chat");
    }
};
