import { NextResponse } from 'next/server';
import { WebhookReceiver, RoomServiceClient } from 'livekit-server-sdk';
import connectDB from '@/lib/connnectDB';
import recordingModel from '@/lib/recordingModel';
import roomModel, { HARD_ENDED_REASONS } from '@/lib/roomModel';
import { isParticipantRevoked } from '@/lib/livekitAuth';
import { notify } from '@/lib/notify';

/**
 * LiveKit webhook receiver.
 * Configure in LiveKit Cloud → Project Settings → Webhooks:
 *   URL: https://<your-domain>/api/livekit/webhook
 *   Events: egress_started, egress_updated, egress_ended, room_finished,
 *           room_started, participant_joined
 *
 * room_started / participant_joined enforce "End for everyone" against old
 * tokens: if the room row is hard-ended (host / idle) the LiveKit room is
 * deleted again; a participant the host removed (kicked) is removed again.
 *
 * Verifies the JWT signature using your project's API key/secret.
 */
export async function POST(req) {
    try {
        const apiKey = process.env.LIVEKIT_API_KEY;
        const apiSecret = process.env.LIVEKIT_API_SECRET;
        if (!apiKey || !apiSecret) {
            return NextResponse.json({ ok: false, message: 'Server misconfigured' }, { status: 500 });
        }
        const receiver = new WebhookReceiver(apiKey, apiSecret);

        const body = await req.text();
        const authHeader = req.headers.get('authorization') || '';
        let event;
        try {
            event = await receiver.receive(body, authHeader);
        } catch {
            return NextResponse.json({ ok: false, message: 'Invalid signature' }, { status: 401 });
        }

        if ((event?.event === 'participant_joined' || event?.event === 'room_started') && event.room?.name) {
            const roomName = event.room.name;
            const wsUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;
            if (!wsUrl) return NextResponse.json({ ok: true }, { status: 200 });
            const svc = new RoomServiceClient(wsUrl.replace(/^ws/, 'http'), apiKey, apiSecret);
            await connectDB();
            const doc = await roomModel.findOne({ room_id: roomName }, { endedAt: 1, endedReason: 1 }).lean();
            if (doc?.endedAt && HARD_ENDED_REASONS.includes(doc.endedReason)) {
                try {
                    await svc.deleteRoom(roomName);
                } catch (e) {
                    console.error('webhook: deleteRoom for ended meeting failed', e?.message);
                }
                return NextResponse.json({ ok: true, enforced: 'meeting_ended' }, { status: 200 });
            }
            const p = event.participant;
            if (event.event === 'participant_joined' && p?.identity) {
                // Signed attributes aren't in the webhook; identity-based checks
                // (user id + server-recorded identities) are enough here.
                if (await isParticipantRevoked(roomName, p.identity, {})) {
                    try {
                        await svc.removeParticipant(roomName, p.identity);
                    } catch (e) {
                        console.error('webhook: remove kicked participant failed', e?.message);
                    }
                    return NextResponse.json({ ok: true, enforced: 'removed' }, { status: 200 });
                }
                // Presence stamp for isLive (never touches the idle clock).
                await roomModel.updateOne(
                    { room_id: roomName, endedAt: null },
                    { $set: { lastSeenAt: new Date() } }
                ).catch(() => {});
            }
            return NextResponse.json({ ok: true }, { status: 200 });
        }

        // LiveKit tore an (empty) room down. Mark it 'closed' so dashboards stop
        // counting it as live; a later heartbeat revives it if people rejoin.
        if (event?.event === 'room_finished' && event.room?.name) {
            await connectDB();
            await roomModel.updateOne(
                { room_id: event.room.name, endedAt: null },
                { $set: { endedAt: new Date(), endedReason: 'closed' } }
            );
            return NextResponse.json({ ok: true }, { status: 200 });
        }

        // Egress events carry an `egressInfo` payload with status + file output details.
        if (event && (event.event === 'egress_ended' || event.event === 'egress_updated' || event.event === 'egress_started')) {
            const info = event.egressInfo;
            if (!info?.egressId) {
                return NextResponse.json({ ok: true, ignored: 'no egressId' }, { status: 200 });
            }

            await connectDB();

            // Map LiveKit's enum to our model's status strings.
            // EgressStatus enum (numeric in proto): 0 STARTING, 1 ACTIVE, 2 ENDING, 3 COMPLETE, 4 FAILED, 5 ABORTED.
            const statusMap = {
                0: 'starting',
                1: 'recording',
                2: 'ending',
                3: 'completed',
                4: 'failed',
                5: 'aborted',
                EGRESS_STARTING: 'starting',
                EGRESS_ACTIVE: 'recording',
                EGRESS_ENDING: 'ending',
                EGRESS_COMPLETE: 'completed',
                EGRESS_FAILED: 'failed',
                EGRESS_ABORTED: 'aborted',
            };
            const mapped = statusMap[info.status] || 'recording';

            const update = { status: mapped };
            if (mapped === 'completed' || mapped === 'failed' || mapped === 'aborted') {
                update.endedAt = new Date();
            }

            // Pull the first file output (we only configure one per recording).
            const fileResult = info.fileResults?.[0] || info.file;
            if (fileResult?.location) {
                update.fileUrl = fileResult.location;
            }
            if (fileResult?.size != null) {
                const size = Number(fileResult.size);
                if (Number.isFinite(size) && size > 0) update.sizeBytes = size;
            }
            if (fileResult?.duration) {
                // duration is reported in nanoseconds (BigInt) by LiveKit; convert to seconds.
                const durNs = typeof fileResult.duration === 'bigint'
                    ? Number(fileResult.duration)
                    : Number(fileResult.duration);
                if (Number.isFinite(durNs)) {
                    update.durationSec = Math.round(durNs / 1e9);
                }
            }

            // Webhooks can arrive out of order: a late STARTING/ACTIVE/ENDING must
            // never reopen a recording that already finished (that would show
            // REC forever and block new recordings in the room).
            const TERMINAL = ['completed', 'failed', 'aborted'];
            const isTerminal = TERMINAL.includes(mapped);
            if (mapped === 'ending') { // stop requested; file is being finalised
                update.status = 'completed';
                update.endedAt = new Date();
            }
            const updated = await recordingModel.findOneAndUpdate(
                isTerminal
                    ? { egressId: info.egressId }
                    : { egressId: info.egressId, status: { $nin: TERMINAL } },
                update,
                { new: true }
            );

            // Notify the host on terminal states (success or failure).
            if (updated?.hostUserId && (mapped === 'completed' || mapped === 'failed')) {
                if (mapped === 'completed') {
                    await notify({
                        userId: updated.hostUserId,
                        type: 'recording.ready',
                        title: '🎬 Recording ready',
                        body: updated.title || `Your worship recording is ready to watch.`,
                        link: '/dashboard/recordings',
                        icon: '🎬',
                    });
                } else {
                    await notify({
                        userId: updated.hostUserId,
                        type: 'recording.failed',
                        title: '⚠️ Recording failed',
                        body: updated.title || 'A recording could not be saved. Check storage settings.',
                        link: '/dashboard/recordings',
                        icon: '⚠️',
                    });
                }
            }
        }

        return NextResponse.json({ ok: true }, { status: 200 });
    } catch (error) {
        console.error('LiveKit webhook error:', error);
        return NextResponse.json({ ok: false, message: 'Webhook processing failed' }, { status: 500 });
    }
}
