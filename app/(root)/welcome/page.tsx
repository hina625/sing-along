'use client';

import { useUser } from '@clerk/nextjs';
import axios from 'axios';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useContext, useEffect, useState } from 'react';
import { Mic2, Briefcase, Users, ArrowRight, Check, Sparkles } from 'lucide-react';
import Loader from '@/components/Loader';
import { WorkspaceContext } from '@/providers/WorkspaceProvider';
import { useToast } from '@/components/ui/use-toast';
import { homeFont } from '@/components/home/HomeShared';

type Mode = 'worship' | 'business' | 'community';

interface ModeCard {
  mode: Mode;
  emoji: string;
  icon: React.ReactNode;
  title: string;
  pitch: string;
  defaultName: (firstName?: string | null) => string;
}

const MODE_CARDS: ModeCard[] = [
  {
    mode: 'business',
    emoji: '💼',
    icon: <Briefcase size={26} />,
    title: 'Teams & Business',
    pitch: 'For meetings, collaboration, and project management.',
    defaultName: (n) => (n ? `${n}'s Team` : 'My Team Space'),
  },
  {
    mode: 'community',
    emoji: '🌍',
    icon: <Users size={26} />,
    title: 'Communities & Groups',
    pitch: 'For memberships, events, and engagement.',
    defaultName: (n) => (n ? `${n}'s Community` : 'My Community'),
  },
  {
    mode: 'worship',
    emoji: '🎶',
    icon: <Mic2 size={28} />,
    title: 'Organizations & Networks',
    pitch: 'For recurring sessions, content, and audience management.',
    defaultName: (n) => (n ? `${n}'s Community` : 'My Faith Community'),
  },
];

const WelcomePage = () => {
  const { user, isLoaded } = useUser();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isAddingAnother = searchParams?.get('new') === '1';
  const { toast } = useToast();
  const { workspaces, loading, refresh, setActive } = useContext(WorkspaceContext);

  const [selected, setSelected] = useState<Mode>('business');
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [touchedName, setTouchedName] = useState(false);

  // Pre-fill the workspace name from the active card whenever it changes
  // (unless the user has typed their own).
  useEffect(() => {
    if (touchedName) return;
    const card = MODE_CARDS.find((c) => c.mode === selected);
    if (card) setName(card.defaultName(user?.firstName));
  }, [selected, user?.firstName, touchedName]);

  // Signed-out visitors can't create a workspace — send them to sign in and
  // bring them back here afterwards.
  useEffect(() => {
    if (isLoaded && !user) {
      router.replace(`/sign-in?redirect_url=${encodeURIComponent(isAddingAnother ? '/welcome?new=1' : '/welcome')}`);
    }
  }, [isLoaded, user, router, isAddingAnother]);

  // If they already have workspaces, kick them to the dashboard — Welcome is for first-timers.
  // Skip when `?new=1` so the switcher's "New workspace" entry can reuse this page.
  useEffect(() => {
    if (!isLoaded || loading || isAddingAnother) return;
    if (workspaces.length > 0) router.replace('/dashboard');
  }, [isLoaded, loading, workspaces, router, isAddingAnother]);

  const submit = async () => {
    if (!user?.id || creating) return;
    if (!name.trim()) {
      toast({ title: 'Give your space a name', variant: 'destructive' });
      return;
    }
    setCreating(true);
    try {
      const res = await axios.post('/api/v1/workspace', {
        name: name.trim(),
        mode: selected,
      });
      if (!res.data?.success) throw new Error(res.data?.message || 'Could not create workspace');
      toast({
        title: '✨ Your space is ready',
        description: 'Welcome to Singalong.',
        className: 'bg-white/10 border-none text-white',
      });
      // Set active BEFORE refresh so refresh's localStorage-based pick lands
      // on the new workspace (avoiding a flash of the previously-active one).
      const newId = res.data?.workspace?._id;
      if (newId) setActive(newId);
      await refresh();
      router.replace('/dashboard');
    } catch (e: any) {
      // Plan cap rejection — show the upgrade-path message verbatim.
      const status = e?.response?.status;
      const apiMsg = e?.response?.data?.message;
      const apiCode = e?.response?.data?.code;
      if (status === 402 || apiCode === 'plan_workspace_limit') {
        toast({
          title: 'Workspace limit reached',
          description: apiMsg || 'Upgrade your plan to add more workspaces.',
          variant: 'destructive',
        });
      } else {
        toast({ title: 'Could not create workspace', description: apiMsg || e?.message || 'Try again.', variant: 'destructive' });
      }
    } finally {
      setCreating(false);
    }
  };

  if (!isLoaded || loading || !user) return <Loader />;

  return (
    <div className={`welcome-page home-v2 ${homeFont.variable}`}>

      <div className="welcome-inner">
        <div className="welcome-head">
          <span className="welcome-eyebrow">
            <Sparkles size={14} /> {isAddingAnother ? 'New workspace' : 'Step 1 of 1'}
          </span>
          <h1 className="welcome-title">
            {isAddingAnother
              ? 'Create another space'
              : `Welcome${user?.firstName ? `, ${user.firstName}` : ''}`}
          </h1>
          <p className="welcome-subtitle">
            How would you like to use your workspace?
          </p>
          <p className="welcome-foot-hint">You can switch modes or add more spaces later.</p>
        </div>

        {/* Mode picker */}
        <div className="welcome-cards">
          {MODE_CARDS.map((card) => {
            const active = selected === card.mode;
            return (
              <button
                key={card.mode}
                type="button"
                className={`welcome-card ${active ? 'is-active' : ''}`}
                onClick={() => setSelected(card.mode)}
                aria-pressed={active}
              >
                <div className="welcome-card-emoji" aria-hidden>{card.icon}</div>
                <h3 className="welcome-card-title">{card.title}</h3>
                <p className="welcome-card-pitch">{card.pitch}</p>
                {active && <span className="welcome-card-check"><Check size={14} /> Selected</span>}
              </button>
            );
          })}
        </div>

        {/* Name + create */}
        <div className="welcome-name-row">
          <label htmlFor="ws-name" className="welcome-name-label">Name your space</label>
          <input
            id="ws-name"
            type="text"
            value={name}
            onChange={(e) => { setName(e.target.value); setTouchedName(true); }}
            placeholder="e.g. Grace Church"
            className="welcome-name-input"
            maxLength={80}
          />
        </div>

        <div className="welcome-actions">
          <button type="button" onClick={submit} disabled={creating || !name.trim()} className="home-gold-btn welcome-cta">
            {creating
              ? 'Creating…'
              : isAddingAnother ? 'Create workspace' : 'Create my space'} <ArrowRight size={20} />
          </button>
          {/* First-time onboarding: "Skip" auto-creates a default workspace so the
              dashboard isn't gated forever by WorkspaceGate.
              Adding-another flow: just cancel back to the dashboard. */}
          <button
            type="button"
            disabled={creating}
            onClick={async () => {
              if (isAddingAnother) {
                router.replace('/dashboard');
                return;
              }
              if (!user?.id) return;
              setCreating(true);
              try {
                const res = await axios.post('/api/v1/workspace/ensure-default', {
                  firstName: user.firstName || null,
                  mode: selected,
                });
                if (!res.data?.success) throw new Error(res.data?.message || 'Could not set up your space');
                const newId = res.data?.workspace?._id;
                if (newId) setActive(newId);
                await refresh();
                router.replace('/dashboard');
              } catch (e: any) {
                toast({
                  title: 'Could not set up your space',
                  description: e?.response?.data?.message || e?.message || 'Please try again.',
                  variant: 'destructive',
                });
              } finally {
                setCreating(false);
              }
            }}
            className="welcome-skip"
          >
            {isAddingAnother ? 'Cancel' : 'Skip for now'}
          </button>
        </div>
      </div>
    </div>
  );
};

// useSearchParams() needs a Suspense boundary so the page can prerender (Next 15+).
export default function WelcomeRoute() {
  return (
    <Suspense fallback={<Loader />}>
      <WelcomePage />
    </Suspense>
  );
}
