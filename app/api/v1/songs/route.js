import { NextResponse } from "next/server";
import cloudinary from "cloudinary";
import connectDB from "@/lib/connnectDB";
import songModel from "@/lib/songModel";
import workspaceModel from "@/lib/workspaceModel";
import { requirePermission } from "@/lib/permissions";
import { requireUser, requireMember } from "@/lib/auth";
import { badRequest, isObjectId, serverError } from "@/lib/requestGuards";
import { resolveUserPlan, canUpload } from "@/lib/planLimits";

cloudinary.v2.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
});

const MAX_BYTES = 50 * 1024 * 1024; // 50 MB — songs run larger than chat files

/**
 * GET /api/v1/songs?workspace_id=...   (members with songs:view)
 *   Lists the workspace's song library (newest first).
 *
 * POST  multipart: file=<File>, workspace_id, title, artist?   (uploader = signed-in caller)
 *   Uploads a song to Cloudinary under singalong_songs/<workspaceId>/.
 *   Admin or host of the workspace only.
 *
 * DELETE { id }   (caller = signed-in user; needs songs:manage)
 *   Removes a song (admin/host only). Best-effort Cloudinary destroy.
 */

export async function GET(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        const { searchParams } = new URL(req.url);
        const workspaceId = searchParams.get('workspace_id');
        const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '200', 10) || 200, 1), 500);
        if (!workspaceId) return badRequest('workspace_id is required');
        if (!isObjectId(workspaceId)) return badRequest('Invalid workspace_id');
        await connectDB();
        const denied = await requireMember(workspaceId, userId, 'songs', 'view');
        if (denied) return denied;
        // The library is a Professional+ feature of the workspace OWNER's plan;
        // after a lapse the songs are kept (and can be deleted) but not served.
        const owner = await workspaceModel.findById(workspaceId, { ownerUserId: 1 }).lean();
        const ownerPlan = await resolveUserPlan(owner?.ownerUserId);
        if (!ownerPlan.mediaLibrary) {
            return NextResponse.json({
                success: true,
                songs: [],
                locked: true,
                code: 'plan_media_library',
                message: `The Media Library is available on Professional and above. This workspace is on the ${ownerPlan.title} plan.`,
            }, { status: 200 });
        }
        const songs = await songModel
            .find({ workspaceId })
            .sort({ uploadedAt: -1 })
            .limit(limit)
            .lean();
        return NextResponse.json({ success: true, songs }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/songs error:', error);
        return serverError('Could not load songs');
    }
}

export async function POST(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        let form;
        try {
            form = await req.formData();
        } catch {
            return NextResponse.json({ success: false, message: 'Send the file as multipart form data.' }, { status: 400 });
        }
        const file = form.get('file');
        const workspaceId = form.get('workspace_id');
        // uploaderUserId form field is accepted for old clients but ignored.
        const uploaderUserId = userId;
        const title = (form.get('title') || '').toString().trim();
        const artist = (form.get('artist') || '').toString().trim();
        const durationSec = form.get('durationSec') ? Number(form.get('durationSec')) : null;

        if (!file || typeof file === 'string') {
            return NextResponse.json({ success: false, message: 'file is required' }, { status: 400 });
        }
        if (!workspaceId || !title) {
            return NextResponse.json({ success: false, message: 'workspace_id and title required' }, { status: 400 });
        }
        if (!isObjectId(String(workspaceId))) return badRequest('Invalid workspace_id');
        if (file.type && !/^(audio|video)\//.test(file.type)) {
            return badRequest('Only audio files can be uploaded to the song library');
        }
        if (file.size > MAX_BYTES) {
            return NextResponse.json({ success: false, message: 'File exceeds 50 MB limit' }, { status: 413 });
        }

        await connectDB();
        const denied = await requirePermission({
            workspaceId, userId: uploaderUserId, resource: 'songs', action: 'manage',
        });
        if (denied) return denied;

        // Plan gates are billed against the WORKSPACE OWNER (the entity paying),
        // not the uploader. A Pro admin invited into a Free workspace must not
        // be able to upload songs (Free has no media library); conversely a
        // Free user invited into a Pro workspace SHOULD be able to upload.
        const ws = await workspaceModel.findById(workspaceId, { ownerUserId: 1 }).lean();
        if (!ws) {
            return NextResponse.json({ success: false, message: 'Workspace not found' }, { status: 404 });
        }
        const ownerPlan = await resolveUserPlan(ws.ownerUserId);
        if (!ownerPlan.mediaLibrary) {
            return NextResponse.json(
                { success: false, message: `The Media Library is available on Professional and above. This workspace is on the ${ownerPlan.title} plan.`, code: 'plan_media_library' },
                { status: 402 }
            );
        }

        // Storage cap — billed to the owner so teammate uploads count.
        const storageGuard = await canUpload(ws.ownerUserId, file.size);
        if (!storageGuard.allowed) {
            return NextResponse.json(
                { success: false, message: storageGuard.reason, code: 'plan_storage_full' },
                { status: 402 }
            );
        }

        const buf = Buffer.from(await file.arrayBuffer());
        const mime = file.type || 'audio/mpeg';
        const folderSafe = String(workspaceId).replace(/[^a-zA-Z0-9_-]/g, '');

        const uploadResult = await new Promise((resolve, reject) => {
            const stream = cloudinary.v2.uploader.upload_stream(
                {
                    folder: `singalong_songs/${folderSafe}`,
                    resource_type: 'video', // Cloudinary uses 'video' bucket for audio too
                    use_filename: true,
                    unique_filename: true,
                    overwrite: false,
                },
                (err, result) => (err ? reject(err) : resolve(result))
            );
            stream.end(buf);
        });

        const created = await songModel.create({
            workspaceId,
            uploaderUserId,
            title: title.slice(0, 200),
            artist: artist.slice(0, 200),
            fileUrl: uploadResult.secure_url,
            publicId: uploadResult.public_id,
            // Cloudinary returns duration on the upload result for audio/video.
            durationSec: Number.isFinite(uploadResult.duration) ? uploadResult.duration : durationSec,
            fileSize: uploadResult.bytes,
            mimeType: mime,
        });

        return NextResponse.json({ success: true, song: created }, { status: 201 });
    } catch (error) {
        console.error('POST /api/v1/songs error:', error);
        return serverError('Upload failed. Please try again.');
    }
}

export async function DELETE(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;
        let body;
        try {
            body = await req.json();
        } catch {
            return badRequest('Invalid JSON body');
        }
        // callerUserId is accepted for old clients but ignored.
        const { id } = body || {};
        if (!id) return badRequest('id is required');
        if (!isObjectId(String(id))) return badRequest('Invalid id');
        await connectDB();
        const song = await songModel.findById(id).lean();
        if (!song) return NextResponse.json({ success: false, message: 'Song not found' }, { status: 404 });
        const denied = await requirePermission({
            workspaceId: String(song.workspaceId), userId, resource: 'songs', action: 'manage',
        });
        if (denied) return denied;
        // Best-effort Cloudinary destroy — don't fail the API if it errors.
        if (song.publicId) {
            try {
                await cloudinary.v2.uploader.destroy(song.publicId, { resource_type: 'video' });
            } catch (e) {
                console.error('Cloudinary destroy failed (non-fatal):', e?.message);
            }
        }
        await songModel.findByIdAndDelete(id);
        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        console.error('DELETE /api/v1/songs error:', error);
        return serverError('Could not delete song');
    }
}
