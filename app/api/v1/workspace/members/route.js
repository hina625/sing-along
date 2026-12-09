import { NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";
import connectDB from "@/lib/connnectDB";
import workspaceMemberModel from "@/lib/workspaceMemberModel";
import workspaceModel from "@/lib/workspaceModel";
import { resolveUserPlan } from "@/lib/planLimits";
import { requireUser, requireMember, forbidden } from "@/lib/auth";
import { hasPermission, isWorkspaceAdmin } from "@/lib/permissions";
import { badRequest, isObjectId, serverError } from "@/lib/requestGuards";

/**
 * Caller = signed-in user (Clerk cookie / Bearer). Body/query `user_id` is
 * accepted for old clients but ignored.
 *
 * GET    ?workspace_id=...                       list memberships (members only; emails need members:view)
 * POST   { workspace_id, addUserId, role? }      add member (admin only, plan-gated)
 * PATCH  { workspace_id, targetUserId, role }    update role (admin only, plan-gated)
 * DELETE { workspace_id, targetUserId }          remove member (admin only)
 *
 * The workspace owner can never be removed or demoted by anyone.
 */

const ROLES = ['admin', 'host', 'cohost', 'member', 'guest'];

// Effective admin: extra admins stop counting when the owner's plan drops
// below Business (see lib/permissions.js effectiveMembership).
async function isAdmin(workspaceId, userId) {
    if (!isObjectId(String(workspaceId || ''))) return false;
    return isWorkspaceAdmin(String(workspaceId), userId);
}

const multipleAdminsDenied = (ownerPlan) => NextResponse.json({
    success: false,
    code: 'plan_multiple_admins',
    message: `Multiple admins are available on Business and above. Your ${ownerPlan.title} plan supports one admin.`,
}, { status: 402 });

async function readBody(req) {
    try {
        return (await req.json()) || {};
    } catch {
        return null;
    }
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
        const canSeeEmails = await hasPermission({ workspaceId, userId, resource: 'members', action: 'view' });

        const memberships = await workspaceMemberModel.find({ workspaceId }).sort({ joinedAt: 1 }).lean();

        // Hydrate Clerk profile data so the members page can render names/avatars/emails.
        const userIds = memberships.map((m) => m.userId);
        let profileMap = new Map();
        if (userIds.length > 0) {
            try {
                const { data: users } = await (await clerkClient()).users.getUserList({
                    userId: userIds,
                    limit: Math.min(userIds.length, 500),
                });
                profileMap = new Map(users.map((u) => [u.id, u]));
            } catch (e) {
                console.error('Clerk hydration failed:', e);
            }
        }
        const members = memberships.map((m) => {
            const u = profileMap.get(m.userId);
            return {
                _id: m._id,
                workspaceId: m.workspaceId,
                userId: m.userId,
                role: m.role,
                joinedAt: m.joinedAt,
                profile: u ? {
                    firstName: u.firstName,
                    lastName: u.lastName,
                    email: canSeeEmails ? (u.emailAddresses?.[0]?.emailAddress || null) : null,
                    imageUrl: u.imageUrl,
                } : null,
            };
        });
        return NextResponse.json({ success: true, members }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/workspace/members error:', error);
        return serverError('Could not load members');
    }
}

/**
 * POST used to add any user id straight into the workspace, with no consent
 * from that person. People now join only by accepting an invite
 * (/api/v1/workspace/invite → /api/v1/workspace/invite/accept).
 */
export async function POST(req) {
    const { error } = requireUser(req);
    if (error) return error;
    return NextResponse.json({
        success: false,
        code: 'use_invite',
        message: 'Members join by accepting an invite. Send one from the Members page instead.',
    }, { status: 403 });
}

export async function PATCH(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        const body = await readBody(req);
        if (!body) return badRequest('Invalid JSON body');
        const { workspace_id, targetUserId, role } = body;
        if (!workspace_id || !targetUserId || !role) return badRequest('Missing fields');
        if (!isObjectId(String(workspace_id))) return badRequest('Invalid workspace_id');
        if (!ROLES.includes(role)) return badRequest('Invalid role');

        await connectDB();
        if (!(await isAdmin(workspace_id, userId))) return forbidden('Forbidden — admin only');

        const ws = await workspaceModel.findById(workspace_id, { ownerUserId: 1 }).lean();
        if (!ws) return NextResponse.json({ success: false, message: 'Workspace not found' }, { status: 404 });

        // The owner always stays admin.
        if (String(targetUserId) === ws.ownerUserId && role !== 'admin') {
            return forbidden("The workspace owner's role can't be changed");
        }

        // Promoting someone to admin requires the multipleAdmins plan flag
        // (Business+) — gated against the workspace owner's plan.
        if (role === 'admin') {
            const ownerPlan = await resolveUserPlan(ws.ownerUserId);
            if (!ownerPlan.multipleAdmins && String(targetUserId) !== ws.ownerUserId) {
                return multipleAdminsDenied(ownerPlan);
            }
        }

        const updated = await workspaceMemberModel.findOneAndUpdate(
            { workspaceId: workspace_id, userId: String(targetUserId) },
            { role },
            { new: true }
        );
        if (!updated) return NextResponse.json({ success: false, message: 'Member not found' }, { status: 404 });
        return NextResponse.json({ success: true, member: updated }, { status: 200 });
    } catch (error) {
        console.error('PATCH /api/v1/workspace/members error:', error);
        return serverError('Could not update member');
    }
}

export async function DELETE(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        const body = await readBody(req);
        if (!body) return badRequest('Invalid JSON body');
        const { workspace_id, targetUserId } = body;
        if (!workspace_id || !targetUserId) return badRequest('Missing fields');
        if (!isObjectId(String(workspace_id))) return badRequest('Invalid workspace_id');

        await connectDB();
        if (!(await isAdmin(workspace_id, userId))) return forbidden('Forbidden — admin only');

        const ws = await workspaceModel.findById(workspace_id, { ownerUserId: 1 }).lean();
        if (!ws) return NextResponse.json({ success: false, message: 'Workspace not found' }, { status: 404 });
        if (String(targetUserId) === ws.ownerUserId) {
            return forbidden("The workspace owner can't be removed");
        }

        // Don't let the last admin delete themselves out.
        if (userId === String(targetUserId)) {
            const adminCount = await workspaceMemberModel.countDocuments({ workspaceId: workspace_id, role: 'admin' });
            if (adminCount <= 1) return badRequest('Cannot remove the last admin');
        }
        await workspaceMemberModel.deleteOne({ workspaceId: workspace_id, userId: String(targetUserId) });
        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error('DELETE /api/v1/workspace/members error:', error);
        return serverError('Could not remove member');
    }
}
