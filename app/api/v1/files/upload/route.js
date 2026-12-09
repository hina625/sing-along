import storageObjectModel from "@/lib/storageObjectModel";
import { NextResponse } from "next/server";
import cloudinary from "cloudinary";
import crypto from "crypto";
import connectDB from "@/lib/connnectDB";
import roomModel, { HARD_ENDED_REASONS } from "@/lib/roomModel";
import workspaceModel from "@/lib/workspaceModel";
import { chatFolderSegment, signUploadReceipt } from "@/lib/messageModel";
import { canUpload } from "@/lib/planLimits";
import { requireParticipant } from "@/lib/livekitAuth";
import { roomWriteLimit } from "@/lib/requestGuards";

cloudinary.v2.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
});

const MAX_BYTES = 25 * 1024 * 1024; // 25 MB
const ROOM_ID_RE = /^[A-Za-z0-9_-]{1,140}$/;

// MIME allow-list: images (no SVG — it can carry script), PDF, common office
// docs / text, and audio. Everything else is rejected.
const ALLOWED_MIME = new Set([
    'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/heic', 'image/heif',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain', 'text/csv',
    'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/aac',
    'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm', 'audio/flac',
]);

// Cloudinary's resource_type buckets — pick by MIME prefix.
function pickResourceType(mime) {
    if (mime.startsWith('image/')) return 'image';
    if (mime.startsWith('audio/')) return 'video'; // Cloudinary files audio under "video"
    return 'raw'; // PDFs, docs, text
}

/**
 * POST /api/v1/files/upload
 *   multipart/form-data: file=<File>, roomId=<string>
 *
 * Meeting participants may upload (guests included) — proven with
 * `X-LiveKit-Token` for this room (or X-Admit-Key / host session) — but only
 * into a room that exists and hasn't been ended, 10 uploads/10 min per IP+room, only allow-listed types, ≤ 25 MB,
 * and only within the billing entity's storage quota. Uploads to Cloudinary
 * under `singalong_chat/<roomId>/`. Returns the file metadata plus a signed
 * `receipt` the chat POST uses to trust the server-measured byte count.
 */
export async function POST(req) {
    try {
        let form;
        try {
            form = await req.formData();
        } catch {
            return NextResponse.json({ success: false, message: 'Send the file as multipart form data.' }, { status: 400 });
        }
        const file = form.get('file');
        const roomId = (form.get('roomId') || '').toString();

        if (!file || typeof file === 'string') {
            return NextResponse.json({ success: false, message: 'file is required' }, { status: 400 });
        }
        if (!roomId || !ROOM_ID_RE.test(roomId)) {
            return NextResponse.json({ success: false, message: 'A valid roomId is required' }, { status: 400 });
        }
        if (!file.size) {
            return NextResponse.json({ success: false, message: 'The file is empty' }, { status: 400 });
        }
        if (file.size > MAX_BYTES) {
            return NextResponse.json({ success: false, message: 'File exceeds 25 MB limit' }, { status: 413 });
        }
        const mime = (file.type || '').toLowerCase();
        if (!ALLOWED_MIME.has(mime)) {
            return NextResponse.json(
                { success: false, message: 'This file type isn\'t supported. Share images, PDFs, documents, or audio.' },
                { status: 415 }
            );
        }

        // Storage cap is billed to the billing entity for this room:
        //   • room with workspaceId → workspace OWNER
        //   • personal room (no workspaceId) → room host (user_id)
        // We never trust the caller's identity for this — always resolve via the room.
        await connectDB();
        const room = await roomModel.findOne(
            { room_id: roomId },
            { user_id: 1, workspaceId: 1, endedAt: 1, endedReason: 1, cohostIdentities: 1 }
        ).lean();
        if (!room) {
            return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
        }
        const { participant, response } = await requireParticipant(req, roomId, { room });
        if (response) return response;
        const limited = roomWriteLimit(req, { scope: 'upload', roomId, identity: participant.identity, limit: 10, windowMs: 10 * 60_000 });
        if (limited) return limited;
        if (room.endedAt && HARD_ENDED_REASONS.includes(room.endedReason)) {
            return NextResponse.json({ success: false, message: 'This meeting has ended' }, { status: 410 });
        }
        let billingUserId = room.user_id;
        if (room.workspaceId) {
            const ws = await workspaceModel.findById(room.workspaceId, { ownerUserId: 1 }).lean();
            if (ws?.ownerUserId) billingUserId = ws.ownerUserId;
        }
        const storageGuard = await canUpload(billingUserId, file.size);
        if (!storageGuard.allowed) {
            return NextResponse.json(
                { success: false, message: storageGuard.reason, code: 'plan_storage_full' },
                { status: 402 }
            );
        }

        const buf = Buffer.from(await file.arrayBuffer());
        const resourceType = pickResourceType(mime);
        const folderSafe = chatFolderSegment(roomId);

        // upload_stream gets a raw buffer with no filename, so build a sanitized
        // public_id ourselves; for `raw` resources keep the extension in the id
        // so the delivery URL ends in e.g. `.docx`.
        const original = String(file.name || 'file').slice(0, 200);
        const lastDot = original.lastIndexOf('.');
        const base = (lastDot > 0 ? original.slice(0, lastDot) : original)
            .replace(/[^a-zA-Z0-9_-]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 80) || 'file';
        const ext = lastDot > 0 ? original.slice(lastDot + 1).replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 8) : '';
        const rand = crypto.randomBytes(4).toString('hex');
        const publicIdBase = `${base}_${rand}`;
        const publicId = resourceType === 'raw' && ext ? `${publicIdBase}.${ext}` : publicIdBase;

        const uploadResult = await new Promise((resolve, reject) => {
            const stream = cloudinary.v2.uploader.upload_stream(
                {
                    folder: `singalong_chat/${folderSafe}`,
                    resource_type: resourceType,
                    public_id: publicId,
                    filename_override: original,
                    overwrite: false,
                },
                (err, result) => (err ? reject(err) : resolve(result))
            );
            stream.end(buf);
        });

        // Byte count measured here (server-side), not reported by the client.
        const bytes = Number(uploadResult.bytes) || file.size;
        // Counts toward storage now, whether or not it is ever posted.
        await storageObjectModel.create({
            billingUserId,
            kind: 'chat',
            roomId,
            url: uploadResult.secure_url,
            publicId: uploadResult.public_id,
            resourceType: uploadResult.resource_type,
            bytes,
        });
        return NextResponse.json({
            success: true,
            file: {
                url: uploadResult.secure_url,
                publicId: uploadResult.public_id,
                resourceType: uploadResult.resource_type,
                bytes,
                fileName: original || uploadResult.original_filename,
                fileType: mime,
                receipt: signUploadReceipt(uploadResult.secure_url, bytes, roomId),
            },
        }, { status: 201 });
    } catch (error) {
        console.error('POST /api/v1/files/upload error:', error);
        return NextResponse.json({ success: false, message: 'Upload failed. Please try again.' }, { status: 500 });
    }
}

// App Router uses req.formData() directly; no bodyParser config needed.
// Route handlers stream the body so the 25 MB cap is enforced inline above.
