// Server-side permission gate used by API routes. Pure logic lives in
// lib/rolePermissions.js so the client can share `canForRole`.

import { NextResponse } from "next/server";
import connectDB from "./connnectDB";
import workspaceModel from "./workspaceModel";
import workspaceMemberModel from "./workspaceMemberModel";
import { canForRole } from "./rolePermissions";
import { resolveUserPlan } from "./planLimits";

/**
 * The caller's role in a workspace as the owner's CURRENT plan allows it.
 * Paid team features stop working when the owner's plan lapses or drops:
 *   - extra admins (multipleAdmins, Business+): non-owner admins act as 'host'
 *   - custom role permissions (customRoles, Business+): the default matrix applies
 * Stored data is kept, so everything returns if the plan comes back.
 * Returns null for non-members / unknown workspaces.
 */
export async function effectiveMembership(workspaceId, userId) {
    if (!workspaceId || !userId) return null;
    if (!/^[a-f0-9]{24}$/i.test(String(workspaceId))) return null;
    await connectDB();
    const member = await workspaceMemberModel.findOne({ workspaceId, userId }).lean();
    if (!member) return null;
    const ws = await workspaceModel.findById(workspaceId).lean();
    if (!ws) return null;
    const isOwner = ws.ownerUserId === userId;
    let role = member.role;
    let rolePermissions = ws.rolePermissions;
    if (!isOwner) {
        const ownerPlan = await resolveUserPlan(ws.ownerUserId);
        if (role === 'admin' && !ownerPlan.multipleAdmins) role = 'host';
        if (!ownerPlan.customRoles) rolePermissions = undefined;
    }
    return { member, ws, role, rolePermissions, isOwner };
}

/** True if the caller is (effectively) an admin of the workspace. */
export async function isWorkspaceAdmin(workspaceId, userId) {
    const m = await effectiveMembership(workspaceId, userId);
    return !!m && m.role === 'admin';
}

/**
 * Returns true if (userId) has (action) on (resource) within (workspaceId).
 * Admins always pass. Non-members always fail.
 */
export async function hasPermission({ workspaceId, userId, resource, action }) {
    if (!workspaceId || !userId || !resource || !action) return false;
    const m = await effectiveMembership(workspaceId, userId);
    if (!m) return false;
    if (m.role === 'admin') return true;
    return canForRole(m.rolePermissions, m.role, resource, action);
}

/**
 * Same as hasPermission but returns a 403 NextResponse if denied, or null if
 * allowed. Use it at the top of route handlers:
 *
 *   const denied = await requirePermission({ ... });
 *   if (denied) return denied;
 */
export async function requirePermission({ workspaceId, userId, resource, action }) {
    const ok = await hasPermission({ workspaceId, userId, resource, action });
    if (ok) return null;
    return NextResponse.json(
        { success: false, message: 'Forbidden — your role does not allow this action' },
        { status: 403 },
    );
}
