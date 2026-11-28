import { NextResponse } from "next/server";
import connectDB from "@/lib/connnectDB";
import workspaceModel from "@/lib/workspaceModel";
import workspaceMemberModel from "@/lib/workspaceMemberModel";
import { requireUser } from "@/lib/auth";
import { serverError } from "@/lib/requestGuards";

/**
 * POST /api/v1/workspace/ensure-default
 * Body: { firstName?, mode? }   (auth required; body user_id is ignored)
 *
 * Idempotently makes sure the user has at least one workspace + membership.
 * Used by the migration path: existing users get a default Worship workspace
 * the first time they hit any workspace-aware endpoint.
 *
 * Returns: { workspace, created: boolean }
 */
export async function POST(req) {
    try {
        const { userId: user_id, error } = requireUser(req);
        if (error) return error;
        let body = {};
        try {
            body = (await req.json()) || {};
        } catch {
            body = {};
        }
        const mode = body.mode || 'worship';
        const firstName = typeof body.firstName === 'string' ? body.firstName.trim().slice(0, 40) : '';
        await connectDB();

        // Already have a workspace? Return the most recent one.
        const existing = await workspaceMemberModel
            .findOne({ userId: user_id })
            .sort({ joinedAt: -1 })
            .lean();
        if (existing) {
            const ws = await workspaceModel.findById(existing.workspaceId).lean();
            return NextResponse.json({ success: true, workspace: ws, created: false }, { status: 200 });
        }

        // None — create the default.
        const baseName = firstName ? `${firstName}'s Worship` : 'My Worship Space';
        const slugBase = (baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'worship') + `-${user_id.slice(-6)}`;

        const ws = await workspaceModel.create({
            name: baseName,
            slug: slugBase,
            mode: ['worship', 'business', 'community', 'hybrid'].includes(mode) ? mode : 'worship',
            ownerUserId: user_id,
        });

        await workspaceMemberModel.create({
            workspaceId: ws._id,
            userId: user_id,
            role: 'admin',
        });

        return NextResponse.json({ success: true, workspace: ws, created: true }, { status: 201 });
    } catch (error) {
        console.error('POST /api/v1/workspace/ensure-default error:', error);
        return serverError('Could not set up your workspace');
    }
}
