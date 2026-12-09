import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectDB from '@/lib/connnectDB';
import { requireUser, requireMember } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { badRequest, isObjectId, serverError } from '@/lib/requestGuards';
import roomModel, { roomLifecycle, BREAKOUT_CHILD_RE } from '@/lib/roomModel';
import recordingModel from '@/lib/recordingModel';
import prayerRequestModel from '@/lib/prayerRequestModel';
import donationModel from '@/lib/donationModel';
import workspaceModel from '@/lib/workspaceModel';
import { resolveUserPlan } from '@/lib/planLimits';

/**
 * Dashboard analytics aggregator.
 * GET /api/v1/dashboard-stats?workspace_id=...&days=30   (auth required)
 *
 * Returns:
 *   totals:          { sessions, recordings, prayers, donationsCount, donationsAmount }
 *   live:            { count }                          // sessions currently in window
 *   upcoming:        { count, next: { ...room } | null }
 *   prayerBreakdown: { pending, prayed, archived }
 *   sessionsSeries:  [{ date, count }]                 // last N days
 *   donationsSeries: [{ date, amount }]                // last N days
 *   analytics:       boolean — false on plans without analytics; the
 *                    breakdown and series then come back empty.
 */
export async function GET(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;

        const { searchParams } = new URL(req.url);
        // host_user_id is accepted for old clients but ignored — stats are
        // always for the authenticated caller.
        const hostUserId = userId;
        const workspaceId = searchParams.get('workspace_id');
        const days = Math.min(Math.max(parseInt(searchParams.get('days') || '30', 10) || 30, 7), 90);

        await connectDB();

        let canSeeDonations = true;
        if (workspaceId) {
            if (!isObjectId(workspaceId)) return badRequest('Invalid workspace_id');
            const denied = await requireMember(workspaceId, userId);
            if (denied) return denied;
            canSeeDonations = await hasPermission({ workspaceId, userId, resource: 'donations', action: 'view' });
        }

        // Charts ("Basic analytics") are a Professional+ feature: the caller's
        // plan, or the workspace owner's when viewing a workspace.
        let analytics = !!(await resolveUserPlan(userId)).analytics;
        if (!analytics && workspaceId) {
            const ws = await workspaceModel.findById(workspaceId, { ownerUserId: 1 }).lean();
            if (ws?.ownerUserId) analytics = !!(await resolveUserPlan(ws.ownerUserId)).analytics;
        }

        const now = new Date();
        const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

        // Resolve rooms for this host, optionally narrowed to one workspace.
        const roomFilter = { user_id: hostUserId };
        if (workspaceId) roomFilter.workspaceId = workspaceId;

        const recordingFilter = { hostUserId };
        if (workspaceId) recordingFilter.workspaceId = workspaceId;

        // Donations: the workspace's gifts when scoped to one, otherwise only
        // gifts attributed to the caller's own rooms — never platform-wide.
        const donationScope = workspaceId
            ? { workspaceId: new mongoose.Types.ObjectId(workspaceId) }
            : { hostUserId, workspaceId: null };
        const donationMatch = { ...donationScope, status: 'succeeded' };
        const recentDonationsFilter = { ...donationScope, status: 'succeeded', timestamp: { $gte: since } };

        // Fire the independent reads in parallel — they don't depend on each
        // other (prayer counts depend on roomIds but we resolve those after).
        const [allRooms, recordings, donationsAgg, recentDonations] = await Promise.all([
            roomModel.find(roomFilter).lean(),
            recordingModel.find(recordingFilter).lean(),
            canSeeDonations
                ? donationModel.aggregate([
                    { $match: donationMatch },
                    { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$amount' } } },
                ])
                : Promise.resolve([]),
            canSeeDonations
                ? donationModel.find(recentDonationsFilter, { amount: 1, timestamp: 1 }).lean()
                : Promise.resolve([]),
        ]);

        // Prayer/notes joins use every room (breakout children included), but
        // breakout child rooms are not meetings of their own: they never count
        // as sessions, live rooms, upcoming or history.
        const roomIds = allRooms.map((r) => r.room_id);
        const rooms = allRooms.filter((r) => !BREAKOUT_CHILD_RE.test(r.room_id || ''));

        // --- Totals
        const totalSessions = rooms.length;
        const totalRecordings = recordings.length;

        const prayerCounts = await prayerRequestModel.aggregate([
            { $match: { roomId: { $in: roomIds } } },
            { $group: { _id: '$status', n: { $sum: 1 } } },
        ]);
        const prayerBreakdown = { pending: 0, prayed: 0, archived: 0 };
        for (const row of prayerCounts) {
            if (row._id in prayerBreakdown) prayerBreakdown[row._id] = row.n;
        }
        const totalPrayers = prayerBreakdown.pending + prayerBreakdown.prayed + prayerBreakdown.archived;

        const donationsCount = donationsAgg[0]?.count || 0;
        const donationsAmount = Math.round((donationsAgg[0]?.amount || 0) * 100) / 100;

        // --- Live sessions: same rule as meeting-info (actually started via a
        // heartbeat, not ended, not a future scheduled slot). Scheduled
        // meetings nobody joined are never "live".
        const liveCount = rooms.filter((r) => roomLifecycle(r, now).isLive).length;

        // --- Upcoming: scheduled rooms in the future.
        const upcomingRooms = rooms
            .filter((r) => !r.endedAt && r.isSchedule && r.scheduleTime && new Date(r.scheduleTime) > now)
            .sort((a, b) => new Date(a.scheduleTime).getTime() - new Date(b.scheduleTime).getTime());
        const upcomingCount = upcomingRooms.length;
        const nextUpcoming = upcomingRooms[0]
            ? {
                room_id: upcomingRooms[0].room_id,
                scheduleTime: upcomingRooms[0].scheduleTime,
                description: upcomingRooms[0].description || null,
              }
            : null;

        // --- Sessions series: last N days bucketed by start_time.
        const dayKey = (d) => d.toISOString().slice(0, 10); // YYYY-MM-DD
        const sessionsByDay = new Map();
        const donationsByDay = new Map();

        // Pre-seed days so the chart isn't sparse.
        for (let i = days - 1; i >= 0; i--) {
            const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
            const k = dayKey(d);
            sessionsByDay.set(k, 0);
            donationsByDay.set(k, 0);
        }

        for (const r of rooms) {
            if (!r.start_time) continue;
            const t = new Date(r.start_time);
            if (t < since) continue;
            const k = dayKey(t);
            if (sessionsByDay.has(k)) sessionsByDay.set(k, sessionsByDay.get(k) + 1);
        }

        for (const d of recentDonations) {
            const k = dayKey(new Date(d.timestamp));
            if (donationsByDay.has(k)) donationsByDay.set(k, donationsByDay.get(k) + (d.amount || 0));
        }

        const sessionsSeries = Array.from(sessionsByDay.entries()).map(([date, count]) => ({ date, count }));
        const donationsSeries = Array.from(donationsByDay.entries()).map(([date, amount]) => ({
            date,
            amount: Math.round(amount * 100) / 100,
        }));

        return NextResponse.json({
            success: true,
            totals: {
                sessions: totalSessions,
                recordings: totalRecordings,
                prayers: totalPrayers,
                donationsCount,
                donationsAmount,
            },
            live: { count: liveCount },
            upcoming: { count: upcomingCount, next: nextUpcoming },
            analytics,
            prayerBreakdown: analytics ? prayerBreakdown : { pending: 0, prayed: 0, archived: 0 },
            sessionsSeries: analytics ? sessionsSeries : [],
            donationsSeries: analytics ? donationsSeries : [],
            rangeDays: days,
        }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/dashboard-stats error:', error);
        return serverError('Could not load dashboard stats');
    }
}
