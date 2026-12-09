import { NextResponse } from "next/server";
import { resolveUserPlan } from "@/lib/planLimits";
import { clerkClient } from "@clerk/nextjs/server";
import { getCallerId } from "@/lib/auth";
import { serverError } from "@/lib/requestGuards";
import connectDB from "@/lib/connnectDB";
import workspaceModel from "@/lib/workspaceModel";
import workspaceMemberModel from "@/lib/workspaceMemberModel";
import workspaceInvitationModel from "@/lib/workspaceInvitationModel";

/**
 * GET  ?token=...   public preview of an invite (workspace name, role, invitee email, status)
 * POST { token }    accept invite — must be signed in with the matching email
 */

async function loadInvite(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{16,128}$/i.test(token)) return { error: 'Invitation not found', status: 404 };
    const invite = await workspaceInvitationModel.findOne({ token });
    if (!invite) return { error: 'Invitation not found', status: 404 };
    if (invite.status === 'accepted') return { error: 'This invitation has already been accepted', status: 410 };
    if (invite.status === 'revoked') return { error: 'This invitation was revoked', status: 410 };
    if (invite.expiresAt < new Date()) {
        if (invite.status === 'pending') {
            invite.status = 'expired';
            await invite.save();
        }
        return { error: 'This invitation has expired', status: 410 };
    }
    return { invite };
}

export async function GET(req) {
    try {
        await connectDB();
        const { searchParams } = new URL(req.url);
        const token = searchParams.get('token');
        if (!token) {
            return NextResponse.json({ success: false, message: 'token required' }, { status: 400 });
        }
        const { invite, error, status } = await loadInvite(token);
        if (error) return NextResponse.json({ success: false, message: error }, { status });

        const workspace = await workspaceModel.findById(invite.workspaceId).lean();
        if (!workspace) {
            return NextResponse.json({ success: false, message: 'Workspace no longer exists' }, { status: 404 });
        }

        let inviterName = null;
        try {
            const inviter = await (await clerkClient()).users.getUser(invite.invitedByUserId);
            inviterName = `${inviter.firstName || ''} ${inviter.lastName || ''}`.trim()
                || inviter.emailAddresses?.[0]?.emailAddress
                || null;
        } catch { /* ignore */ }

        return NextResponse.json({
            success: true,
            invite: {
                email: invite.email,
                role: invite.role,
                expiresAt: invite.expiresAt,
            },
            workspace: {
                _id: workspace._id,
                name: workspace.name,
                slug: workspace.slug,
                mode: workspace.mode,
                branding: workspace.branding,
            },
            inviterName,
        }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/workspace/invite/accept error:', error);
        return serverError('Could not load invitation');
    }
}

export async function POST(req) {
    try {
        await connectDB();
        // Identity comes only from the Clerk session: cookie on the web,
        // `Authorization: Bearer <session JWT>` from the mobile app. A body
        // `user_id` is accepted for old clients but ignored.
        let body = {};
        try {
            body = (await req.json()) || {};
        } catch {
            body = {};
        }
        const { token } = body;

        const userId = getCallerId(req);
        if (!userId) {
            return NextResponse.json({ success: false, message: 'Sign in required' }, { status: 401 });
        }
        if (!token) {
            return NextResponse.json({ success: false, message: 'token required' }, { status: 400 });
        }

        const { invite, error, status } = await loadInvite(token);
        if (error) return NextResponse.json({ success: false, message: error }, { status });

        // Email-binding check: the invited address must be one of the caller's
        // VERIFIED Clerk emails (an unverified address anyone can add to their
        // account doesn't prove ownership).
        const user = await (await clerkClient()).users.getUser(userId);
        const userEmails = (user.emailAddresses || [])
            .filter((e) => e?.verification?.status === 'verified')
            .map((e) => String(e.emailAddress || '').toLowerCase());
        if (!userEmails.includes(invite.email.toLowerCase())) {
            return NextResponse.json({
                success: false,
                message: `This invitation was sent to ${invite.email}. Sign in with that email address (verified) to accept.`,
            }, { status: 403 });
        }

        // Idempotent: if already a member, just mark invite accepted and return.
        const existing = await workspaceMemberModel.findOne({
            workspaceId: invite.workspaceId,
            userId,
        });
        if (!existing) {
            // The invite was sent under the owner's plan at the time; joining
            // needs the plan to still include it.
            const owner = await workspaceModel.findById(invite.workspaceId, { ownerUserId: 1 }).lean();
            const ownerPlan = await resolveUserPlan(owner?.ownerUserId);
            if (!ownerPlan.memberManagement || (invite.role === 'admin' && !ownerPlan.multipleAdmins)) {
                return NextResponse.json({
                    success: false,
                    code: 'plan_member_management',
                    message: "This workspace's plan no longer includes adding this member. Ask the workspace owner to upgrade, then accept again.",
                }, { status: 402 });
            }
            await workspaceMemberModel.create({
                workspaceId: invite.workspaceId,
                userId,
                role: invite.role,
            });
        }

        invite.status = 'accepted';
        invite.acceptedByUserId = userId;
        await invite.save();

        const workspace = await workspaceModel.findById(invite.workspaceId).lean();

        return NextResponse.json({
            success: true,
            workspace,
            role: invite.role,
        }, { status: 200 });
    } catch (error) {
        console.error('POST /api/v1/workspace/invite/accept error:', error);
        return serverError('Could not accept invitation');
    }
}
