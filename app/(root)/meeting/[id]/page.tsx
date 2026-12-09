'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useUser } from '@clerk/nextjs';
import axios from 'axios';
import { useToast } from '@/components/ui/use-toast';
import { useParams, useRouter } from 'next/navigation';
import { Mic2, Calendar, User as UserIcon, Lock, Globe, AlertTriangle, Clock, Hourglass } from 'lucide-react';
import LiveKitMeeting from '@/components/LiveKitMeeting';
import Loader from '@/components/Loader';

interface TypeParams { id: string }

interface CountdownTimerProps { endTime: string }

const CountdownTimer: React.FC<CountdownTimerProps> = ({ endTime }) => {
  const { toast } = useToast();
  const router = useRouter();
  useEffect(() => {
    const interval = setInterval(() => {
      const now = new Date();
      const timeLeft = new Date(endTime).getTime() - now.getTime();
      if (timeLeft <= 0) {
        toast({ title: 'Meeting has ended.', duration: 5000 });
        clearInterval(interval);
        router.push('/?show_feedback=1');
        return;
      }
      const minutes = Math.floor(timeLeft / 60000);
      const seconds = Math.floor((timeLeft % 60000) / 1000);
      if ([1, 2, 5].includes(minutes) && seconds === 0) {
        toast({ title: `Less than ${minutes} minute${minutes === 1 ? '' : 's'} left.`, duration: 5000 });
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [endTime, toast, router]);
  return null;
};

export interface IRoomDetails {
  end_time: string;
  room_id: string;
  start_time: string;
  user_id?: string; // only returned to the host
  user_plan: string;
  __v: number;
  _id: string;
  status?: 'private' | 'public';
  // Passcode value is never sent to the client; only the flag.
  passcodeEnabled?: boolean;
}

interface MeetingInfo {
  exists: boolean;
  title: string | null;
  hostFirstName: string | null;
  scheduleTime: string | null;
  startTime: string | null;
  endTime: string | null;
  isScheduledForFuture: boolean;
  hasEnded: boolean;
  isLive: boolean;
  visibility: 'private' | 'public';
  mode: 'worship' | 'business' | 'hybrid';
}

const MODE_LABEL: Record<string, { eyebrow: string; pill: string; emoji: string }> = {
  worship:  { eyebrow: 'Live meeting',   pill: 'Meeting',   emoji: '💼' },
  business: { eyebrow: 'Live meeting',   pill: 'Meeting',   emoji: '💼' },
  // 'hybrid' is the both-toolsets room shape — the default for community workspaces.
  hybrid:   { eyebrow: 'Live gathering', pill: 'Gathering', emoji: '🌍' },
};

type WaitState = 'idle' | 'waiting' | 'admitted' | 'denied' | 'expired';

const MeetingPage = () => {
  // Route params come from useParams(): since Next 15 the `params` prop is a Promise.
  const params = useParams<{ id: string }>() as TypeParams;
  const [guestName, setGuestName] = useState('');
  const [signedInName, setSignedInName] = useState('');
  const [joining, setJoining] = useState(false);
  const { user, isLoaded } = useUser();

  // Prefill the editable name input for signed-in users from sessionStorage
  // (set by the create/join modal) with a fall-through to the Clerk profile.
  useEffect(() => {
    if (!user) return;
    let stored = '';
    try { stored = sessionStorage.getItem('pendingDisplayName') || ''; } catch {}
    const initial = stored.trim() || user.fullName || user.username || user.primaryEmailAddress?.emailAddress || `User-${user.id.slice(-4)}`;
    setSignedInName((prev) => prev || initial);
  }, [user]);
  const [roomDetails, setRoomDetails] = useState<IRoomDetails>();
  const [info, setInfo] = useState<MeetingInfo | null>(null);
  const [infoLoading, setInfoLoading] = useState(true);

  // Admission state — guests need an admit_key from /api/v1/waiting-room
  // before the LiveKit token route will issue them a JWT. The host gets
  // an immediate 'admitted' shortcut on the server.
  const [waitState, setWaitState] = useState<WaitState>('idle');
  const [admitKey, setAdmitKey] = useState<string | null>(null);

  // Passcode entry (only relevant when the room is passcode-protected and the
  // viewer isn't the host). joinError surfaces a wrong/missing passcode.
  const [passcode, setPasscode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  const router = useRouter();

  // Host-ness is decided by the server from the Clerk session (create-room GET
  // never exposes the creator id to non-hosts).
  const [isHostOfThisRoom, setIsHostOfThisRoom] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [restarting, setRestarting] = useState(false);

  useEffect(() => {
    if (!isLoaded) return;
    let cancelled = false;
    const load = async () => {
      try {
        setInfoLoading(true);
        const id = encodeURIComponent(params.id);
        const [det, meta] = await Promise.all([
          axios.get(`/api/v1/create-room?room_id=${id}`),
          axios.get(`/api/v1/meeting-info?room_id=${id}`),
        ]);
        if (cancelled) return;
        setRoomDetails(det.data?.room || undefined);
        setIsHostOfThisRoom(!!det.data?.isHost);
        if (meta.data?.success) setInfo(meta.data as MeetingInfo);
      } catch (err) {
        console.error('Failed to load meeting info', err);
      } finally {
        if (!cancelled) setInfoLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [params.id, isLoaded, user?.id, reloadKey]);

  // Host only: start (or restart) an ended / not-yet-started meeting.
  const restartMeeting = async () => {
    if (restarting) return;
    setRestarting(true);
    setJoinError(null);
    try {
      await axios.put(`/api/v1/create-room?room_id=${encodeURIComponent(params.id)}`, { action: 'start' });
      setReloadKey((k) => k + 1);
    } catch (e: any) {
      setJoinError(e?.response?.data?.message || 'Could not start the meeting. Please try again.');
    } finally {
      setRestarting(false);
    }
  };

  const identity = useMemo(() => {
    if (user) return signedInName.trim() || user.fullName || user.username || `User-${user.id.slice(-4)}`;
    return guestName.trim();
  }, [user, signedInName, guestName]);

  // The host bypasses the passcode; everyone else must enter it when set.
  const needsPasscode = !!roomDetails?.passcodeEnabled && !isHostOfThisRoom;

  // Poll while waiting. Owned entirely by the effect so React's cleanup
  // can't race-kill an interval that was just started elsewhere.
  useEffect(() => {
    if (waitState !== 'waiting' || !admitKey) return;

    let cancelled = false;
    const tick = async () => {
      try {
        const res = await fetch(
          `/api/v1/waiting-room?room_id=${encodeURIComponent(params.id)}&key=${encodeURIComponent(admitKey)}`,
          { cache: 'no-store' }
        );
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        // 404: the request expired or the meeting was ended and removed.
        if (res.status === 404) { setWaitState('expired'); return; }
        if (!data?.success) return;
        if (data.status === 'admitted') setWaitState('admitted');
        else if (data.status === 'denied') setWaitState('denied');
      } catch {
        /* transient — retry next tick */
      }
    };
    tick();
    const id = setInterval(tick, 3000);
    return () => { cancelled = true; clearInterval(id); };
  }, [waitState, admitKey, params.id]);

  const knock = async (displayName: string) => {
    setJoining(true);
    setJoinError(null);
    try {
      // Breakout child rooms prove admission to the parent with the admit key
      // we were given there (signed-in users are also recognised server-side).
      let parentKey: string | undefined;
      try {
        const parent = new URLSearchParams(window.location.search).get('parent');
        if (parent) parentKey = sessionStorage.getItem(`sa-admit:${parent}`) || undefined;
      } catch { /* storage unavailable */ }
      // Identity comes from the Clerk session cookie, never from the body.
      const res = await fetch('/api/v1/waiting-room', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          room_id: params.id,
          displayName,
          passcode: passcode.trim() || undefined,
          parentKey,
        }),
      });
      const data = await res.json();
      if (!data?.success || !data?.key) {
        // Surface passcode / ended / rate-limit problems inline so the user
        // can correct and retry.
        if (data?.message && res.status < 500) {
          setJoinError(data.message);
          setWaitState('idle');
          return;
        }
        throw new Error(data?.message || 'Could not request entry');
      }
      setAdmitKey(data.key);
      try { sessionStorage.setItem(`sa-admit:${params.id}`, data.key); } catch { /* ignore */ }
      setWaitState(data.status === 'admitted' ? 'admitted' : 'waiting');
    } catch (err) {
      console.error('knock failed', err);
      setJoinError('Could not request entry. Please try again.');
      setWaitState('idle');
    } finally {
      setJoining(false);
    }
  };

  const handleGuestJoin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!guestName.trim() || joining) return;
    await knock(guestName.trim());
  };

  const handleSignedInJoin = async () => {
    if (joining) return;
    await knock(identity);
  };

  if (!isLoaded || infoLoading) return <Loader />;

  // Once admitted (or host bypass), drop straight into LiveKit.
  if (waitState === 'admitted') {
    return (
      <div className="h-screen w-full relative overflow-hidden">
        <LiveKitMeeting
          key={params.id}
          room={params.id}
          identity={identity}
          userId={user?.id}
          admitKey={admitKey || undefined}
          onDisconnected={() => router.push('/?show_feedback=1')}
        />
        {(info?.endTime || roomDetails?.end_time) && (
          <CountdownTimer endTime={(info?.endTime || roomDetails?.end_time) as string} />
        )}
      </div>
    );
  }

  // === Landing page (signed-in OR guest) ===
  return (
    <div className="join-landing">
      <div className="light-ray-container" aria-hidden />

      <div className="join-card">
        {/* Meeting header */}
        <div className="join-card-head">
          <div className="join-card-eyebrow">
            <Mic2 size={14} />
            <span>
              {(() => {
                const m = MODE_LABEL[info?.mode || 'worship'];
                if (info?.isScheduledForFuture) return `Upcoming ${m.pill.toLowerCase()}`;
                if (info?.isLive) return m.eyebrow;
                return `${m.pill} room`;
              })()}
            </span>
          </div>
          <h1 className="join-card-title">
            {info?.title || (info?.hostFirstName
              ? `${info.hostFirstName}'s meeting room`
              : 'SingAlong Connect Meeting')}
          </h1>
          {info?.hostFirstName && (
            <p className="join-card-host">
              <UserIcon size={12} /> Hosted by <span>{info.hostFirstName}</span>
            </p>
          )}
          <div className="join-card-meta">
            {info?.mode && (
              <span className="join-card-pill">
                <span aria-hidden>{MODE_LABEL[info.mode].emoji}</span> {MODE_LABEL[info.mode].pill}
              </span>
            )}
            {info?.scheduleTime && (
              <span className="join-card-pill"><Calendar size={12} /> {new Date(info.scheduleTime).toLocaleString()}</span>
            )}
            {info?.visibility && (
              <span className="join-card-pill">
                {info.visibility === 'public' ? <Globe size={12} /> : <Lock size={12} />} {info.visibility}
              </span>
            )}
          </div>
        </div>

        {/* === State branches === */}
        {!info?.exists ? (
          <div className="join-state-error">
            <AlertTriangle size={28} className="text-[#F57C00]" />
            <h3>Worship room not found</h3>
            <p>The link may be invalid or the service has been removed.</p>
            <button type="button" className="hero-quick-link hero-quick-link-gold mt-2" onClick={() => router.push(user ? '/dashboard' : '/')}>
              {user ? 'Go to dashboard' : 'Go to home page'}
            </button>
          </div>
        ) : info.hasEnded ? (
          <div className="join-state-error">
            <Clock size={28} className="text-white/60" />
            <h3>This service has ended</h3>
            <p>If a recording was made, it will appear in your dashboard.</p>
            {isHostOfThisRoom && (
              <button
                type="button"
                className="hero-start-worship mt-2"
                onClick={restartMeeting}
                disabled={restarting}
              >
                <Mic2 size={20} />{restarting ? 'Starting…' : 'Start the meeting again'}
              </button>
            )}
            {joinError && <p className="join-passcode-error">{joinError}</p>}
            <button type="button" className="hero-quick-link hero-quick-link-gold mt-2" onClick={() => router.push(user ? '/dashboard' : '/')}>
              {user ? 'Go to dashboard' : 'Go to home page'}
            </button>
          </div>
        ) : waitState === 'waiting' ? (
          <div className="join-state-soon">
            <Hourglass size={28} className="text-white/60" />
            <h3>Waiting for the host to let you in</h3>
            <p>
              {info.hostFirstName ? `${info.hostFirstName} has been notified` : 'The host has been notified'} that{' '}
              <span className="font-medium">{identity}</span> is here. You&apos;ll join automatically once approved.
            </p>
            <button
              type="button"
              className="hero-quick-link mt-3"
              onClick={() => { setWaitState('idle'); setAdmitKey(null); }}
            >
              Cancel
            </button>
          </div>
        ) : waitState === 'expired' ? (
          <div className="join-state-error">
            <AlertTriangle size={28} className="text-[#F57C00]" />
            <h3>Your request to join has expired</h3>
            <p>The meeting may have ended. Check with the host, then try again.</p>
            <button
              type="button"
              className="hero-quick-link hero-quick-link-gold mt-2"
              onClick={() => { setWaitState('idle'); setAdmitKey(null); }}
            >
              Try again
            </button>
          </div>
        ) : waitState === 'denied' ? (
          <div className="join-state-error">
            <AlertTriangle size={28} className="text-[#F57C00]" />
            <h3>Host did not let you in</h3>
            <p>You can ask the host directly and try again.</p>
            <button
              type="button"
              className="hero-quick-link hero-quick-link-gold mt-2"
              onClick={() => { setWaitState('idle'); setAdmitKey(null); }}
            >
              Try again
            </button>
          </div>
        ) : info.isScheduledForFuture ? (
          <div className="join-state-soon">
            <h3>Service starts {info.scheduleTime ? new Date(info.scheduleTime).toLocaleString() : 'soon'}</h3>
            <p>You&apos;re early — refresh closer to the start time, or join now to test your audio &amp; video.</p>
            {user ? (
              <>
                <div className="join-guest-form" style={{ marginBottom: 0 }}>
                  <label htmlFor="signedInNameEarly" className="join-guest-label">Your display name</label>
                  <input
                    id="signedInNameEarly"
                    type="text"
                    placeholder="How you'll appear in the meeting"
                    value={signedInName}
                    onChange={(e) => setSignedInName(e.target.value)}
                    className="join-guest-input"
                    autoComplete="off"
                    minLength={2}
                  />
                </div>
                {needsPasscode && (
                  <PasscodeField
                    passcode={passcode}
                    setPasscode={(v) => { setPasscode(v); setJoinError(null); }}
                    error={joinError}
                    onEnter={handleSignedInJoin}
                  />
                )}
                <button
                  type="button"
                  className="hero-start-worship mt-3"
                  onClick={handleSignedInJoin}
                  disabled={joining || signedInName.trim().length < 2 || (needsPasscode && !passcode.trim())}
                >
                  <Mic2 size={20} />{joining ? 'Requesting…' : 'Enter early'}
                </button>
              </>
            ) : (
              <GuestForm
                guestName={guestName}
                setGuestName={setGuestName}
                onSubmit={handleGuestJoin}
                joining={joining}
                onSignIn={() => router.push(`/sign-in?redirect_url=${encodeURIComponent(typeof window !== 'undefined' ? window.location.href : '')}`)}
                needsPasscode={needsPasscode}
                passcode={passcode}
                setPasscode={(v) => { setPasscode(v); setJoinError(null); }}
                joinError={joinError}
              />
            )}
          </div>
        ) : user ? (
          <div className="join-action-block">
            <div className="join-guest-form" style={{ marginBottom: 0 }}>
              <label htmlFor="signedInName" className="join-guest-label">Your display name</label>
              <input
                id="signedInName"
                type="text"
                placeholder="How you'll appear in the meeting"
                value={signedInName}
                onChange={(e) => setSignedInName(e.target.value)}
                className="join-guest-input"
                autoComplete="off"
                minLength={2}
              />
            </div>
            {needsPasscode && (
              <PasscodeField
                passcode={passcode}
                setPasscode={(v) => { setPasscode(v); setJoinError(null); }}
                error={joinError}
                onEnter={handleSignedInJoin}
              />
            )}
            <button
              type="button"
              className="hero-start-worship"
              onClick={handleSignedInJoin}
              disabled={joining || signedInName.trim().length < 2 || (needsPasscode && !passcode.trim())}
            >
              <Mic2 size={22} />{joining
                ? 'Requesting…'
                : isHostOfThisRoom
                  ? 'Open as host'
                  : (info?.mode === 'business' ? 'Ask to join' : 'Ask to join worship')}
            </button>
            {!isHostOfThisRoom && info?.hostFirstName && (
              <p className="join-action-foot">{info.hostFirstName} will be asked to let you in.</p>
            )}
          </div>
        ) : (
          <GuestForm
            guestName={guestName}
            setGuestName={setGuestName}
            onSubmit={handleGuestJoin}
            joining={joining}
            onSignIn={() => router.push(`/sign-in?redirect_url=${encodeURIComponent(typeof window !== 'undefined' ? window.location.href : '')}`)}
            needsPasscode={needsPasscode}
            passcode={passcode}
            setPasscode={(v) => { setPasscode(v); setJoinError(null); }}
            joinError={joinError}
          />
        )}
        {/* Errors that aren't about the passcode (passcode errors render under its field). */}
        {joinError && !needsPasscode && info?.exists && !info.hasEnded && (
          <p className="join-passcode-error mt-2 text-center" role="alert">{joinError}</p>
        )}
      </div>
    </div>
  );
};

interface PasscodeFieldProps {
  passcode: string;
  setPasscode: (v: string) => void;
  error: string | null;
  onEnter?: () => void;
}

/** Shared passcode input — used on both the signed-in and guest join paths. */
const PasscodeField = ({ passcode, setPasscode, error, onEnter }: PasscodeFieldProps) => (
  <div className="join-passcode-wrap">
    <label htmlFor="meetingPasscode" className="join-guest-label">
      <Lock size={12} className="inline mr-1 -mt-0.5" /> Meeting passcode
    </label>
    <input
      id="meetingPasscode"
      type="text"
      inputMode="text"
      placeholder="Enter passcode"
      value={passcode}
      onChange={(e) => setPasscode(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && onEnter) { e.preventDefault(); onEnter(); } }}
      className="join-guest-input"
      autoComplete="off"
      aria-invalid={!!error}
    />
    {error && <p className="join-passcode-error">{error}</p>}
  </div>
);

interface GuestFormProps {
  guestName: string;
  setGuestName: (v: string) => void;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  joining: boolean;
  onSignIn: () => void;
  needsPasscode?: boolean;
  passcode?: string;
  setPasscode?: (v: string) => void;
  joinError?: string | null;
}

const GuestForm = ({ guestName, setGuestName, onSubmit, joining, onSignIn, needsPasscode, passcode, setPasscode, joinError }: GuestFormProps) => {
  const valid = guestName.trim().length >= 2 && (!needsPasscode || !!(passcode || '').trim());
  return (
    <form onSubmit={onSubmit} className="join-guest-form">
      <label htmlFor="guestName" className="join-guest-label">Your name</label>
      <input
        id="guestName"
        type="text"
        placeholder="e.g. Sister Mary"
        value={guestName}
        onChange={(e) => setGuestName(e.target.value)}
        className="join-guest-input"
        autoComplete="off"
        autoFocus
        required
        minLength={2}
      />
      {needsPasscode && setPasscode && (
        <PasscodeField passcode={passcode || ''} setPasscode={setPasscode} error={joinError ?? null} />
      )}
      <button type="submit" className="hero-start-worship mt-2" disabled={!valid || joining}>
        <Mic2 size={20} />{joining ? 'Requesting…' : 'Ask to join'}
      </button>
      <p className="join-guest-foot">
        Have an account?{' '}
        <button type="button" onClick={onSignIn} className="join-guest-signin">
          Sign in
        </button>
      </p>
    </form>
  );
};

export default MeetingPage;
