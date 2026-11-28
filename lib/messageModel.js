import mongoose from "mongoose";
import crypto from "crypto";

const messageSchema = new mongoose.Schema({
    roomId: { 
        type: String, 
        required: true, 
        index: true 
    },
    senderId: { 
        type: String, 
        required: true 
    },
    senderName: { 
        type: String, 
        required: true 
    },
    content: {
        type: String,
        // File-only messages can omit content — at least one of content or fileUrl must exist.
        default: '',
    },
    // Optional file attachment (uploaded via /api/v1/files/upload → Cloudinary).
    fileUrl:  { type: String, default: null },
    fileName: { type: String, default: null },
    fileType: { type: String, default: null }, // MIME type, e.g. 'image/png', 'application/pdf'
    fileSize: { type: Number, default: null }, // bytes
    timestamp: {
        type: Date,
        default: Date.now
    }
});

// --- Chat attachment helpers (shared by /api/v1/files/upload and /api/v1/chat) ---

/** Folder segment used for a room's chat uploads on Cloudinary. */
export function chatFolderSegment(roomId) {
    return String(roomId || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

/**
 * Parse a chat attachment URL. Only accepts our own Cloudinary uploads for this
 * room: https://res.cloudinary.com/<cloud>/<image|video|raw>/upload/[v123/]singalong_chat/<room>/...
 * Returns { resourceType, publicId } or null.
 */
export function parseChatFileUrl(url, roomId) {
    if (typeof url !== 'string' || url.length > 2048) return null;
    const m = /^https:\/\/res\.cloudinary\.com\/([^/]+)\/(image|video|raw)\/upload\/(?:v\d+\/)?(singalong_chat\/([A-Za-z0-9_-]+)\/[^?#\s]+)$/.exec(url);
    if (!m) return null;
    const [, cloud, resourceType, path, folder] = m;
    const expectedCloud = process.env.CLOUDINARY_CLOUD_NAME;
    if (expectedCloud && cloud !== expectedCloud) return null;
    if (folder !== chatFolderSegment(roomId)) return null;
    // Image/video public ids exclude the extension; raw ids include it.
    const publicId = resourceType === 'raw' ? path : path.replace(/\.[A-Za-z0-9]+$/, '');
    return { resourceType, publicId };
}

function receiptSecret() {
    return process.env.CLOUDINARY_API_SECRET || process.env.LIVEKIT_API_SECRET || '';
}

/** HMAC the upload route returns so the chat route can trust the byte count. */
export function signUploadReceipt(url, bytes, roomId) {
    const secret = receiptSecret();
    if (!secret) return null;
    return crypto.createHmac('sha256', secret).update(`${url}|${Number(bytes)}|${roomId}`).digest('hex');
}

export function verifyUploadReceipt(receipt, url, bytes, roomId) {
    if (typeof receipt !== 'string' || !receipt) return false;
    const expected = signUploadReceipt(url, bytes, roomId);
    if (!expected || expected.length !== receipt.length) return false;
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(receipt));
}

// Avoid re-compiling model if it exists
export default mongoose.models.message || mongoose.model('message', messageSchema);
