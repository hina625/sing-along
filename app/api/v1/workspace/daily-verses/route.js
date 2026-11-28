import { NextResponse } from "next/server";
import connectDB from "@/lib/connnectDB";
import workspaceModel from "@/lib/workspaceModel";
import workspaceMemberModel from "@/lib/workspaceMemberModel";
import workspaceDailyVerseModel from "@/lib/workspaceDailyVerseModel";
import { canForRole } from "@/lib/rolePermissions";
import { requireUser } from "@/lib/auth";
import { badRequest, isObjectId, serverError } from "@/lib/requestGuards";
import { parseReference, verifyReferenceExists } from "@/lib/bibleBooks";

/**
 * Workspace-owned daily verse pool.
 *
 * Caller = signed-in user (Clerk cookie / Bearer); `user_id` params are
 * accepted for old clients but ignored.
 *
 * GET    ?workspace_id=...                   → list all verses (members can read)
 * POST   { workspace_id, reference, note? }  → add (dailyVerses:manage / owner)
 * PATCH  { id, workspace_id, reference?, note?, position? } → edit
 * DELETE ?id=...&workspace_id=...            → remove
 *
 * References must name a real book ("John 3:16", "Psalm 23:1-4", "1 Cor 13")
 * and, when bible-api.com is reachable, resolve to an existing passage.
 *
 * "Owner" check: user is the workspace.ownerUserId OR has role 'admin'.
 * Members and below get read-only.
 */

const INVALID_REF_MESSAGE = 'Invalid reference. Use formats like "John 3:16" or "Psalm 23:1-4".';

/** Returns the normalized reference string, or null if it is not a real passage. */
async function validateReference(ref) {
    const parsed = parseReference(ref);
    if (!parsed) return null;
    const exists = await verifyReferenceExists(parsed.normalized);
    if (exists === false) return null; // upstream says no such passage
    return parsed.normalized; // true, or null (upstream unreachable → trust local parse)
}

async function authorize(workspaceId, userId, requireWrite = false) {
    if (!workspaceId || !userId) {
        return { ok: false, status: 400, message: 'workspace_id required' };
    }
    if (!isObjectId(String(workspaceId))) {
        return { ok: false, status: 400, message: 'Invalid workspace_id' };
    }
    const ws = await workspaceModel.findById(workspaceId).lean();
    if (!ws) return { ok: false, status: 404, message: 'Workspace not found' };

    const member = await workspaceMemberModel.findOne({ workspaceId, userId }).lean();
    if (!member) return { ok: false, status: 403, message: 'Not a member of this workspace' };

    const isOwner = ws.ownerUserId === userId;
    const action = requireWrite ? 'manage' : 'view';
    const allowed = isOwner || canForRole(ws.rolePermissions, member.role, 'dailyVerses', action);
    if (!allowed) {
        return { ok: false, status: 403, message: `Your role does not allow ${action} on daily verses` };
    }
    return { ok: true, workspace: ws, member, isOwner };
}

export async function GET(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        await connectDB();
        const { searchParams } = new URL(req.url);
        const workspaceId = searchParams.get('workspace_id');

        const auth = await authorize(workspaceId, userId, false);
        if (!auth.ok) {
            return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
        }

        const verses = await workspaceDailyVerseModel
            .find({ workspaceId })
            .sort({ position: 1, createdAt: 1 })
            .lean();

        const canEdit = auth.isOwner
            || canForRole(auth.workspace.rolePermissions, auth.member.role, 'dailyVerses', 'manage');

        return NextResponse.json({ success: true, verses, canEdit }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/workspace/daily-verses error:', error);
        return serverError('Could not load verses');
    }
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
        const { workspace_id, reference, note } = body || {};
        await connectDB();

        const auth = await authorize(workspace_id, user_id, true);
        if (!auth.ok) {
            return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
        }

        const trimmedRef = await validateReference(reference);
        if (!trimmedRef) return badRequest(INVALID_REF_MESSAGE);

        // Don't allow exact-duplicate references in the same workspace pool.
        const existing = await workspaceDailyVerseModel.findOne({
            workspaceId: workspace_id,
            reference: trimmedRef,
        }).lean();
        if (existing) {
            return NextResponse.json({
                success: false,
                message: 'That verse is already in the rotation.',
            }, { status: 409 });
        }

        // Append at the end by giving it max(position) + 1.
        const last = await workspaceDailyVerseModel
            .findOne({ workspaceId: workspace_id })
            .sort({ position: -1 })
            .lean();
        const position = last ? (last.position || 0) + 1 : 0;

        const doc = await workspaceDailyVerseModel.create({
            workspaceId: workspace_id,
            reference: trimmedRef,
            note: typeof note === 'string' && note.trim() ? note.trim().slice(0, 240) : null,
            addedByUserId: user_id,
            position,
        });

        return NextResponse.json({ success: true, verse: doc }, { status: 201 });
    } catch (error) {
        console.error('POST /api/v1/workspace/daily-verses error:', error);
        return serverError('Could not add verse');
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
        const { id, workspace_id, reference, note, position } = body || {};

        if (!id) return badRequest('id required');
        if (!isObjectId(String(id))) return badRequest('Invalid id');
        await connectDB();
        const auth = await authorize(workspace_id, user_id, true);
        if (!auth.ok) {
            return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
        }

        const update = {};
        if (typeof reference === 'string') {
            const normalized = await validateReference(reference);
            if (!normalized) return badRequest(INVALID_REF_MESSAGE);
            update.reference = normalized;
        }
        if (note !== undefined) {
            update.note = typeof note === 'string' && note.trim() ? note.trim().slice(0, 240) : null;
        }
        if (typeof position === 'number' && Number.isFinite(position)) {
            update.position = Math.max(0, Math.floor(position));
        }

        const updated = await workspaceDailyVerseModel.findOneAndUpdate(
            { _id: id, workspaceId: workspace_id },
            update,
            { new: true }
        );
        if (!updated) {
            return NextResponse.json({ success: false, message: 'Verse not found' }, { status: 404 });
        }
        return NextResponse.json({ success: true, verse: updated }, { status: 200 });
    } catch (error) {
        console.error('PATCH /api/v1/workspace/daily-verses error:', error);
        return serverError('Could not update verse');
    }
}

export async function DELETE(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        const { searchParams } = new URL(req.url);
        const id = searchParams.get('id');
        const workspaceId = searchParams.get('workspace_id');

        if (!id) return badRequest('id required');
        if (!isObjectId(id)) return badRequest('Invalid id');
        await connectDB();
        const auth = await authorize(workspaceId, userId, true);
        if (!auth.ok) {
            return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
        }

        const deleted = await workspaceDailyVerseModel.findOneAndDelete({
            _id: id,
            workspaceId,
        });
        if (!deleted) {
            return NextResponse.json({ success: false, message: 'Verse not found' }, { status: 404 });
        }
        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error('DELETE /api/v1/workspace/daily-verses error:', error);
        return serverError('Could not delete verse');
    }
}
