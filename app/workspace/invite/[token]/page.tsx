'use client';

import axios from 'axios';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useUser } from '@clerk/nextjs';
import { useEffect, useState } from 'react';
import Loader from '@/components/Loader';
import AuthShell from '@/components/home/AuthShell';

interface InvitePreview {
  invite: { email: string; role: string; expiresAt: string };
  workspace: { _id: string; name: string; slug: string; mode: string; branding: any };
  inviterName: string | null;
}

const cardCls = 'w-full max-w-md rounded-[26px] border border-[#E2EAF6] bg-white p-[2rem] shadow-[0_24px_50px_-28px_rgba(11,28,71,0.45)]';
const goldBtn = 'home-gold-btn block w-full rounded-full px-[1.25rem] py-[0.75rem] text-center font-semibold disabled:opacity-60';
const outlineBtn = 'block w-full rounded-full border-2 border-[#0B1C47] px-[1.25rem] py-[0.625rem] text-center font-semibold !text-[#0B1C47] transition hover:bg-[#0B1C47] hover:!text-white';
const errorCls = 'rounded-xl border border-red-200 bg-red-50 p-[0.75rem] text-sm text-red-700';

export default function AcceptInvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const { user, isLoaded } = useUser();

  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    (async () => {
      try {
        const res = await axios.get(`/api/v1/workspace/invite/accept?token=${encodeURIComponent(token)}`);
        if (res.data?.success) setPreview(res.data);
        else setLoadError(res.data?.message || 'Invitation could not be loaded');
      } catch (err: any) {
        setLoadError(err?.response?.data?.message || 'Invitation could not be loaded');
      }
    })();
  }, [token]);

  const accept = async () => {
    setAccepting(true);
    setAcceptError(null);
    try {
      const res = await axios.post('/api/v1/workspace/invite/accept', { token });
      if (res.data?.success) {
        try {
          window.localStorage.setItem('singalong.activeWorkspaceId', res.data.workspace._id);
        } catch { /* ignore */ }
        router.push('/dashboard');
      } else {
        setAcceptError(res.data?.message || 'Failed to accept');
      }
    } catch (err: any) {
      setAcceptError(err?.response?.data?.message || 'Failed to accept');
    } finally {
      setAccepting(false);
    }
  };

  if (loadError) {
    return (
      <AuthShell>
        <div className={`${cardCls} text-center`}>
          <h1 className="m-0 mb-[0.75rem] text-2xl font-bold text-[#0B1C47]">Invitation unavailable</h1>
          <p className="m-0 mb-[1.5rem] text-[#5B6880]">{loadError}</p>
          <Link href="/dashboard" className={goldBtn}>Go to dashboard</Link>
        </div>
      </AuthShell>
    );
  }

  if (!preview || !isLoaded) return <Loader label="Loading invitation…" />;

  const emailMismatch =
    !!user
    && !user.emailAddresses?.some((e) => e.emailAddress.toLowerCase() === preview.invite.email.toLowerCase());

  const returnPath = `/workspace/invite/${token}`;
  const signInHref = `/sign-in?redirect_url=${encodeURIComponent(returnPath)}`;
  const signUpHref = `/sign-up?redirect_url=${encodeURIComponent(returnPath)}`;

  return (
    <AuthShell>
      <div className={cardCls}>
        <div className="mb-[1.5rem] text-center">
          <p className="m-0 text-sm font-semibold uppercase tracking-[0.22em] text-[#E2900C]">You&apos;re invited</p>
          <h1 className="m-0 mt-[0.5rem] text-3xl font-bold text-[#0B1C47]">{preview.workspace.name}</h1>
          {preview.inviterName ? (
            <p className="m-0 mt-[0.75rem] text-[#2B3A55]">
              {preview.inviterName} invited you to join as a <strong className="text-[#0B1C47]">{preview.invite.role}</strong>.
            </p>
          ) : (
            <p className="m-0 mt-[0.75rem] text-[#2B3A55]">
              You&apos;ve been invited to join as a <strong className="text-[#0B1C47]">{preview.invite.role}</strong>.
            </p>
          )}
          <p className="m-0 mt-[0.5rem] text-xs text-[#5B6880]">
            Sent to {preview.invite.email} · expires {new Date(preview.invite.expiresAt).toLocaleDateString()}
          </p>
        </div>

        {!user && (
          <div className="space-y-3">
            <p className="m-0 text-center text-sm text-[#2B3A55]">
              Sign in or create an account with <strong>{preview.invite.email}</strong> to accept.
            </p>
            <Link href={signInHref} className={goldBtn}>Sign in to accept</Link>
            <Link href={signUpHref} className={outlineBtn}>Create an account</Link>
          </div>
        )}

        {user && emailMismatch && (
          <div className="space-y-3">
            <div className={errorCls}>
              You&apos;re signed in as <strong>{user.emailAddresses?.[0]?.emailAddress}</strong>, but this invite was sent to <strong>{preview.invite.email}</strong>.
              Sign out and use the invited email to accept.
            </div>
            <Link href={signInHref} className={outlineBtn}>Sign in with a different account</Link>
          </div>
        )}

        {user && !emailMismatch && (
          <div className="space-y-3">
            {acceptError && <div className={errorCls}>{acceptError}</div>}
            <button onClick={accept} disabled={accepting} className={goldBtn}>
              {accepting ? 'Joining…' : `Join ${preview.workspace.name}`}
            </button>
          </div>
        )}
      </div>
    </AuthShell>
  );
}
