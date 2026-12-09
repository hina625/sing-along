import mongoose from "mongoose";


const roomSchema = new mongoose.Schema({
    user_id: {type: String},
    // Optional — populated when the room is created inside a Workspace.
    // Older rooms keep null and remain fully functional (backward compatible).
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'workspace', default: null, index: true },
    // Per-session mode. Drives which UI tools render in the call.
    // 'worship'  → Lyrics / Music Mode / Prayer / Give visible
    // 'business' → Whiteboard / Notes / Files (future) — worship buttons hidden
    // 'hybrid'   → both toolsets visible
    mode: { type: String, enum: ['worship', 'business', 'hybrid'], default: 'worship', index: true },
    room_id: {type: String,unique: true},
    // Defaults are functions so each new row gets "now" — a plain value would be
    // frozen at module load time.
    start_time: {type: Date, default: () => new Date()},
    user_plan: {type: String, default: "free"},
    end_time: {type: String, default: () => new Date(Date.now() + 1 * 60 * 60 * 1000).toUTCString()},
    isSchedule: {type: Boolean,default: false},
    description: {type: String,default: null},
    scheduleTime: {type: Date,default: null},
    // Set by /api/v1/notifications/check-upcoming once a "starts in 10 mins" notification has fired.
    // Prevents duplicate reminders if the cron double-runs.
    reminderSent: { type: Boolean, default: false },
    status:  {type: String,default: 'private',enum: ['public','private']},
    // Host policy for the waiting room. When true, knockers are auto-admitted
    // and the token route skips the admission check. Hosts can flip this from
    // inside the call (Waiting room panel) without leaving the meeting.
    allowAnyone: { type: Boolean, default: false },
    // --- Passcode protection (orthogonal to the waiting room) ---
    // When passcodeEnabled is true, callers must present the matching passcode
    // at the waiting-room knock step before they get an admission entry, and the
    // token route requires that admitted entry even if allowAnyone is on. The
    // host always bypasses. Combined with allowAnyone this yields four host
    // choices: passcode-only, knock-only, both, or open. Stored in plaintext so
    // the host can view/share it — never returned to non-hosts.
    passcodeEnabled: { type: Boolean, default: false },
    passcode: { type: String, default: null },
    // --- Idle / auto-end lifecycle ---
    // Bumped by /api/v1/meeting/activity whenever a participant is active
    // (media on, screenshare, chat, mouse/keyboard, join/leave). Stays null
    // until the first heartbeat so scheduled-but-not-started rooms aren't
    // mistaken for idle. The idle-sweep cron reads this to decide when to
    // warn / end a room.
    lastActivityAt: { type: Date, default: null, index: true },
    // Set once the idle warning has been pushed to the room; cleared on the
    // next activity heartbeat. Prevents the sweep from re-warning every minute.
    idleWarnedAt: { type: Date, default: null },
    // Presence stamp: bumped by every activity heartbeat AND by the lightweight
    // presence ping connected clients send (POST /api/v1/meeting/activity
    // { presence: true }) even when nobody is talking, plus LiveKit
    // participant_joined webhooks. Drives roomLifecycle().isLive only — it
    // never feeds the idle sweep (that stays on lastActivityAt).
    lastSeenAt: { type: Date, default: null },
    // Set when the meeting closes (idle sweep, host end, or LiveKit teardown).
    // Excludes the room from future idle sweeps.
    endedAt: { type: Date, default: null },
    // 'host' (End for everyone) | 'idle' (auto-ended) | 'time_limit' (plan
    // length reached) | 'checkin' (no answer to the 4-hour check) | 'closed' (LiveKit room
    // gone, e.g. everyone left). 'host'/'idle' mean the meeting is over until
    // the host starts it again (PUT /api/v1/create-room); 'closed' rooms revive
    // on the next participant heartbeat.
    endedReason: { type: String, default: null },
    // Set once the "ends in 5 minutes" plan time-limit warning was pushed.
    timeWarnedAt: { type: Date, default: null },
    // Meetings with no time limit: when the next host check-in is due, and when
    // the prompt went out (the sweep ends the room if nobody answers in time).
    checkinDueAt: { type: Date, default: null },
    checkinPromptedAt: { type: Date, default: null },
    // Times this room was restarted today after it had already been used —
    // each counts as another meeting toward the plan's daily limit.
    restarts: {
        day: { type: String, default: null },
        count: { type: Number, default: 0 },
    },
    // LiveKit identities the host promoted to co-host (/api/livekit/moderate).
    // Clients trust co-host data-channel actions only for identities in this
    // server-maintained list (participant attributes are self-editable).
    cohostIdentities: { type: [String], default: [] },
    image: {
        url: {type: String,default: null,required: false},
        public_id: {type: String,default: null,required: false}
    }
})

// Breakout child rooms are named `<parent>-bo-<index>` (see /api/v1/breakout).
export const BREAKOUT_CHILD_RE = /-bo-\d+$/;

// End reasons that mean "this meeting is over" (vs. 'closed', which only means
// LiveKit tore the empty room down and it may be rejoined).
export const HARD_ENDED_REASONS = ['host', 'idle', 'time_limit', 'checkin'];

// A room only counts as live while someone is actually connected: the newest
// of lastSeenAt / lastActivityAt must be this recent. Connected clients ping
// at least every ~60s (30s tick, 45-60s heartbeat / presence window), so 3
// minutes tolerates a couple of missed beats or a brief network drop.
export const LIVE_WINDOW_MS = 3 * 60 * 1000;

/**
 * Single source of truth for a room's lifecycle state.
 *   isScheduledForFuture → scheduled and its start time is still ahead
 *   hasEnded             → host ended it / auto-ended, or its end_time passed
 *   isLive               → actually started, not ended, AND someone pinged
 *                          within LIVE_WINDOW_MS — a scheduled meeting nobody
 *                          joined, or one the host walked away from without
 *                          ending, is not "live". Joining never depends on
 *                          isLive (the token route only checks hasEnded).
 */
export function roomLifecycle(room, now = new Date()) {
    let end = room?.end_time ? new Date(room.end_time) : null;
    const start = room?.start_time ? new Date(room.start_time) : null;
    const scheduleTime = room?.scheduleTime ? new Date(room.scheduleTime) : null;
    const isScheduledForFuture = !!(room?.isSchedule && scheduleTime && scheduleTime > now);
    // A not-yet-started scheduled room's window runs from scheduleTime. Older
    // rows stored start/end relative to the creation time, so re-anchor the
    // duration on scheduleTime instead of trusting the stale end_time.
    if (room?.isSchedule && scheduleTime && end && start && !isNaN(end.getTime()) && !isNaN(start.getTime())) {
        end = new Date(scheduleTime.getTime() + Math.max(0, end.getTime() - start.getTime()));
    }
    const hardEnded = !!(room?.endedAt && HARD_ENDED_REASONS.includes(room?.endedReason));
    const timeUp = !!(end && !isNaN(end.getTime()) && end < now);
    const hasEnded = hardEnded || timeUp;
    const seenMs = Math.max(
        room?.lastActivityAt ? new Date(room.lastActivityAt).getTime() || 0 : 0,
        room?.lastSeenAt ? new Date(room.lastSeenAt).getTime() || 0 : 0,
    );
    const recentlySeen = seenMs > 0 && now.getTime() - seenMs < LIVE_WINDOW_MS;
    const isLive = !isScheduledForFuture && !hasEnded && !room?.endedAt && !!room?.lastActivityAt && recentlySeen;
    return { isScheduledForFuture, hasEnded, isLive, effectiveEnd: end && !isNaN(end.getTime()) ? end : null };
}

export default mongoose.models.room ||  mongoose.model('room',roomSchema);