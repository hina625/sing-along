import { NextResponse } from "next/server";
import { isWorkspaceAdmin } from "@/lib/permissions";
import connectDB from "@/lib/connnectDB";
import workspaceModel from "@/lib/workspaceModel";
import workspaceMemberModel from "@/lib/workspaceMemberModel";
import { mergeWithDefaults, sanitizeRolePermissions } from "@/lib/rolePermissions";
import { resolveUserPlan } from "@/lib/planLimits";
import { requireUser, requireMember, forbidden } from "@/lib/auth";
import { badRequest, isObjectId, serverError } from "@/lib/requestGuards";

/**
 * GET   ?workspace_id=...                    read the role × resource matrix (members only)
 * PATCH { workspace_id, rolePermissions }    replace the matrix (admin only)
 * Caller = signed-in user; any `user_id` in the body is ignored.
 *
 * Admins implicitly have every permission, so they're not represented in the
 * stored shape. Stored layout is { [role]: { [resourceKey]: { view, manage } } }.
 */

// Effective admin: extra admins stop counting when the owner's plan drops
// below Business (see lib/permissions.js effectiveMembership).
async function isAdmin(workspaceId, userId) {
    if (!isObjectId(String(workspaceId || ''))) return false;
    return isWorkspaceAdmin(String(workspaceId), userId);
}

export async function GET(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        const { searchParams } = new URL(req.url);
        const workspaceId = searchParams.get('workspace_id');
        if (!workspaceId) return badRequest('workspace_id required');
        if (!isObjectId(workspaceId)) return badRequest('Invalid workspace_id');
        await connectDB();
        const denied = await requireMember(workspaceId, userId);
        if (denied) return denied;
        const ws = await workspaceModel.findById(workspaceId).lean();
        if (!ws) {
            return NextResponse.json({ success: false, message: 'Workspace not found' }, { status: 404 });
        }
        const rolePermissions = mergeWithDefaults(ws.rolePermissions);
        return NextResponse.json({ success: true, rolePermissions }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/workspace/role-permissions error:', error);
        return serverError('Could not load permissions');
    }
}

export async function PATCH(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
        }
        const { workspace_id, rolePermissions } = body || {};
        if (!workspace_id || !rolePermissions) return badRequest('workspace_id and rolePermissions required');
        if (!isObjectId(String(workspace_id))) return badRequest('Invalid workspace_id');
        await connectDB();
        if (!(await isAdmin(workspace_id, userId))) return forbidden('Forbidden — admin only');

        // Plan gate: custom role-permission matrix is a Business+ feature.
        // Charged against the workspace owner's plan.
        const ws = await workspaceModel.findById(workspace_id, { ownerUserId: 1 }).lean();
        if (!ws) {
            return NextResponse.json({ success: false, message: 'Workspace not found' }, { status: 404 });
        }
        const ownerPlan = await resolveUserPlan(ws.ownerUserId);
        if (!ownerPlan.customRoles) {
            return NextResponse.json({
                success: false,
                code: 'plan_custom_roles',
                message: `Custom roles & permissions are available on Business and above. This workspace is on the ${ownerPlan.title} plan.`,
            }, { status: 402 });
        }

        const safe = sanitizeRolePermissions(rolePermissions);
        const updated = await workspaceModel.findByIdAndUpdate(
            workspace_id,
            { rolePermissions: safe },
            { new: true },
        ).lean();
        if (!updated) {
            return NextResponse.json({ success: false, message: 'Workspace not found' }, { status: 404 });
        }
        return NextResponse.json({ success: true, rolePermissions: safe }, { status: 200 });
    } catch (error) {
        console.error('PATCH /api/v1/workspace/role-permissions error:', error);
        return serverError('Could not update permissions');
    }
}
