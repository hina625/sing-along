import { NextResponse } from "next/server";
import { isWorkspaceAdmin } from "@/lib/permissions";
import connectDB from "@/lib/connnectDB";
import workspaceModel from "@/lib/workspaceModel";
import workspaceMemberModel from "@/lib/workspaceMemberModel";
import roomModel from "@/lib/roomModel";
import recordingModel from "@/lib/recordingModel";
import prayerRequestModel from "@/lib/prayerRequestModel";
import donationModel from "@/lib/donationModel";
import { mergeWithDefaults } from "@/lib/rolePermissions";
import { canCreateWorkspace, resolveUserPlan } from "@/lib/planLimits";
import { requireUser } from "@/lib/auth";
import { badRequest, isObjectId, serverError } from "@/lib/requestGuards";

const VALID_MODES = ['worship', 'business', 'community', 'hybrid'];

function makeSlug(name) {
    return (name || 'workspace')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'workspace';
}

async function uniqueSlug(base) {
    let slug = base;
    let n = 0;
    // Add a numeric suffix until we find a free slug.
    while (await workspaceModel.findOne({ slug })) {
        n += 1;
        slug = `${base}-${n}`;
        if (n > 200) {
            slug = `${base}-${Date.now()}`;
            break;
        }
    }
    return slug;
}

/**
 * All methods require a signed-in caller (Clerk cookie or Bearer). Any
 * `user_id` in the query/body is accepted for old clients but ignored.
 *
 * GET /api/v1/workspace
 *   List all workspaces the caller belongs to (via WorkspaceMember).
 *
 * POST { name, mode?, branding? }
 *   Create a new workspace and auto-add the caller as admin.
 *
 * PATCH { id, name?, mode?, branding? }
 *   Update workspace (admin only).
 */
export async function GET(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        await connectDB();
        const memberships = await workspaceMemberModel.find({ userId }).lean();
        if (memberships.length === 0) {
            return NextResponse.json({ success: true, workspaces: [] }, { status: 200 });
        }
        const ids = memberships.map((m) => m.workspaceId);
        const workspaces = await workspaceModel.find({ _id: { $in: ids } }).lean();
        // Decorate with the user's role + the role-permission matrix so the client
        // can gate UI without a second round-trip per workspace.
        const roleMap = new Map(memberships.map((m) => [String(m.workspaceId), m.role]));

        // Resolve each unique owner's plan flags once. Returned as a compact
        // object (memberManagement, customRoles, multipleAdmins, mediaLibrary, …)
        // so the client can lock Invite/Manage-roles buttons against the actual
        // billing plan rather than the viewer's plan.
        const uniqueOwners = [...new Set(workspaces.map((w) => w.ownerUserId).filter(Boolean))];
        const ownerPlanByUserId = new Map();
        await Promise.all(uniqueOwners.map(async (uid) => {
            const p = await resolveUserPlan(uid);
            ownerPlanByUserId.set(uid, {
                title: p.title,
                memberManagement: !!p.memberManagement,
                customRoles: !!p.customRoles,
                multipleAdmins: !!p.multipleAdmins,
                mediaLibrary: !!p.mediaLibrary,
                customBranding: !!p.customBranding,
                canRecord: !!p.canRecord,
                analytics: !!p.analytics,
                donations: !!p.donations,
            });
        }));

        const decorated = workspaces.map((w) => ({
            ...w,
            myRole: roleMap.get(String(w._id)) || 'member',
            rolePermissions: mergeWithDefaults(w.rolePermissions),
            ownerPlan: ownerPlanByUserId.get(w.ownerUserId) || null,
        }));
        return NextResponse.json({ success: true, workspaces: decorated }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/workspace error:', error);
        return serverError('Could not load workspaces');
    }
}

/**
 * Keep only valid branding fields: https logo URL, #rrggbb colours.
 * Returns undefined when nothing usable was sent.
 */
function cleanBranding(branding) {
    if (!branding || typeof branding !== 'object' || Array.isArray(branding)) return undefined;
    const out = {};
    const hex = /^#[0-9a-f]{6}$/i;
    if (typeof branding.primaryColor === 'string' && hex.test(branding.primaryColor)) out.primaryColor = branding.primaryColor;
    if (typeof branding.accentColor === 'string' && hex.test(branding.accentColor)) out.accentColor = branding.accentColor;
    if (branding.logoUrl === null || branding.logoUrl === '') out.logoUrl = null;
    else if (typeof branding.logoUrl === 'string') {
        try {
            const u = new URL(branding.logoUrl);
            if (u.protocol === 'https:' && branding.logoUrl.length <= 500) out.logoUrl = u.toString();
        } catch { /* not a URL */ }
    }
    return Object.keys(out).length ? out : undefined;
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
        const { name, mode = 'worship', branding } = body || {};
        if (typeof name !== 'string' || !name.trim()) {
            return badRequest('name is required');
        }
        await connectDB();

        // Plan gate: enforce maxWorkspaces. Free/Pro/Business get one; Enterprise = unlimited.
        const guard = await canCreateWorkspace(user_id);
        if (!guard.allowed) {
            return NextResponse.json(
                { success: false, message: guard.reason, code: 'plan_workspace_limit' },
                { status: 402 }
            );
        }

        const safeMode = VALID_MODES.includes(mode) ? mode : 'worship';
        const slug = await uniqueSlug(makeSlug(name));

        // Detect first-workspace before we create.
        const memberCount = await workspaceMemberModel.countDocuments({ userId: user_id });
        const isFirst = memberCount === 0;

        const ws = await workspaceModel.create({
            name: name.trim().slice(0, 80),
            slug,
            mode: safeMode,
            ownerUserId: user_id,
            // Custom branding is a Professional+ feature; the creator owns it.
            branding: (await resolveUserPlan(user_id)).customBranding ? cleanBranding(branding) : undefined,
        });

        await workspaceMemberModel.create({
            workspaceId: ws._id,
            userId: user_id,
            role: 'admin',
        });

        // Lazy migration: claim the user's orphan data for this first workspace
        // so the dashboard isn't empty after onboarding.
        let backfill = null;
        if (isFirst) {
            const [r1, r2, r3, r4] = await Promise.all([
                roomModel.updateMany(
                    { user_id, $or: [{ workspaceId: null }, { workspaceId: { $exists: false } }] },
                    { workspaceId: ws._id }
                ),
                recordingModel.updateMany(
                    { hostUserId: user_id, $or: [{ workspaceId: null }, { workspaceId: { $exists: false } }] },
                    { workspaceId: ws._id }
                ),
                // Gifts received in the user's own rooms (NOT gifts the user gave).
                donationModel.updateMany(
                    { hostUserId: user_id, $or: [{ workspaceId: null }, { workspaceId: { $exists: false } }] },
                    { workspaceId: ws._id }
                ),
                // Prayer requests don't carry the host id directly; resolve via the user's rooms.
                (async () => {
                    const rooms = await roomModel.find({ user_id }, { room_id: 1 }).lean();
                    const roomIds = rooms.map((r) => r.room_id);
                    if (roomIds.length === 0) return { modifiedCount: 0 };
                    return prayerRequestModel.updateMany(
                        { roomId: { $in: roomIds }, $or: [{ workspaceId: null }, { workspaceId: { $exists: false } }] },
                        { workspaceId: ws._id }
                    );
                })(),
            ]);
            backfill = {
                rooms: r1.modifiedCount || 0,
                recordings: r2.modifiedCount || 0,
                donations: r3.modifiedCount || 0,
                prayerRequests: r4.modifiedCount || 0,
            };
        }

        return NextResponse.json({ success: true, workspace: ws, backfill }, { status: 201 });
    } catch (error) {
        console.error('POST /api/v1/workspace error:', error);
        return serverError('Could not create workspace');
    }
}

export async function PATCH(req) {
    try {
        const { userId: user_id, error } = requireUser(req);
        if (error) return error;
        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
        }
        const { id, name, mode, branding } = body || {};
        if (!id) return badRequest('id is required');
        if (!isObjectId(String(id))) return badRequest('Invalid id');
        await connectDB();
        // Authorize: user must be admin of the workspace.
        if (!(await isWorkspaceAdmin(String(id), user_id))) {
            return NextResponse.json({ success: false, message: 'Forbidden — admin only' }, { status: 403 });
        }
        const update = {};
        if (typeof name === 'string' && name.trim()) update.name = name.trim().slice(0, 80);
        if (mode && VALID_MODES.includes(mode)) update.mode = mode;
        const cleaned = cleanBranding(branding);
        if (cleaned) {
            // Custom branding follows the workspace OWNER's plan.
            const ws = await workspaceModel.findById(id, { ownerUserId: 1, branding: 1 }).lean();
            const ownerPlan = await resolveUserPlan(ws?.ownerUserId);
            if (!ownerPlan.customBranding) {
                return NextResponse.json(
                    { success: false, code: 'plan_custom_branding', message: `Custom branding isn't included in the ${ownerPlan.title} plan. Upgrade to Professional to use it.` },
                    { status: 402 }
                );
            }
            const current = ws?.branding || {};
            update.branding = {
                logoUrl: current.logoUrl ?? null,
                primaryColor: current.primaryColor || '#5A2D82',
                accentColor: current.accentColor || '#D4AF37',
                ...cleaned,
            };
        }

        const updated = await workspaceModel.findByIdAndUpdate(id, update, { new: true });
        return NextResponse.json({ success: true, workspace: updated }, { status: 200 });
    } catch (error) {
        console.error('PATCH /api/v1/workspace error:', error);
        return serverError('Could not update workspace');
    }
}
