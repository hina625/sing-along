// Proof-of-participation for in-meeting API routes (chat, notes, uploads,
// prayer, altar responses, breakout polling, co-host actions).
//
// A caller proves they are in a meeting with ONE of:
//   1. `X-LiveKit-Token: <jwt>` — the LiveKit access token they connected with
//      (verified with our API secret; its `video.room` must match). Identity
//      and display name come from the signed token, never the request body.
//   2. `X-Admit-Key: <key>` — an ADMITTED waiting-room entry for that room.
//   3. A signed-in Clerk session that isRoomHost() for the room, or that has an
//      admitted waiting-room entry for it.
//   4. (read-only routes that opt in) a signed-in workspace member with
//      meetings:view — used by dashboard lists.
// Participants the host removed ("kicked") fail 1–3: their waiting-room
// entries are marked denied + kickedAt by /api/livekit/moderate.

import { NextResponse } from "next/server";
import { TokenVerifier } from "livekit-server-sdk";
import connectDB from "./connnectDB";
import roomModel, { HARD_ENDED_REASONS } from "./roomModel";
import waitingRoomModel from "./waitingRoomModel";
import { getCallerId, isRoomHost } from "./auth";
import { hasPermission } from "./permissions";

const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;

/** Raw LiveKit token from the request (header only — never logged). */
export function liveKitTokenFromReq(req) {
    const t = req.headers.get("x-livekit-token");
    return t && t.length < 8192 ? t.trim() : null;
}

/**
 * Verifies a LiveKit access token. Returns
 *   { identity, name, room, attributes } or null.
 * Only tokens with a roomJoin grant count.
 */
export async function verifyLiveKitToken(token) {
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    if (!token || !apiKey || !apiSecret) return null;
    try {
        const claims = await new TokenVerifier(apiKey, apiSecret).verify(String(token));
        if (!claims?.video?.roomJoin || !claims.video.room || !claims.sub) return null;
        return {
            identity: String(claims.sub),
            name: typeof claims.name === "string" ? claims.name : "",
            room: String(claims.video.room),
            attributes: claims.attributes && typeof claims.attributes === "object" ? claims.attributes : {},
        };
    } catch {
        return null;
    }
}

/** 'host:<id>' / 'user:<id>' → Clerk user id; guests → null. */
export function userIdFromIdentity(identity) {
    const m = /^(?:host|user):(.+)$/.exec(String(identity || ""));
    return m ? m[1] : null;
}

/**
 * True if the host removed this participant from `roomId` (their admission
 * was revoked). Hosts are never considered revoked.
 */
export async function isParticipantRevoked(roomId, identity, attributes = {}) {
    if (String(identity || "").startsWith("host:")) return false;
    await connectDB();
    const wr = attributes?.lk_wr;
    if (wr && OBJECT_ID_RE.test(String(wr))) {
        const entry = await waitingRoomModel.findOne({ _id: String(wr), room_id: roomId }, { status: 1 }).lean();
        if (entry?.status === "denied") return true;
    }
    if (identity && !String(identity).startsWith("user:")) {
        const kicked = await waitingRoomModel
            .findOne({ room_id: roomId, identities: String(identity), status: "denied", kickedAt: { $ne: null } }, { _id: 1 })
            .lean();
        if (kicked) return true;
    }
    const uid = userIdFromIdentity(identity);
    if (uid) return isUserKickedFromRoom(roomId, uid);
    return false;
}

/**
 * A signed-in user the host removed stays revoked until the host admits a
 * NEW knock: true when any of their entries for the room was kicked and their
 * latest entry isn't 'admitted'.
 */
export async function isUserKickedFromRoom(roomId, userId) {
    if (!roomId || !userId) return false;
    await connectDB();
    const latest = await waitingRoomModel
        .findOne({ room_id: roomId, userId }, { status: 1, kickedAt: 1 })
        .sort({ createdAt: -1 })
        .lean();
    if (!latest || latest.status === "admitted") return false;
    if (latest.kickedAt) return true;
    return !!(await waitingRoomModel.exists({ room_id: roomId, userId, kickedAt: { $ne: null } }));
}

function deny(status, message, code) {
    return NextResponse.json({ success: false, message, code }, { status });
}

/**
 * Resolve the caller as a participant of `roomId`.
 *
 * opts:
 *   room         pre-loaded room doc (needs user_id, workspaceId, endedAt, endedReason)
 *   matchRoom    (tokenRoom) => bool — which token rooms count (default: === roomId)
 *   allowViewers also accept signed-in workspace members with meetings:view
 *   allowEnded   accept participants after the host ended the meeting
 *
 * Returns { participant } or { response } (a ready 401/404/410).
 * participant = { via: 'host'|'token'|'admit'|'viewer', identity, name, userId, isHost, room }
 */
export async function requireParticipant(req, roomId, opts = {}) {
    const { matchRoom = (r) => r === roomId, allowViewers = false, allowEnded = false } = opts;
    if (!roomId || typeof roomId !== "string") return { response: deny(400, "roomId is required", "bad_request") };
    await connectDB();
    const room = opts.room || await roomModel.findOne(
        { room_id: roomId },
        { user_id: 1, workspaceId: 1, endedAt: 1, endedReason: 1, cohostIdentities: 1 }
    ).lean();
    if (!room) return { response: deny(404, "Room not found", "room_not_found") };

    const callerId = getCallerId(req);
    if (callerId && await isRoomHost(room, callerId)) {
        return { participant: { via: "host", identity: `host:${callerId}`, name: null, userId: callerId, isHost: true, room } };
    }

    const hardEnded = !!(room.endedAt && HARD_ENDED_REASONS.includes(room.endedReason));
    if (hardEnded && !allowEnded && !allowViewers) {
        return { response: deny(410, "This meeting has ended.", "meeting_ended") };
    }

    if (!hardEnded || allowEnded) {
        // 1) LiveKit token
        const claims = await verifyLiveKitToken(liveKitTokenFromReq(req));
        if (claims && matchRoom(claims.room)) {
            if (!(await isParticipantRevoked(claims.room, claims.identity, claims.attributes))) {
                return {
                    participant: {
                        via: "token",
                        identity: claims.identity,
                        name: claims.name || null,
                        userId: userIdFromIdentity(claims.identity),
                        isHost: claims.identity.startsWith("host:"),
                        room,
                    },
                };
            }
        }

        // 2) Admitted waiting-room key (header), 3) signed-in admitted entry
        const admitKey = (req.headers.get("x-admit-key") || "").trim();
        let entry = null;
        if (admitKey && admitKey.length <= 128) {
            entry = await waitingRoomModel.findOne({ room_id: roomId, key: admitKey, status: "admitted" }, { userId: 1, displayName: 1 }).lean();
        }
        if (!entry && callerId) {
            entry = await waitingRoomModel.findOne({ room_id: roomId, userId: callerId, status: "admitted" }, { userId: 1, displayName: 1 })
                .sort({ decidedAt: -1 }).lean();
        }
        if (entry) {
            return {
                participant: {
                    via: "admit",
                    identity: entry.userId ? `user:${entry.userId}` : `guest:wr-${entry._id}`,
                    name: entry.displayName || null,
                    userId: entry.userId || null,
                    isHost: false,
                    room,
                },
            };
        }
    }

    // 4) Dashboard readers
    if (allowViewers && callerId && room.workspaceId) {
        const ok = await hasPermission({ workspaceId: String(room.workspaceId), userId: callerId, resource: "meetings", action: "view" });
        if (ok) return { participant: { via: "viewer", identity: `user:${callerId}`, name: null, userId: callerId, isHost: false, room } };
    }

    return { response: deny(401, "Join the meeting to use this feature.", "participation_required") };
}

/**
 * Host OR promoted co-host of the room.
 * Host     = a signed-in Clerk user who isRoomHost(), OR a verified
 *            `X-LiveKit-Token` for this room whose identity is `host:<id>` and
 *            <id> isRoomHost() (the token route only mints `host:` identities
 *            for hosts — this keeps hosts working when their Clerk session
 *            can't refresh mid-call).
 * Co-host  = a LiveKit identity in room.cohostIdentities, proven by a verified
 *            `X-LiveKit-Token` for this room, or the signed-in user's `user:<id>`.
 * Returns { ok, isHost, isCohost, identity, callerId, authenticated }.
 * `authenticated` is false when neither a Clerk session nor a valid LiveKit
 * token for this room was presented (→ callers should answer 401, not 403).
 */
export async function isRoomHostOrCohost(roomOrId, req) {
    await connectDB();
    const room = typeof roomOrId === "string"
        ? await roomModel.findOne({ room_id: roomOrId }).lean()
        : roomOrId;
    const callerId = getCallerId(req);
    const no = (authenticated) => ({ ok: false, isHost: false, isCohost: false, identity: null, callerId, authenticated });
    if (!room) return no(!!callerId);
    if (callerId && await isRoomHost(room, callerId)) {
        return { ok: true, isHost: true, isCohost: false, identity: `host:${callerId}`, callerId, authenticated: true };
    }
    const rawToken = liveKitTokenFromReq(req);
    const claims = rawToken ? await verifyLiveKitToken(rawToken) : null;
    const tokenForRoom = !!(claims && claims.room === room.room_id);
    if (tokenForRoom && claims.identity.startsWith("host:")) {
        const hostUid = userIdFromIdentity(claims.identity);
        if (hostUid && await isRoomHost(room, hostUid)) {
            return { ok: true, isHost: true, isCohost: false, identity: claims.identity, callerId, authenticated: true };
        }
    }
    const authenticated = !!callerId || tokenForRoom;
    if (room.endedAt && HARD_ENDED_REASONS.includes(room.endedReason)) {
        return no(authenticated);
    }
    const cohosts = Array.isArray(room.cohostIdentities) ? room.cohostIdentities : [];
    if (cohosts.length) {
        if (tokenForRoom && cohosts.includes(claims.identity)
            && !(await isParticipantRevoked(room.room_id, claims.identity, claims.attributes))) {
            return { ok: true, isHost: false, isCohost: true, identity: claims.identity, callerId, authenticated: true };
        }
        if (callerId && cohosts.includes(`user:${callerId}`)) {
            return { ok: true, isHost: false, isCohost: true, identity: `user:${callerId}`, callerId, authenticated: true };
        }
    }
    return no(authenticated);
}
