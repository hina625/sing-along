import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import connectDB from '@/lib/connnectDB';
import donationModel from '@/lib/donationModel';
import { requireUser, requireMember } from '@/lib/auth';
import { badRequest, isObjectId, serverError } from '@/lib/requestGuards';

/**
 * Donation reports for the dashboard.
 *
 * GET /api/v1/donations?workspace_id=...&days=90   (auth required)
 *
 * Returns:
 *   summary: { total, count, monthTotal, monthCount, recurringActive, recurringMonthlyValue }
 *   trend:           [{ date, amount }]                  // last `days` days
 *   recurring:       [donation rows where isRecurring && status != cancelled]
 *   recent:          [donation rows]                     // last 50, newest first
 *   topDonors:       [{ donor, total, count }]           // top 10
 *   byFrequency:     { weekly, monthly, yearly, oneTime }
 */
export async function GET(req) {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;

        const { searchParams } = new URL(req.url);
        // host_user_id is still accepted for old clients but ignored — the
        // caller is always the authenticated user.
        const workspaceId = searchParams.get('workspace_id');
        const days = Math.min(Math.max(parseInt(searchParams.get('days') || '90', 10) || 90, 14), 365);

        await connectDB();

        // Scope: workspace reports need donations:view in that workspace.
        // Personal (no workspace) reports only include gifts attributed to the
        // caller's own rooms (hostUserId) or given by the caller (donorUserId).
        let scope;
        if (workspaceId) {
            if (!isObjectId(workspaceId)) return badRequest('Invalid workspace_id');
            const denied = await requireMember(workspaceId, userId, 'donations', 'view');
            if (denied) return denied;
            scope = { workspaceId: new mongoose.Types.ObjectId(workspaceId) };
        } else {
            // Workspace gifts are only visible through the workspace report
            // (donations:view), even to the person recorded as host.
            scope = { $or: [{ hostUserId: userId, workspaceId: null }, { donorUserId: userId }] };
        }

        const now = new Date();
        const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

        // ---- Aggregate totals (succeeded only) ----
        const [totalAgg, monthAgg] = await Promise.all([
            donationModel.aggregate([
                { $match: { ...scope, status: 'succeeded' } },
                { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
            ]),
            donationModel.aggregate([
                { $match: { ...scope, status: 'succeeded', timestamp: { $gte: monthStart } } },
                { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
            ]),
        ]);

        // ---- Active recurring subscriptions ----
        const recurringRows = await donationModel
            .find({
                ...scope, isRecurring: true, subscriptionId: { $type: 'string' }, status: { $in: ['pending', 'succeeded'] }, cancelledAt: null,
                arbStatus: { $nin: ['suspended', 'canceled', 'cancelled', 'terminated', 'expired'] },
            }, { receiptToken: 0, manageTokenHash: 0, customerProfileId: 0, paymentProfileId: 0 })
            .sort({ timestamp: -1 })
            .lean();

        // Monthly equivalent value for active subscriptions ("MRR" for the ministry).
        const recurringMonthlyValue = recurringRows.reduce((sum, r) => {
            if (r.frequency === 'weekly') return sum + (r.amount * 52) / 12;
            if (r.frequency === 'yearly') return sum + r.amount / 12;
            return sum + r.amount; // monthly
        }, 0);

        // ---- Recent transactions ----
        const recent = await donationModel
            .find(scope, { receiptToken: 0, manageTokenHash: 0, customerProfileId: 0, paymentProfileId: 0 })
            .sort({ timestamp: -1 })
            .limit(50)
            .lean();

        // ---- Top donors (by total amount) ----
        const topDonorsAgg = await donationModel.aggregate([
            { $match: { ...scope, status: 'succeeded' } },
            {
                $group: {
                    _id: { donorUserId: '$donorUserId', email: '$email' },
                    total: { $sum: '$amount' },
                    count: { $sum: 1 },
                    firstName: { $first: '$firstName' },
                    lastName: { $first: '$lastName' },
                },
            },
            { $sort: { total: -1 } },
            { $limit: 10 },
        ]);
        const topDonors = topDonorsAgg.map((d) => ({
            donor: `${d.firstName || ''} ${d.lastName || ''}`.trim() || d._id?.email || 'Anonymous',
            email: d._id?.email || null,
            total: d.total,
            count: d.count,
        }));

        // ---- Frequency breakdown ----
        const freqAgg = await donationModel.aggregate([
            { $match: { ...scope, status: { $in: ['succeeded', 'pending'] } } },
            {
                $group: {
                    _id: { isRecurring: '$isRecurring', frequency: '$frequency' },
                    count: { $sum: 1 },
                },
            },
        ]);
        const byFrequency = { weekly: 0, monthly: 0, yearly: 0, oneTime: 0 };
        for (const row of freqAgg) {
            if (!row._id.isRecurring) byFrequency.oneTime += row.count;
            else if (row._id.frequency === 'weekly') byFrequency.weekly += row.count;
            else if (row._id.frequency === 'yearly') byFrequency.yearly += row.count;
            else if (row._id.frequency === 'monthly') byFrequency.monthly += row.count;
        }

        // ---- Trend series (last `days` days, daily buckets) ----
        const dayKey = (d) => d.toISOString().slice(0, 10);
        const trendMap = new Map();
        for (let i = days - 1; i >= 0; i--) {
            const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
            trendMap.set(dayKey(d), 0);
        }
        const trendRows = await donationModel.find(
            { ...scope, status: 'succeeded', timestamp: { $gte: since } },
            { amount: 1, timestamp: 1 }
        ).lean();
        for (const r of trendRows) {
            const k = dayKey(new Date(r.timestamp));
            if (trendMap.has(k)) trendMap.set(k, trendMap.get(k) + (r.amount || 0));
        }
        const trend = Array.from(trendMap.entries()).map(([date, amount]) => ({
            date,
            amount: Math.round(amount * 100) / 100,
        }));

        return NextResponse.json({
            success: true,
            summary: {
                total: Math.round((totalAgg[0]?.total || 0) * 100) / 100,
                count: totalAgg[0]?.count || 0,
                monthTotal: Math.round((monthAgg[0]?.total || 0) * 100) / 100,
                monthCount: monthAgg[0]?.count || 0,
                recurringActive: recurringRows.length,
                recurringMonthlyValue: Math.round(recurringMonthlyValue * 100) / 100,
            },
            trend,
            recurring: recurringRows,
            recent,
            topDonors,
            byFrequency,
            rangeDays: days,
        }, { status: 200 });
    } catch (error) {
        console.error('GET /api/v1/donations error:', error);
        return serverError('Could not load donations');
    }
}
