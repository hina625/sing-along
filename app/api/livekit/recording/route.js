import { NextResponse } from 'next/server';
import { isIdString } from '@/lib/requestGuards';
import { EgressClient, EncodedFileType, EncodedFileOutput, S3Upload, EncodingOptions, EncodingOptionsPreset } from 'livekit-server-sdk';
import connectDB from '@/lib/connnectDB';
import roomModel from '@/lib/roomModel';
import recordingModel from '@/lib/recordingModel';
import { canRecord, canUpload, isRecordingConfigured, resolveBillingUserId } from '@/lib/planLimits';
import { getCallerId, requireUser, requireMember, isRoomHost, forbidden } from '@/lib/auth';

/**
 * LiveKit Egress wrapper for room composite recordings.
 *
 * GET   ?roomId=...                 in-call: active/most recent recordings for the room.
 *                                   Hosts get full rows; everyone else only the
 *                                   status fields needed for the REC indicator.
 * GET   ?workspace_id=...           dashboard: recordings in a workspace (member with recordings:view)
 * GET   (no room/workspace)         dashboard: the signed-in caller's own recordings
 *                                   (`host_user_id` is accepted but ignored — scope is the caller)
 * POST  body: { action: 'start' | 'stop', room, title?, egressId? }   host only
 *
 * Storage: S3 (LiveKit Egress requires an S3-compatible bucket OR a paid LiveKit
 * Cloud account with file output). Required env:
 *   S3_BUCKET, S3_REGION, S3_ACCESS_KEY, S3_SECRET_KEY,
 *   optional S3_ENDPOINT (for non-AWS providers like R2/Wasabi).
 *
 * Webhooks land at /api/livekit/webhook and patch the row's status/fileUrl/duration.
 */

function getEgressClient() {
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const wsUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
    if (!apiKey || !apiSecret || !wsUrl) return null;
    return new EgressClient(wsUrl.replace(/^ws/, 'http'), apiKey, apiSecret);
}

function buildFileOutput(roomId) {
    const filepath = `recordings/${roomId}/${Date.now()}-{room_name}.mp4`;
    return new EncodedFileOutput({
        fileType: EncodedFileType.MP4,
        filepath,
        output: {
            case: 's3',
            value: new S3Upload({
                accessKey: process.env.S3_ACCESS_KEY,
                secret: process.env.S3_SECRET_KEY,
                region: process.env.S3_REGION,
                bucket: process.env.S3_BUCKET,
                endpoint: process.env.S3_ENDPOINT || undefined,
            }),
        },
    });
}

const notConfigured = () => NextResponse.json(
    { success: false, code: 'recording_not_configured', message: "Recording isn't configured on this server yet." },
    { status: 503 }
);

/**
 * Recording resolution per plan: SD (480p) on Professional, HD (720p) on
 * Business, Full HD (1080p) above. Unknown → SD.
 */
function recordingEncoding(quality) {
    if (quality === 'fhd') return EncodingOptionsPreset.H264_1080P_30;
    if (quality === 'hd') return EncodingOptionsPreset.H264_720P_30;
    return new EncodingOptions({
        width: 854,
        height: 480,
        framerate: 30,
        videoBitrate: 1200,
        audioBitrate: 128,
        audioFrequency: 44100,
    });
}

export async function GET(req) {
    try {
        await connectDB();
        const { searchParams } = new URL(req.url);
        const roomId = searchParams.get('roomId');
        const workspaceId = searchParams.get('workspace_id');
        const status = searchParams.get('status');
        const limit = Math.min(parseInt(searchParams.get('limit') || '100', 10) || 100, 500);
        const callerId = getCallerId(req);

        // In-call lookup by room.
        if (roomId) {
            const filter = { roomId };
            if (status) filter.status = status;
            const isHost = await isRoomHost(roomId, callerId);
            const query = recordingModel.find(filter).sort({ startedAt: -1 }).limit(isHost ? limit : 5);
            const recordings = isHost
                ? await query.lean()
                : await query.select({ _id: 1, roomId: 1, egressId: 1, status: 1, startedAt: 1 }).lean();
            return NextResponse.json({ success: true, recordings }, { status: 200 });
        }

        // Dashboard listings require a signed-in caller and are always scoped —
        // never an empty filter.
        if (!callerId) {
            return NextResponse.json({ success: false, message: 'Sign in required' }, { status: 401 });
        }
        const filter = {};
        if (workspaceId) {
            const denied = await requireMember(workspaceId, callerId, 'recordings', 'view');
            if (denied) return denied;
            filter.workspaceId = workspaceId;
        } else {
            filter.hostUserId = callerId;
        }
        if (status) filter.status = status;

        const recordings = await recordingModel.find(filter)
            .sort({ startedAt: -1 })
            .limit(limit)
            .lean();

        return NextResponse.json({ success: true, recordings }, { status: 200 });
    } catch (error) {
        console.error('GET /api/livekit/recording error:', error);
        return NextResponse.json({ success: false, message: 'Could not load recordings' }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        const { userId: callerId, error } = requireUser(req);
        if (error) return error;

        const body = await req.json().catch(() => ({}));
        const { action, room, title, egressId } = body || {};
        if (!isIdString(room) || (egressId !== undefined && egressId !== null && !isIdString(egressId))) {
            return NextResponse.json({ success: false, message: 'Invalid room' }, { status: 400 });
        }

        if (!action || !room) {
            return NextResponse.json(
                { success: false, message: 'Missing fields: action, room' },
                { status: 400 }
            );
        }

        await connectDB();
        const roomDoc = await roomModel.findOne({ room_id: room }).lean();
        if (!roomDoc) {
            return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
        }
        if (!(await isRoomHost(roomDoc, callerId))) {
            return forbidden('Forbidden — host only');
        }

        if (action === 'start') {
            // Plan gate: the plan that pays for the room must include recording.
            const billingUserId = await resolveBillingUserId(roomDoc);
            const guard = await canRecord(billingUserId);
            if (!guard.allowed) {
                return NextResponse.json(
                    { success: false, code: 'plan_no_recording', message: guard.reason },
                    { status: 402 }
                );
            }
            // Recordings count toward storage: a full plan can't start another.
            const storageGuard = await canUpload(billingUserId, 0);
            if (!storageGuard.allowed) {
                return NextResponse.json(
                    { success: false, code: 'plan_storage_full', message: storageGuard.reason },
                    { status: 402 }
                );
            }
            if (!isRecordingConfigured()) return notConfigured();
            const client = getEgressClient();
            if (!client) return notConfigured();

            // Idempotency: if there is already an in-flight recording for this room, return it.
            const existing = await recordingModel.findOne({
                roomId: room,
                status: { $in: ['starting', 'recording'] },
            });
            if (existing) {
                return NextResponse.json({ success: true, recording: existing, alreadyRunning: true }, { status: 200 });
            }

            const info = await client.startRoomCompositeEgress(room, {
                file: buildFileOutput(room),
                layout: 'speaker',
                encodingOptions: recordingEncoding(guard.plan?.recordingQuality),
            });

            const created = await recordingModel.create({
                roomId: room,
                workspaceId: roomDoc.workspaceId || null,
                hostUserId: callerId,
                billingUserId,
                title: (typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : null)
                    || `Recording ${new Date().toLocaleString()}`,
                egressId: info.egressId,
                status: 'recording',
                startedAt: new Date(),
            });

            return NextResponse.json({ success: true, recording: created }, { status: 201 });
        }

        if (action === 'stop') {
            const client = getEgressClient();
            if (!client) return notConfigured();
            // Only stop egresses that belong to THIS room — never an arbitrary id.
            const active = await recordingModel.findOne({
                roomId: room,
                status: { $in: ['starting', 'recording'] },
                ...(egressId ? { egressId: String(egressId) } : {}),
            }).sort({ startedAt: -1 });
            const targetEgressId = active?.egressId;
            if (!targetEgressId) {
                return NextResponse.json({ success: false, message: 'No active recording found' }, { status: 404 });
            }
            await client.stopEgress(targetEgressId);
            await recordingModel.findOneAndUpdate(
                { egressId: targetEgressId },
                { status: 'completed', endedAt: new Date() }
            );
            return NextResponse.json({ success: true, egressId: targetEgressId }, { status: 200 });
        }

        return NextResponse.json({ success: false, message: 'Unknown action' }, { status: 400 });
    } catch (error) {
        console.error('POST /api/livekit/recording error:', error);
        return NextResponse.json({ success: false, message: 'Recording failed. Please try again.' }, { status: 500 });
    }
}
