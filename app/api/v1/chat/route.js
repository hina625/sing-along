import storageObjectModel from "@/lib/storageObjectModel";
import { NextResponse } from "next/server";
import cloudinary from "cloudinary";
import connectDB from "@/lib/connnectDB";
import messageModel, { parseChatFileUrl, verifyUploadReceipt } from "@/lib/messageModel";
import roomModel from "@/lib/roomModel";
import { notify } from "@/lib/notify";
import { clerkClient } from "@clerk/nextjs/server";
import { requireParticipant, verifyLiveKitToken, liveKitTokenFromReq, userIdFromIdentity } from "@/lib/livekitAuth";
import { roomWriteLimit, notifyThrottle } from "@/lib/requestGuards";

cloudinary.v2.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
});

/** "First Last" from the Clerk profile, or null. */
async function clerkDisplayName(userId) {
    if (!userId) return null;
    try {
        const u = await (await clerkClient()).users.getUser(userId);
        const n = `${u?.firstName || ''} ${u?.lastName || ''}`.trim() || u?.username || null;
        return n ? n.slice(0, 80) : null;
    } catch {
        return null;
    }
}

/**
 * Sender display name: the verified participant name, else the name in the
 * LiveKit token they joined with (same name live messages show), else the
 * Clerk first/last name for host:/user: identities.
 */
async function resolveSenderName(req, roomId, participant) {
    if (participant.name) return participant.name;
    const claims = await verifyLiveKitToken(liveKitTokenFromReq(req));
    if (claims && claims.room === roomId && claims.name) return claims.name;
    const fromClerk = await clerkDisplayName(participant.userId || userIdFromIdentity(participant.identity));
    return fromClerk || (participant.isHost ? 'Host' : 'Guest');
}

/**
 * GET ?roomId=  chat history. Requires proof of participation (see
 * lib/livekitAuth.js): `X-LiveKit-Token` for this room, an admitted
 * `X-Admit-Key`, the signed-in host, or a workspace member with meetings:view.
 */
export const GET = async (req) => {
    try {
        await connectDB();
        const { searchParams } = new URL(req.url);
        const roomId = searchParams.get('roomId');

        if (!roomId) {
            return NextResponse.json({ success: false, message: "Room ID is required" }, { status: 400 });
        }
        const { response } = await requireParticipant(req, roomId, { allowViewers: true, allowEnded: true });
        if (response) return response;

        // Most recent 100 messages, returned oldest-first.
        const latest = await messageModel.find({ roomId })
            .sort({ timestamp: -1 })
            .limit(100)
            .lean();

        // Older rows stored the placeholder "Host" — show the host's real name.
        const names = new Map();
        for (const m of latest) {
            if (m.senderName !== 'Host') continue;
            const uid = userIdFromIdentity(m.senderId);
            if (!uid) continue;
            if (!names.has(uid)) names.set(uid, await clerkDisplayName(uid));
            const n = names.get(uid);
            if (n) m.senderName = n;
        }

        return NextResponse.json({ success: true, messages: latest.reverse() }, { status: 200 });
    } catch (error) {
        console.error("GET /api/v1/chat error:", error);
        return NextResponse.json({ success: false, message: 'Could not load messages' }, { status: 500 });
    }
};

/** Server-side byte count for an attachment: signed receipt from the upload route, else ask Cloudinary. */
async function resolveFileSize({ fileUrl, roomId, fileSize, receipt, parsed }) {
    if (typeof fileSize === 'number' && verifyUploadReceipt(receipt, fileUrl, fileSize, roomId)) {
        return fileSize;
    }
    try {
        const res = await cloudinary.v2.api.resource(parsed.publicId, { resource_type: parsed.resourceType });
        const bytes = Number(res?.bytes);
        return Number.isFinite(bytes) && bytes > 0 ? bytes : null;
    } catch {
        return null;
    }
}

/**
 * POST: Save a new chat message (guests allowed, as meeting participants).
 *   headers: X-LiveKit-Token (or X-Admit-Key / host session)
 *   { roomId, content?, fileUrl?, fileName?, fileType?, fileSize?, fileReceipt? }
 *
 * senderId / senderName come from the verified token identity / name (or the
 * admitted waiting-room entry); any senderId / senderName in the body is
 * ignored. Limited to 30 messages/min per IP+room.
 *
 * Attachments must be files uploaded through /api/v1/files/upload for this
 * room (https://res.cloudinary.com/<our cloud>/.../singalong_chat/<roomId>/...).
 * Any other URL (other hosts, javascript:, data:, ...) is rejected. The stored
 * fileSize is measured server-side — never the client's number.
 */
export const POST = async (req) => {
    try {
        await connectDB();
        const body = await req.json().catch(() => ({}));
        const { roomId, content, fileUrl, fileName, fileType, fileSize, fileReceipt } = body || {};

        if (!roomId || typeof roomId !== 'string') {
            return NextResponse.json({ success: false, message: "Missing required fields" }, { status: 400 });
        }
        const text = typeof content === 'string' ? content.trim().slice(0, 4000) : '';
        // At least one of: text content OR a file attachment.
        if (!text && !fileUrl) {
            return NextResponse.json({ success: false, message: "Message must have content or a file" }, { status: 400 });
        }

        const room = await roomModel.findOne(
            { room_id: roomId },
            { user_id: 1, workspaceId: 1, endedAt: 1, endedReason: 1, cohostIdentities: 1 }
        ).lean();
        if (!room) {
            return NextResponse.json({ success: false, message: "Room not found" }, { status: 404 });
        }
        const { participant, response } = await requireParticipant(req, roomId, { room });
        if (response) return response;
        const limited = roomWriteLimit(req, { scope: 'chat', roomId, identity: participant.identity, limit: 30 });
        if (limited) return limited;

        let file = null;
        if (fileUrl) {
            const parsed = parseChatFileUrl(fileUrl, roomId);
            if (!parsed) {
                return NextResponse.json({ success: false, message: "Attachments must be uploaded to this meeting" }, { status: 400 });
            }
            const size = await resolveFileSize({ fileUrl, roomId, fileSize, receipt: fileReceipt, parsed });
            if (!size) {
                return NextResponse.json({ success: false, message: "Could not verify the attachment" }, { status: 400 });
            }
            file = {
                fileUrl,
                fileName: typeof fileName === 'string' ? fileName.slice(0, 200) : null,
                fileType: typeof fileType === 'string' ? fileType.slice(0, 120) : null,
                fileSize: size,
            };
        }

        const senderName = await resolveSenderName(req, roomId, participant);
        const cleanName = String(senderName).trim().slice(0, 80) || 'Guest';
        const newMessage = await messageModel.create({
            roomId,
            senderId: String(participant.identity).slice(0, 200),
            senderName: cleanName,
            content: text,
            fileUrl: file?.fileUrl || null,
            fileName: file?.fileName || null,
            fileType: file?.fileType || null,
            fileSize: file?.fileSize ?? null,
            timestamp: new Date(),
        });
        // The message now carries the file's bytes; stop counting the upload itself.
        if (file) await storageObjectModel.updateMany({ url: file.fileUrl, kind: 'chat' }, { $set: { posted: true } });

        // Fan-out: when a file is shared, notify the room host (at most once
        // per room per minute). Plain-text chat messages don't notify.
        if (file && room.user_id && notifyThrottle(`file:${roomId}`)) {
            try {
                await notify({
                    userId: room.user_id,
                    type: 'system',
                    title: '📎 File shared in meeting',
                    body: `${cleanName} shared ${file.fileName || 'a file'}`,
                    link: `/meeting/${roomId}`,
                    icon: '📎',
                });
            } catch (e) {
                console.error('file.shared notify failed:', e?.message);
            }
        }

        return NextResponse.json({ success: true, message: newMessage }, { status: 201 });
    } catch (error) {
        console.error("POST /api/v1/chat error:", error);
        return NextResponse.json({ success: false, message: 'Could not send the message' }, { status: 500 });
    }
};
