// Server-side caller identity for API routes.
//
// NEVER trust a user id sent in the body/query (user_id, callerUserId,
// hostUserId, ...). Always derive it from the Clerk session:
//   - website: Clerk session cookie (same-origin fetch/axios send it automatically)
//   - mobile app: `Authorization: Bearer <Clerk session JWT>` header
// clerkMiddleware runs on /api/* (see middleware.ts matcher), so getAuth(req)
// resolves both forms. (Clerk v6: getAuth(req) is still synchronous — only
// `auth()` and `clerkClient()` became async. clerkClient is now a function:
// `(await clerkClient()).users...`.)

import { NextResponse } from "next/server";
import { getAuth } from "@clerk/nextjs/server";
import connectDB from "./connnectDB";
import workspaceMemberModel from "./workspaceMemberModel";
import roomModel from "./roomModel";
import { hasPermission } from "./permissions";

/** Signed-in Clerk user id, or null for anonymous/guest callers. */
export function getCallerId(req) {
    try {
        const { userId } = getAuth(req);
        return userId || null;
    } catch {
        return null;
    }
}

export function unauthorized(message = "Sign in required") {
    return NextResponse.json({ success: false, message }, { status: 401 });
}

export function forbidden(message = "Forbidden") {
    return NextResponse.json({ success: false, message }, { status: 403 });
}

/**
 * const { userId, error } = requireUser(req); if (error) return error;
 */
export function requireUser(req) {
    const userId = getCallerId(req);
    if (!userId) return { userId: null, error: unauthorized() };
    return { userId, error: null };
}

/** Membership record ({role, ...}) of userId in workspaceId, or null. */
export async function getMembership(workspaceId, userId) {
    if (!workspaceId || !userId) return null;
    if (!/^[a-f0-9]{24}$/i.test(String(workspaceId))) return null;
    await connectDB();
    return workspaceMemberModel.findOne({ workspaceId, userId }).lean();
}

/**
 * Returns a 403 response unless userId is a member of workspaceId (and, if
 * resource/action given, has that permission). Returns null when allowed.
 */
export async function requireMember(workspaceId, userId, resource, action) {
    if (!workspaceId) return forbidden("workspace_id required");
    if (resource && action) {
        const ok = await hasPermission({ workspaceId, userId, resource, action });
        return ok ? null : forbidden("Your role does not allow this action");
    }
    const m = await getMembership(workspaceId, userId);
    return m ? null : forbidden("Not a member of this workspace");
}

/**
 * True if userId may act as host of the room: the room creator, or (for
 * workspace rooms) an admin / member with meetings:manage in that workspace.
 */
export async function isRoomHost(roomOrId, userId) {
    if (!userId || !roomOrId) return false;
    await connectDB();
    const room = typeof roomOrId === "string"
        ? await roomModel.findOne({ room_id: roomOrId }).lean()
        : roomOrId;
    if (!room) return false;
    if (room.user_id === userId) return true;
    if (room.workspaceId) {
        return hasPermission({ workspaceId: String(room.workspaceId), userId, resource: "meetings", action: "manage" });
    }
    return false;
}

/**
 * Shape a room for public (non-host) consumption: no passcode, no creator id,
 * no co-host identity list, no workspace id. (Meeting clients get co-hosts and
 * the workspace from /api/v1/room-role, which checks participation.)
 */
export function publicRoom(room) {
    if (!room) return room;
    // eslint-disable-next-line no-unused-vars
    const { passcode, user_id, cohostIdentities, workspaceId, ...rest } = room;
    return { ...rest, hasPasscode: !!passcode };
}
