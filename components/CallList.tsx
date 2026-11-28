'use client';

import Loader from './Loader';
import { useGetCalls, RoomRecording } from '@/hooks/useGetCalls';
import MeetingCard from './MeetingCard';
import { useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import axios from 'axios';
import { useUser } from '@clerk/nextjs';
import { ArrowRight, Copy, History, Trash2 } from 'lucide-react';
import { WorkspaceContext } from '@/providers/WorkspaceProvider';
import { useToast } from './ui/use-toast';
import { MeetingRoomCard, RoomCardDetails, inviteLink, meetingTitle } from './CallListUpcoming';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';

export interface IRoomDetails {
  end_time: string;
  room_id: string;
  start_time: string;
  user_id?: string;
  user_plan: string;
  __v: number;
  _id: string;
  image?: { url: string, public_id: string }
  description?: string;
  user?: {
    avatar: string,
    name: string
  }
  scheduleTime?: string;
}

/** Started, not ended, but nobody has been connected recently (not live). */
function isInactive(room: RoomCardDetails) {
  return !room.isLive && !room.hasEnded && !room.endedAt && !!room.lastActivityAt;
}

function statusLabel(room: RoomCardDetails) {
  if (room.isLive) return 'Live now';
  if (room.hasEnded || room.endedAt) return 'Ended';
  if (isInactive(room)) return 'Inactive';
  return 'Not started';
}

const CallList = ({ type }: { type: 'ended' | 'upcoming' | 'recordings' }) => {
  const { callRecordings, isLoading } = useGetCalls();
  const [meetings, setMeetings] = useState<RoomCardDetails[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(type !== 'recordings');
  const { user } = useUser();
  const { activeWorkspace } = useContext(WorkspaceContext);
  const { toast } = useToast();
  const recordings: RoomRecording[] = callRecordings || [];
  const [reloadKey, setReloadKey] = useState(0);
  // Delete dialog state (Previous meetings).
  const [deletingRoom, setDeletingRoom] = useState<RoomCardDetails | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    if (type === 'recordings' || !user?.id) return;
    let cancelled = false;
    (async () => {
      setRoomsLoading(true);
      try {
        // Scope comes from the session (+ workspace membership) on the server.
        const params = new URLSearchParams();
        if (type === 'upcoming') params.set('upcoming', 'true');
        if (activeWorkspace?._id) params.set('workspace_id', activeWorkspace._id);
        const res = await axios.get(`/api/v1/get-rooms?${params.toString()}`);
        if (!cancelled) setMeetings(res.data?.rooms || []);
      } catch (error) {
        console.error(error);
        if (!cancelled) toast({ title: 'Could not load meetings', variant: 'destructive' });
      } finally {
        if (!cancelled) setRoomsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user?.id, type, activeWorkspace?._id, toast, reloadKey]);

  if (isLoading || (type !== 'recordings' && roomsLoading && meetings.length === 0)) return <Loader />;

  const getNoCallsMessage = () => {
    switch (type) {
      case 'ended':
        return 'No Previous Meetings';
      case 'upcoming':
        return 'No Upcoming Meetings';
      case 'recordings':
        return 'No Recordings';
      default:
        return '';
    }
  };

  const noCallsMessage = getNoCallsMessage();

  if (type === 'recordings') {
    return (
      <div className='flex items-center justify-center flex-wrap gap-5'>
        {recordings.length > 0 ? (
          recordings.map((recording: RoomRecording) => (
            <MeetingCard
              key={recording._id}
              icon="/icons/recordings.svg"
              title={recording.title?.substring(0, 20) || 'Recording'}
              date={new Date(recording.startedAt).toLocaleString()}
              isPreviousMeeting={true}
              link={recording.fileUrl || ''}
              handleClick={() => {
                if (recording.fileUrl && /^https?:\/\//i.test(recording.fileUrl)) {
                  window.open(recording.fileUrl, '_blank', 'noopener');
                }
              }}
              buttonText="Play"
              buttonIcon1="/icons/play.svg"
            />
          ))
        ) : (
          <div className='flex items-center justify-center h-[60vh]'>
            <h2 className='text-white/90 text-4xl'>{noCallsMessage}</h2>
          </div>
        )}
      </div>
    );
  }

  if (meetings.length === 0) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-center max-w-sm">
          <div className="mx-auto mb-4 w-14 h-14 rounded-full bg-deep-gold/10 border border-deep-gold/30 flex items-center justify-center">
            <History size={26} className="text-deep-gold" />
          </div>
          <h2 className="text-white text-2xl font-semibold">{noCallsMessage}</h2>
          <p className="text-white/55 mt-1.5 text-sm">Meetings you&apos;ve held will appear here.</p>
        </div>
      </div>
    );
  }

  // Most recent first.
  const sorted = [...meetings].sort((a, b) => {
    const ta = new Date(a.scheduleTime || a.start_time).getTime();
    const tb = new Date(b.scheduleTime || b.start_time).getTime();
    return tb - ta;
  });

  const copyLink = async (id: string) => {
    try {
      await navigator.clipboard.writeText(inviteLink(id));
      toast({ title: 'Invite link copied' });
    } catch {
      toast({ title: 'Could not copy', variant: 'destructive' });
    }
  };

  // Only the creator gets Delete here (the server also lets workspace
  // managers do it, and enforces it either way). Personal rooms are permanent
  // and live meetings must be ended first.
  const canDelete = (room: RoomCardDetails) =>
    !!user?.id && room.user_id === user.id && room.room_id !== room.user_id && !room.isLive;

  const confirmDelete = async () => {
    if (!deletingRoom || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await axios.delete(`/api/v1/create-room?room_id=${encodeURIComponent(deletingRoom.room_id)}`);
      setMeetings((cur) => cur.filter((m) => m.room_id !== deletingRoom.room_id));
      toast({ title: 'Meeting deleted' });
      setDeletingRoom(null);
      setReloadKey((k) => k + 1);
    } catch (e: any) {
      toast({ title: 'Could not delete the meeting', description: e?.response?.data?.message, variant: 'destructive' });
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <>
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5 max-w-7xl mx-auto w-full px-2">
      {sorted.map((room) => (
        <MeetingRoomCard
          key={room.room_id}
          room={room}
          eyebrow={statusLabel(room)}
          footer={
            <>
              <div className="flex flex-wrap items-center gap-1">
                <button
                  onClick={() => copyLink(room.room_id)}
                  className="meeting-card-action"
                  title="Copy invite link"
                >
                  <Copy size={12} /> Copy link
                </button>
                {canDelete(room) && (
                  <button
                    onClick={() => setDeletingRoom(room)}
                    className="meeting-card-action meeting-card-action--danger"
                    title="Delete meeting"
                  >
                    <Trash2 size={12} /> Delete
                  </button>
                )}
              </div>
              {(room.isLive || isInactive(room)) && (
                <span className="zeeshan">
                  <Link
                    href={`/meeting/${room.room_id}`}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-gradient-to-r from-royal-purple to-deep-gold text-white text-sm font-semibold hover:brightness-110 transition"
                  >
                    Rejoin <ArrowRight size={14} />
                  </Link>
                </span>
              )}
            </>
          }
        />
      ))}
    </div>

    <Dialog open={!!deletingRoom} onOpenChange={(o) => { if (!o) setDeletingRoom(null); }}>
      <DialogContent className="bg-white text-black">
        <DialogHeader>
          <DialogTitle>Delete this meeting?</DialogTitle>
          <DialogDescription>
            {deletingRoom
              ? `"${meetingTitle(deletingRoom)}" will be removed from your meetings with its chat, notes and altar calls, and its invite link will stop working. Recordings, donations and prayer requests are kept.`
              : ''}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <button
            type="button"
            className="rounded-md border border-gray-300 px-4 py-2 text-sm text-gray-700"
            onClick={() => setDeletingRoom(null)}
          >
            Keep meeting
          </button>
          <button
            type="button"
            className="rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            onClick={confirmDelete}
            disabled={deleteBusy}
          >
            {deleteBusy ? 'Deleting…' : 'Delete meeting'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
};

export default CallList;
