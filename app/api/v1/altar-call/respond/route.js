import { NextResponse } from "next/server";
import connectDB from "@/lib/connnectDB";
import altarCallModel from "@/lib/altarCallModel";
import { notify } from "@/lib/notify";
import { requireParticipant } from "@/lib/livekitAuth";
import { roomWriteLimit, notifyThrottle } from "@/lib/requestGuards";

/**
 * Participant responds to an altar call. Guests allowed.
 *
 * POST { id, name?, note? }   headers: X-LiveKit-Token (or X-Admit-Key / host session)
 *
 * - Caller must be a participant of the call's room (see lib/livekitAuth.js).
 *   The responder's userId and name come from the verified token identity /
 *   name (body `userId` ignored; body `name` only used when the token carries
 *   none). One response per (call, signed-in user). 10/min per IP+room.
 * - Pings the host (at most once per room per minute).
 * - The response never echoes other responders back (names/notes are private
 *   to the host).
 */
export async function POST(req) {
    try {
        await connectDB();
        const { id, name, note } = await req.json().catch(() => ({}));
        if (!id || typeof id !== 'string') {
            return NextResponse.json({ success: false, message: 'id is required' }, { status: 400 });
        }

        const call = await altarCallModel.findById(id).catch(() => null);
        if (!call) return NextResponse.json({ success: false, message: 'Altar call not found' }, { status: 404 });
        const { participant, response } = await requireParticipant(req, String(call.roomId));
        if (response) return response;
        const limited = roomWriteLimit(req, { scope: 'altar', roomId: call.roomId, identity: participant.identity, limit: 10 });
        if (limited) return limited;
        const userId = participant.userId || null;
        const displayName = (participant.name || (typeof name === 'string' ? name : '')).toString().trim();
        if (!displayName) {
            return NextResponse.json({ success: false, message: 'name is required' }, { status: 400 });
        }
        if (call.status !== 'active') {
            return NextResponse.json({ success: false, message: 'This altar call has closed.' }, { status: 410 });
        }

        // De-dupe by userId for signed-in responders.
        if (userId) {
            const already = (call.responders || []).some((r) => r.userId === userId);
            if (already) {
                return NextResponse.json({ success: true, alreadyResponded: true }, { status: 200 });
            }
        }
        if ((call.responders || []).length >= 5000) {
            return NextResponse.json({ success: false, message: 'This altar call is full.' }, { status: 429 });
        }

        const responder = {
            userId: userId || null,
            name: displayName.slice(0, 80),
            note: (typeof note === 'string' ? note : '').trim().slice(0, 300),
            respondedAt: new Date(),
        };

        await altarCallModel.findByIdAndUpdate(id, { $push: { responders: responder } });

        // Notify the host so they see the response in the bell even if they're not on the panel.
        if (call.hostUserId && notifyThrottle(`altar:${call.roomId}`)) {
            try {
                await notify({
                    userId: call.hostUserId,
                    type: 'system',
                    title: '✝️ Altar call response',
                    body: `${responder.name} responded — ${call.type}`,
                    link: `/meeting/${call.roomId}`,
                    icon: '✝️',
                });
            } catch (e) {
                console.error('altar.response notify failed:', e?.message);
            }
        }

        return NextResponse.json({ success: true, responder }, { status: 201 });
    } catch (error) {
        console.error('POST /api/v1/altar-call/respond error:', error);
        return NextResponse.json({ success: false, message: 'Could not send your response' }, { status: 500 });
    }
}
