import { NextResponse } from "next/server";
import { isWorkspaceAdmin } from "@/lib/permissions";
import crypto from "crypto";
import { clerkClient } from "@clerk/nextjs/server";
import connectDB from "@/lib/connnectDB";
import workspaceModel from "@/lib/workspaceModel";
import workspaceMemberModel from "@/lib/workspaceMemberModel";
import workspaceInvitationModel from "@/lib/workspaceInvitationModel";
import sendEmail from "@/lib/sendEmail";
import { resolveUserPlan } from "@/lib/planLimits";
import { requireUser } from "@/lib/auth";
import { badRequest, escapeHtml, isObjectId, serverError } from "@/lib/requestGuards";
import { SITE_URL } from '@/lib/siteUrl';

/**
 * Caller = signed-in user (Clerk cookie / Bearer). Body/query `user_id` is
 * accepted for old clients but ignored.
 *
 * POST   { workspace_id, email, role? }   create invite (admin only)
 * GET    ?workspace_id=...               list pending invites (admin only)
 * DELETE { workspace_id, invite_id }     revoke invite (admin only)
 */

const ROLES = ['admin', 'host', 'cohost', 'member', 'guest'];
const INVITE_TTL_DAYS = 7;

// Effective admin: extra admins stop counting when the owner's plan drops
// below Business (see lib/permissions.js effectiveMembership).
async function isAdmin(workspaceId, userId) {
    if (!isObjectId(String(workspaceId || ''))) return false;
    return isWorkspaceAdmin(String(workspaceId), userId);
}

async function findClerkUserByEmail(email) {
    try {
        const { data } = await (await clerkClient()).users.getUserList({
            emailAddress: [email],
            limit: 1,
        });
        return data?.[0] || null;
    } catch {
        return null;
    }
}

function buildInviteEmail({ workspaceName: rawWorkspaceName, inviterName: rawInviterName, role: rawRole, acceptUrl: rawAcceptUrl }) {
    // Plain-text body uses the raw values; the HTML body gets escaped copies.
    const text = buildInviteText({ workspaceName: rawWorkspaceName, inviterName: rawInviterName, role: rawRole, acceptUrl: rawAcceptUrl });
    const workspaceName = escapeHtml(rawWorkspaceName);
    const inviterName = rawInviterName ? escapeHtml(rawInviterName) : '';
    const role = escapeHtml(rawRole);
    const acceptUrl = escapeHtml(rawAcceptUrl);
    const html = buildInviteHtml({ workspaceName, inviterName, role, acceptUrl });
    return { text, html };
}

function buildInviteText({ workspaceName, inviterName, role, acceptUrl }) {
    return `Hello,

${inviterName || 'A teammate'} has invited you to join the workspace "${workspaceName}" on Singalong as a ${role}.

Accept your invitation here:
${acceptUrl}

If you don't have a Singalong account yet, you'll be prompted to sign up first — use this same email address so the invite can attach to your account.

This invitation expires in ${INVITE_TTL_DAYS} days.

Be blessed,
The Singalong team
`;
}

function buildInviteHtml({ workspaceName, inviterName, role, acceptUrl }) {
    return `
        <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1A1A1A">
            <h2 style="color:#5A2D82;margin:0 0 12px">You're invited to ${workspaceName}</h2>
            <p>${inviterName || 'A teammate'} has invited you to join the <strong>${workspaceName}</strong> workspace on Singalong as a <strong>${role}</strong>.</p>
            <p style="margin:24px 0">
                <a href="${acceptUrl}"
                   style="background:linear-gradient(90deg,#5A2D82,#D4AF37);color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;display:inline-block;font-weight:600">
                    Accept invitation
                </a>
            </p>
            <p style="font-size:13px;color:#555">
                Or paste this link into your browser:<br/>
                <a href="${acceptUrl}" style="color:#5A2D82;word-break:break-all">${acceptUrl}</a>
            </p>
            <p style="font-size:12px;color:#888;margin-top:24px">
                If you don't have a Singalong account yet, you'll be prompted to sign up — use this same email so the invite attaches to your account. This invitation expires in ${INVITE_TTL_DAYS} days.
            </p>
        </div>
    `;
}

export async function POST(req) {
    try {
        const { userId: user_id, error } = requireUser(req);
        if (error) return error;
        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
        }
        const { workspace_id, email, role = 'member' } = body || {};
        if (!workspace_id || !email) {
            return badRequest('workspace_id and email required');
        }
        if (!isObjectId(String(workspace_id))) return badRequest('Invalid workspace_id');
        await connectDB();
        const cleanEmail = String(email).trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return NextResponse.json({ success: false, message: 'Invalid email' }, { status: 400 });
        }
        if (!(await isAdmin(workspace_id, user_id))) {
            return NextResponse.json({ success: false, message: 'Forbidden — admin only' }, { status: 403 });
        }
        const safeRole = ROLES.includes(role) ? role : 'member';

        const workspace = await workspaceModel.findById(workspace_id).lean();
        if (!workspace) {
            return NextResponse.json({ success: false, message: 'Workspace not found' }, { status: 404 });
        }

        // Plan gate (member management is Pro+). Bill against the workspace
        // OWNER's plan — even a Pro admin can't invite into a workspace
        // owned by a free user, since the owner is the one paying.
        const ownerPlan = await resolveUserPlan(workspace.ownerUserId);
        if (!ownerPlan.memberManagement) {
            return NextResponse.json({
                success: false,
                code: 'plan_member_management',
                message: `Member invites are available on Professional and above. This workspace is on the ${ownerPlan.title} plan.`,
            }, { status: 402 });
        }

        // Promotion to admin requires multipleAdmins (Business+). The
        // workspace creator's seat counts as "the one admin" for Starter/Pro.
        if (safeRole === 'admin' && !ownerPlan.multipleAdmins) {
            return NextResponse.json({
                success: false,
                code: 'plan_multiple_admins',
                message: `Multiple admins are available on Business and above. Your ${ownerPlan.title} plan supports one admin.`,
            }, { status: 402 });
        }

        // If a Clerk user with that email already exists AND is already a member → short-circuit.
        const existingClerk = await findClerkUserByEmail(cleanEmail);
        if (existingClerk) {
            const already = await workspaceMemberModel.findOne({
                workspaceId: workspace_id,
                userId: existingClerk.id,
            }).lean();
            if (already) {
                return NextResponse.json({
                    success: false,
                    message: 'That user is already a member of this workspace',
                }, { status: 409 });
            }
        }

        // Reuse a pending invite if one exists; otherwise create new.
        const existingInvite = await workspaceInvitationModel.findOne({
            workspaceId: workspace_id,
            email: cleanEmail,
            status: 'pending',
        });

        const token = existingInvite?.token || crypto.randomBytes(24).toString('hex');
        const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);

        let invite;
        if (existingInvite) {
            existingInvite.role = safeRole;
            existingInvite.expiresAt = expiresAt;
            existingInvite.invitedByUserId = user_id;
            await existingInvite.save();
            invite = existingInvite;
        } else {
            invite = await workspaceInvitationModel.create({
                workspaceId: workspace_id,
                email: cleanEmail,
                role: safeRole,
                token,
                invitedByUserId: user_id,
                expiresAt,
            });
        }

        const inviter = await (await clerkClient()).users.getUser(user_id).catch(() => null);
        const inviterName = inviter
            ? `${inviter.firstName || ''} ${inviter.lastName || ''}`.trim() || inviter.emailAddresses?.[0]?.emailAddress
            : null;

        const baseUrl = SITE_URL;
        const acceptUrl = `${baseUrl}/workspace/invite/${token}`;
        const { text, html } = buildInviteEmail({
            workspaceName: workspace.name,
            inviterName,
            role: safeRole,
            acceptUrl,
        });

        try {
            // Subject is a header, not HTML — just strip control chars.
            const subjectName = String(workspace.name || '').replace(/[\r\n\t]+/g, ' ').slice(0, 80);
            await sendEmail(cleanEmail, `You're invited to ${subjectName} on Singalong`, text, html);
        } catch (mailErr) {
            console.error('Invite email failed:', mailErr);
            // Keep the invite row — admin can resend or copy the link.
            return NextResponse.json({
                success: true,
                invite,
                acceptUrl,
                emailSent: false,
                message: 'Invite created but email failed. Share the link manually.',
            }, { status: 201 });
        }

        return NextResponse.json({
            success: true,
            invite,
            acceptUrl,
            emailSent: true,
        }, { status: 201 });
    } catch (error) {
        console.error('POST /api/v1/workspace/invite error:', error);
        return serverError('Could not create invite');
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
        if (!(await isAdmin(workspaceId, userId))) {
            return NextResponse.json({ success: false, message: 'Forbidden — admin only' }, { status: 403 });
        }
        const now = new Date();
        // Lazy-expire stale pending invites.
        await workspaceInvitationModel.updateMany(
            { workspaceId, status: 'pending', expiresAt: { $lt: now } },
            { status: 'expired' }
        );
        const invites = await workspaceInvitationModel
            .find({ workspaceId, status: 'pending' })
            .sort({ createdAt: -1 })
            .lean();
        return NextResponse.json({ success: true, invites }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/workspace/invite error:', error);
        return serverError('Could not load invites');
    }
}

export async function DELETE(req) {
    try {
        const { userId: user_id, error } = requireUser(req);
        if (error) return error;
        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
        }
        const { workspace_id, invite_id } = body || {};
        if (!workspace_id || !invite_id) {
            return badRequest('workspace_id and invite_id required');
        }
        if (!isObjectId(String(workspace_id)) || !isObjectId(String(invite_id))) return badRequest('Invalid id');
        await connectDB();
        if (!(await isAdmin(workspace_id, user_id))) {
            return NextResponse.json({ success: false, message: 'Forbidden — admin only' }, { status: 403 });
        }
        await workspaceInvitationModel.findOneAndUpdate(
            { _id: invite_id, workspaceId: workspace_id, status: 'pending' },
            { status: 'revoked' }
        );
        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error('DELETE /api/v1/workspace/invite error:', error);
        return serverError('Could not revoke invite');
    }
}
