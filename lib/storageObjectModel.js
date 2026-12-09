import mongoose from "mongoose";

/**
 * Files we store on someone's behalf that count toward their plan storage,
 * recorded the moment they are uploaded (so uploading without posting still
 * counts). Songs and posted chat messages carry their own byte counts; this
 * ledger covers what they don't:
 *   kind 'chat'       — chat attachment; `posted` flips true once a message
 *                       references it (the message's fileSize then counts it)
 *   kind 'room_image' — a meeting's cover image
 * billingUserId is whoever pays for the room: the workspace owner, or the
 * host for personal rooms.
 */
const storageObjectSchema = new mongoose.Schema({
    billingUserId: { type: String, required: true, index: true },
    kind: { type: String, enum: ['chat', 'room_image'], required: true },
    roomId: { type: String, default: null, index: true },
    url: { type: String, default: null, index: true },
    publicId: { type: String, default: null },
    resourceType: { type: String, default: 'image' },
    bytes: { type: Number, default: 0 },
    posted: { type: Boolean, default: false },
    createdAt: { type: Date, default: () => new Date() },
});

export default mongoose.models.storageObject || mongoose.model('storageObject', storageObjectSchema);
