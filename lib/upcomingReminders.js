import connectDB from "@/lib/connnectDB";
import roomModel from "@/lib/roomModel";
import { notify } from "@/lib/notify";

/**
 * "Starts in N minutes" notifications for scheduled meetings. Runs every
 * minute from the in-process scheduler (instrumentation-node.ts) and from
 * /api/v1/notifications/check-upcoming. Each room is reminded once
 * (`reminderSent`), claimed atomically so overlapping runs can't double-send.
 * @returns {Promise<{scanned: number, sent: number}>}
 */
export async function sendUpcomingReminders(leadMinutes = 10, now = new Date()) {
    await connectDB();
    const window = new Date(now.getTime() + leadMinutes * 60 * 1000);
    const upcoming = await roomModel.find({
        isSchedule: true,
        reminderSent: { $ne: true },
        scheduleTime: { $gte: now, $lte: window },
    }).lean();

    let sent = 0;
    for (const r of upcoming) {
        const claimed = await roomModel.updateOne({ _id: r._id, reminderSent: { $ne: true } }, { $set: { reminderSent: true } });
        if (!claimed.modifiedCount) continue;
        const minsAway = Math.max(1, Math.round((new Date(r.scheduleTime).getTime() - now.getTime()) / 60000));
        const isWorship = (r.mode || 'worship') === 'worship';
        try {
            await notify({
                userId: r.user_id,
                type: isWorship ? 'worship.starting' : 'system',
                title: isWorship
                    ? `🎶 Worship starts in ${minsAway} min${minsAway === 1 ? '' : 's'}`
                    : `💼 Meeting starts in ${minsAway} min${minsAway === 1 ? '' : 's'}`,
                body: r.description || null,
                link: `/dashboard/beforemeet/${r.room_id}`,
                icon: isWorship ? '🎶' : '💼',
            });
            sent += 1;
        } catch (e) {
            console.error('upcoming reminder failed for room', r.room_id, e?.message);
        }
    }
    return { scanned: upcoming.length, sent };
}
