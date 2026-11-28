'use client';

import { useContext, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import axios from 'axios';
import { useUser } from '@clerk/nextjs';
import { ArrowRight, Calendar, Clock, Copy, Globe, Lock, Pencil, Trash2 } from 'lucide-react';
import { WorkspaceContext } from '@/providers/WorkspaceProvider';
import { useToast } from './ui/use-toast';
import Loader from './Loader';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';

export interface RoomCardDetails {
  end_time: string;
  room_id: string;
  start_time: string;
  user_id?: string;
  user_plan?: string;
  _id: string;
  scheduleTime?: string | null;
  description?: string | null;
  status?: 'public' | 'private';
  mode?: 'worship' | 'business' | 'hybrid';
  image?: { url: string | null; public_id: string | null } | null;
  isSchedule?: boolean;
  // Computed by /api/v1/get-rooms.
  hasEnded?: boolean;
  isLive?: boolean;
  isScheduledForFuture?: boolean;
  endedAt?: string | null;
  lastActivityAt?: string | null;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function formatMeetingDate(date: Date) {
  const day = WEEKDAYS[date.getDay()];
  const datePart = date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const timePart = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return { day, datePart, timePart };
}

function relative(date: Date) {
  const ms = date.getTime() - Date.now();
  if (ms <= 0) return 'starting now';
  const mins = Math.floor(ms / 60000);
  const hrs = Math.floor(mins / 60);
  const days = Math.floor(hrs / 24);
  if (days > 0) return `in ${days} day${days === 1 ? '' : 's'}`;
  if (hrs > 0) return `in ${hrs} hour${hrs === 1 ? '' : 's'}`;
  if (mins > 0) return `in ${mins} min`;
  return 'starting now';
}

export function meetingTitle(room: RoomCardDetails) {
  const mode = room.mode || 'worship';
  const fallbackTitle = mode === 'business' ? 'Team meeting'
    : mode === 'hybrid' ? 'Gathering'
    : 'Worship service';
  return (room.description || '').trim() || fallbackTitle;
}

export function inviteLink(roomId: string) {
  // In the browser the share link should point at the origin the user is on
  // (staging/preview/custom domain); fall back to the configured base URL.
  const base = ((typeof window !== 'undefined' ? window.location.origin : '') || process.env.NEXT_PUBLIC_BASE_URL || '').replace(/\/$/, '');
  return `${base}/meeting/${roomId}`;
}

// <input type="datetime-local"> wants local time "YYYY-MM-DDTHH:MM".
function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Shared meeting card (Upcoming + Previous). The cover area is always dark, so
 * it's wrapped in `.zeeshan` to keep its white text white in light theme.
 */
export function MeetingRoomCard({
  room,
  eyebrow,
  footer,
}: {
  room: RoomCardDetails;
  eyebrow: string;
  footer: ReactNode;
}) {
  const dt = new Date(room.scheduleTime || room.start_time);
  const { day, datePart, timePart } = formatMeetingDate(dt);
  const isPublic = room.status === 'public';
  const title = meetingTitle(room);
  const cover = room.image?.url || null;

  return (
    <article className="rounded-2xl border border-white/10 bg-background-3/40 backdrop-blur-xl overflow-hidden hover:border-deep-gold/40 transition group flex flex-col">
      <div className="zeeshan relative h-32 w-full overflow-hidden shrink-0">
        {cover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={cover}
            alt=""
            className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition duration-500"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-royal-purple via-[#3d1d62] to-deep-gold/60" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/40 to-black/50" />

        <div className="absolute top-3 right-3">
          <span
            className={`inline-flex items-center gap-1 text-[10px] uppercase tracking-widest px-2.5 py-1 rounded-full font-bold border ${
              isPublic
                ? 'bg-emerald-600/80 text-white border-emerald-300/60'
                : 'bg-black/60 text-white border-white/40'
            }`}
          >
            {isPublic ? <Globe size={11} /> : <Lock size={11} />}
            {isPublic ? 'Public' : 'Private'}
          </span>
        </div>

        <div className="absolute bottom-3 left-4 right-4">
          <p className="text-[10px] uppercase tracking-[0.25em] text-[#F5C76B] font-bold mb-1">
            {eyebrow}
          </p>
          <h3 className="text-white text-lg font-bold leading-tight line-clamp-2" title={title}>
            {title}
          </h3>
        </div>
      </div>

      <div className="p-4 flex flex-col gap-3 flex-1">
        <div className="flex items-start gap-3">
          <Calendar size={18} className="text-deep-gold mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-white font-semibold truncate">{day}, {datePart}</p>
            <p className="text-white/60 text-sm flex items-center gap-1.5 mt-0.5">
              <Clock size={12} />{timePart}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 mt-auto border-t border-white/5">
          {footer}
        </div>
      </div>
    </article>
  );
}

const CallListUpcoming = () => {
  const [meetings, setMeetings] = useState<RoomCardDetails[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const { user } = useUser();
  const { activeWorkspace } = useContext(WorkspaceContext);
  const { toast } = useToast();

  // Edit dialog state.
  const [editing, setEditing] = useState<RoomCardDetails | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editWhen, setEditWhen] = useState('');
  const [saving, setSaving] = useState(false);
  // Cancel dialog state.
  const [cancelling, setCancelling] = useState<RoomCardDetails | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!user?.id) return;
      setLoading(true);
      try {
        const params = new URLSearchParams({ upcoming: 'true' });
        if (activeWorkspace?._id) params.set('workspace_id', activeWorkspace._id);
        const res = await axios.get(`/api/v1/get-rooms?${params.toString()}`);
        if (!cancelled) setMeetings(res.data?.rooms || []);
      } catch (err) {
        console.error('upcoming load failed', err);
        if (!cancelled) toast({ title: 'Could not load upcoming meetings', variant: 'destructive' });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user?.id, activeWorkspace?._id, reloadKey, toast]);

  const copyLink = async (id: string) => {
    try {
      await navigator.clipboard.writeText(inviteLink(id));
      toast({ title: 'Invite link copied' });
    } catch {
      toast({ title: 'Could not copy', variant: 'destructive' });
    }
  };

  const openEdit = (room: RoomCardDetails) => {
    setEditing(room);
    setEditTitle(room.description || '');
    setEditWhen(toLocalInput(new Date(room.scheduleTime || room.start_time)));
  };

  const saveEdit = async () => {
    if (!editing || saving) return;
    const when = new Date(editWhen);
    if (isNaN(when.getTime()) || when.getTime() <= Date.now()) {
      toast({ title: 'Pick a date and time in the future', variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await axios.put(`/api/v1/create-room?room_id=${encodeURIComponent(editing.room_id)}`, {
        action: 'edit',
        description: editTitle,
        scheduleTime: when.toISOString(),
      });
      toast({ title: 'Meeting updated' });
      setEditing(null);
      setReloadKey((k) => k + 1);
    } catch (e: any) {
      toast({ title: 'Could not update the meeting', description: e?.response?.data?.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const confirmCancel = async () => {
    if (!cancelling || deleting) return;
    setDeleting(true);
    try {
      await axios.delete(`/api/v1/create-room?room_id=${encodeURIComponent(cancelling.room_id)}`);
      setMeetings((cur) => cur.filter((m) => m.room_id !== cancelling.room_id));
      toast({ title: 'Meeting cancelled' });
      setCancelling(null);
    } catch (e: any) {
      toast({ title: 'Could not cancel the meeting', description: e?.response?.data?.message, variant: 'destructive' });
    } finally {
      setDeleting(false);
    }
  };

  if (loading && meetings.length === 0) return <Loader />;

  if (meetings.length === 0) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="text-center max-w-sm">
          <div className="mx-auto mb-4 w-14 h-14 rounded-full bg-deep-gold/10 border border-deep-gold/30 flex items-center justify-center">
            <Calendar size={26} className="text-deep-gold" />
          </div>
          <h2 className="text-white text-2xl font-semibold">Nothing scheduled</h2>
          <p className="text-white/55 mt-1.5 text-sm">
            Schedule a service or meeting and it will appear here.
          </p>
          <Link
            href="/dashboard/create-meeting?schedule=open"
            className="btn-primary-worship mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-full font-semibold text-sm"
          >
            <Calendar size={16} />
            Schedule a Meeting
          </Link>
        </div>
      </div>
    );
  }

  // Earliest first.
  const sorted = [...meetings].sort((a, b) => {
    const ta = new Date(a.scheduleTime || a.start_time).getTime();
    const tb = new Date(b.scheduleTime || b.start_time).getTime();
    return ta - tb;
  });

  // Only the creator gets edit/cancel controls here (the server also lets
  // workspace managers do it, and enforces it either way).
  const canManage = (room: RoomCardDetails) => !!user?.id && room.user_id === user.id;

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5 max-w-7xl mx-auto w-full px-2">
        {sorted.map((room) => (
          <MeetingRoomCard
            key={room.room_id}
            room={room}
            eyebrow={relative(new Date(room.scheduleTime || room.start_time))}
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
                  {canManage(room) && (
                    <>
                      <button
                        onClick={() => openEdit(room)}
                        className="meeting-card-action"
                        title="Edit meeting"
                      >
                        <Pencil size={12} /> Edit
                      </button>
                      <button
                        onClick={() => setCancelling(room)}
                        className="meeting-card-action meeting-card-action--danger"
                        title="Cancel meeting"
                      >
                        <Trash2 size={12} /> Cancel
                      </button>
                    </>
                  )}
                </div>
                <span className="zeeshan">
                <Link
                  href={`/dashboard/beforemeet/${room.room_id}`}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-gradient-to-r from-royal-purple to-deep-gold text-white text-sm font-semibold hover:brightness-110 transition shadow-lg shadow-royal-purple/20"
                >
                  Open lobby <ArrowRight size={14} />
                </Link>
                </span>
              </>
            }
          />
        ))}
      </div>

      <Dialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent className="bg-white text-black">
          <DialogHeader>
            <DialogTitle>Edit meeting</DialogTitle>
            <DialogDescription>Change the title or the scheduled time.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <label className="text-sm font-medium text-gray-700" htmlFor="edit-meeting-title">Title</label>
            <input
              id="edit-meeting-title"
              type="text"
              value={editTitle}
              maxLength={500}
              onChange={(e) => setEditTitle(e.target.value)}
              className="rounded-md border border-gray-300 px-3 py-2 text-black outline-none focus:border-[#1a73e8]"
            />
            <label className="text-sm font-medium text-gray-700" htmlFor="edit-meeting-when">Date &amp; time</label>
            <input
              id="edit-meeting-when"
              type="datetime-local"
              value={editWhen}
              onChange={(e) => setEditWhen(e.target.value)}
              className="rounded-md border border-gray-300 px-3 py-2 text-black outline-none focus:border-[#1a73e8]"
            />
          </div>
          <DialogFooter>
            <button
              type="button"
              className="rounded-md border border-gray-300 px-4 py-2 text-sm text-gray-700"
              onClick={() => setEditing(null)}
            >
              Close
            </button>
            <button
              type="button"
              className="rounded-md bg-[#1a73e8] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              onClick={saveEdit}
              disabled={saving}
            >
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!cancelling} onOpenChange={(o) => { if (!o) setCancelling(null); }}>
        <DialogContent className="bg-white text-black">
          <DialogHeader>
            <DialogTitle>Cancel this meeting?</DialogTitle>
            <DialogDescription>
              {cancelling ? `"${meetingTitle(cancelling)}" will be removed and its invite link will stop working.` : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              type="button"
              className="rounded-md border border-gray-300 px-4 py-2 text-sm text-gray-700"
              onClick={() => setCancelling(null)}
            >
              Keep meeting
            </button>
            <button
              type="button"
              className="rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              onClick={confirmCancel}
              disabled={deleting}
            >
              {deleting ? 'Cancelling…' : 'Cancel meeting'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default CallListUpcoming;
