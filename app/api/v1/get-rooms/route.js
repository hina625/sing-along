const { NextResponse } = require("next/server")
import connectDB from '@/lib/connnectDB'
import roomModel, { roomLifecycle, HARD_ENDED_REASONS } from '@/lib/roomModel';
import { clerkClient } from '@clerk/nextjs/server';
import { requireUser, requireMember, publicRoom } from '@/lib/auth';

/**
 * GET /api/v1/get-rooms
 *   ?public=true                 public, upcoming meetings (anyone). No passcodes,
 *                                no creator ids.
 *   ?upcoming=true               scheduled meetings that haven't started
 *   (default)                    started / past meetings (incl. scheduled ones
 *                                whose time has passed)
 *   &workspace_id=<id>           scope to a workspace (caller needs meetings:view)
 *
 * Non-public listings require a signed-in caller and are scoped to the
 * workspace (member check) or to the caller's own rooms. `user_id` is accepted
 * for old clients but ignored — the scope always comes from the session.
 * Passcodes are never returned.
 */

const NOT_BREAKOUT = { $not: /-bo-\d+$/ };

function decorate(room) {
  const { passcode, ...rest } = room;
  const { isScheduledForFuture, hasEnded, isLive } = roomLifecycle(room);
  return { ...rest, hasPasscode: !!passcode, isScheduledForFuture, hasEnded, isLive };
}

export const GET = async (req) => {
  try {
    await connectDB()
    const { searchParams } = new URL(req.url);
    const upcoming = searchParams.get('upcoming');
    const ispublic = searchParams.get('public');
    const workspace_id = searchParams.get('workspace_id');

    if (ispublic) {
      const now = new Date();
      now.setHours(now.getHours() - 2);
      const rooms = await roomModel
        .find({ scheduleTime: { $gt: now }, status: 'public', room_id: NOT_BREAKOUT })
        .sort({ scheduleTime: 1 })
        .limit(100)
        .lean();

      const userCache = new Map();
      const out = [];
      for (const room of rooms) {
        if (room.endedAt && HARD_ENDED_REASONS.includes(room.endedReason)) continue;
        let user = userCache.get(room.user_id);
        if (user === undefined) {
          try {
            const userdetail = await (await clerkClient()).users.getUser(room.user_id);
            user = {
              avatar: userdetail.imageUrl,
              name: `${userdetail.firstName || ''} ${userdetail.lastName || ''}`.trim(),
            };
          } catch {
            user = null;
          }
          userCache.set(room.user_id, user);
        }
        out.push({ ...publicRoom(room), user: user || { avatar: null, name: '' } });
      }
      return NextResponse.json({ success: true, rooms: out }, { status: 200 });
    }

    const { userId, error } = requireUser(req);
    if (error) return error;

    // Scoping rule (never an empty filter):
    //   - workspace_id given → every room in the workspace, for members with
    //     meetings:view.
    //   - otherwise → rooms the caller created.
    let baseFilter;
    if (workspace_id) {
      const denied = await requireMember(workspace_id, userId, 'meetings', 'view');
      if (denied) return denied;
      baseFilter = { workspaceId: workspace_id };
    } else {
      baseFilter = { user_id: userId };
    }

    const now = new Date();
    let rooms;
    if (upcoming) {
      rooms = await roomModel.find({
        ...baseFilter,
        room_id: NOT_BREAKOUT,
        isSchedule: true,
        scheduleTime: { $gt: now },
      }).sort({ scheduleTime: 1 }).limit(200).lean();
    } else {
      rooms = await roomModel.find({
        ...baseFilter,
        room_id: NOT_BREAKOUT,
        $or: [
          { isSchedule: false },
          { isSchedule: { $exists: false } },
          { isSchedule: true, scheduleTime: { $lte: now } },
        ],
      }).sort({ start_time: -1 }).limit(200).lean();
    }

    return NextResponse.json({ success: true, rooms: rooms.map(decorate) }, { status: 200 });
  } catch (error) {
    console.error('GET /api/v1/get-rooms error:', error);
    return NextResponse.json({ success: false, message: 'Could not load meetings' }, { status: 500 })
  }

}
