import mongoose from "mongoose";

/**
 * One row per "knock". Created by /api/v1/waiting-room (POST), advanced
 * to admitted/denied by /api/v1/waiting-room/decision (POST). The token
 * route reads `status === 'admitted'` before issuing a LiveKit JWT.
 *
 * `expiresAt` + a TTL index garbage-collects abandoned entries so the
 * collection doesn't grow unbounded — guests who close the tab simply
 * vanish after the window.
 */
const waitingRoomSchema = new mongoose.Schema({
    room_id:     { type: String, required: true, index: true },
    key:         { type: String, required: true, unique: true },
    displayName: { type: String, required: true },
    userId:      { type: String, default: null },
    status:      { type: String, enum: ['waiting', 'admitted', 'denied'], default: 'waiting', index: true },
    createdAt:   { type: Date, default: Date.now },
    decidedAt:   { type: Date, default: null },
    // Set when the host removes this participant from the call
    // (/api/livekit/moderate 'remove'). A kicked entry is 'denied'; its key no
    // longer mints tokens or proves participation, and a signed-in user's
    // re-knock always waits for explicit host approval.
    kickedAt:    { type: Date, default: null },
    // LiveKit identities minted from this admission (/api/livekit/token).
    // Server-side so a kick can find the entry without trusting participant
    // attributes (which participants can edit themselves).
    identities:  { type: [String], default: [], index: true },
    expiresAt:   { type: Date, default: () => new Date(Date.now() + 60 * 60 * 1000) },
});

waitingRoomSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// Admitted entries must outlive the longest meeting: the admit key is re-used
// on refresh/rejoin and as proof of parent admission for breakout rooms.
// Pending (unanswered) knocks keep the short 1h default above.
export function admittedExpiry() {
    return new Date(Date.now() + 12 * 60 * 60 * 1000);
}

export default mongoose.models.waitingRoom || mongoose.model('waitingRoom', waitingRoomSchema);
