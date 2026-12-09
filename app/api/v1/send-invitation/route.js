const { NextResponse } = require("next/server")
import connectDB from '@/lib/connnectDB'
import { isIdString } from '@/lib/requestGuards';
import roomModel from '@/lib/roomModel';
import sendEmail from '@/lib/sendEmail'
import { clerkClient } from '@clerk/nextjs/server';
import { requireUser, isRoomHost, forbidden } from '@/lib/auth';
import { SITE_URL } from '@/lib/siteUrl';

/**
 * POST /api/v1/send-invitation  { room_id, emails: string[] }
 *
 * Signed-in host of the room only (`user_id` in the body is ignored — the
 * sender is the session user). At most MAX_RECIPIENTS valid, de-duplicated
 * addresses per request, and at most MAX_PER_HOUR recipients per sender per
 * hour (in-memory, per server instance).
 */

const MAX_RECIPIENTS = 20;
const MAX_PER_HOUR = 100;
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
const sentLog = new Map(); // userId → number[] (timestamps, one per recipient)

function formatDate(datestring) {
    if (!datestring) return 'Anytime — meeting room is open';
    const date = new Date(datestring);
    if (isNaN(date.getTime())) return 'Anytime — meeting room is open';
    let year = date.getFullYear();
    let month = String(date.getMonth() + 1).padStart(2, '0'); // Months are 0-indexed
    let day = String(date.getDate()).padStart(2, '0');

    let hours = String(date.getHours()).padStart(2, '0');
    let minutes = String(date.getMinutes()).padStart(2, '0');

    return `${year}-${month}-${day} ${hours}:${minutes}`;
}

export const POST = async (req) => {
    try {
        const { userId, error } = requireUser(req);
        if (error) return error;

        const { room_id, emails } = await req.json().catch(() => ({}));
        if (!isIdString(room_id)) return NextResponse.json({ success: false, message: 'Invalid room id' }, { status: 400 });
        if (!room_id || !Array.isArray(emails)) {
            return NextResponse.json({ success: false, message: 'room_id and emails are required' }, { status: 400 });
        }

        // Normalise + de-dupe; drop anything that isn't a plain email address.
        const recipients = [...new Set(
            emails
                .filter((e) => typeof e === 'string')
                .map((e) => e.trim().toLowerCase())
                .filter((e) => e.length <= 254 && EMAIL_RE.test(e))
        )];
        if (recipients.length === 0) {
            return NextResponse.json({ success: false, message: 'Add at least one valid email address' }, { status: 400 });
        }
        if (recipients.length > MAX_RECIPIENTS) {
            return NextResponse.json(
                { success: false, message: `You can invite up to ${MAX_RECIPIENTS} people at a time` },
                { status: 400 }
            );
        }

        await connectDB()
        const roomdetails = await roomModel.findOne({ room_id }).lean();
        if (!roomdetails) {
            return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
        }
        if (!(await isRoomHost(roomdetails, userId))) {
            return forbidden('Only the host can send invitations');
        }

        const now = Date.now();
        const recent = (sentLog.get(userId) || []).filter((t) => now - t < 60 * 60 * 1000);
        if (recent.length + recipients.length > MAX_PER_HOUR) {
            return NextResponse.json(
                { success: false, message: 'Invitation limit reached. Please try again later.' },
                { status: 429 }
            );
        }
        sentLog.set(userId, [...recent, ...recipients.map(() => now)]);

        let senderName = '';
        try {
            const userdetail = await (await clerkClient()).users.getUser(userId);
            senderName = `${userdetail.firstName || ''} ${userdetail.lastName || ''}`.trim();
        } catch { /* fall back to a generic sign-off */ }

        // Personal rooms (created lazily) don't have a scheduleTime — fall back
        // to start_time so the email still shows a sensible date.
        const dateForEmail = roomdetails.scheduleTime || roomdetails.start_time;
        const meesage = `
Hello,

I hope this message finds you well! I would like to invite you to a meeting.

Meeting Details:

Date: ${formatDate(dateForEmail)}
Link: ${SITE_URL}/meeting/${room_id}

Your insights and contributions would be greatly valued, and I believe this meeting will be beneficial for all participants.

Please let me know if you can attend. Feel free to reach out if you have any questions or if there are additional topics you would like to discuss.

Looking forward to your response!

Best regards,
${senderName || 'Your host'}

     `
        // Send in batches of 10. sendEmail throws on failure — collect which
        // addresses failed instead of reporting a false success.
        const failed = [];
        for (let i = 0; i < recipients.length; i += 10) {
            const batch = recipients.slice(i, i + 10);
            const results = await Promise.allSettled(
                batch.map((email) => sendEmail(email, `You're Invited to a Meeting.`, meesage))
            );
            results.forEach((r, idx) => { if (r.status === 'rejected') failed.push(batch[idx]); });
        }
        const sent = recipients.length - failed.length;
        if (sent === 0) {
            return NextResponse.json(
                { success: false, sent: 0, failed, message: 'Could not send the invitations. Please try again.' },
                { status: 502 }
            );
        }
        return NextResponse.json(
            {
                success: true,
                sent,
                failed,
                ...(failed.length ? { message: `Sent ${sent} of ${recipients.length}. Could not reach: ${failed.join(', ')}` } : {}),
            },
            { status: 200 }
        );
    } catch (error) {
        console.error('POST /api/v1/send-invitation error:', error);
        return NextResponse.json({ success: false, message: 'Could not send invitations. Please try again.' }, { status: 500 })
    }
}
