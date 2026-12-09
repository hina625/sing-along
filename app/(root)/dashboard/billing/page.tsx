'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import axios from 'axios';
import { CreditCard, Lock } from 'lucide-react';
import Loader from '@/components/Loader';
import { useToast } from '@/components/ui/use-toast';
import { formatCardNumber, formatCvv, formatExpiry, validateCardFields } from '@/components/payment/cardValidation';
import { tokenizeCard, preloadCardTokenizer } from '@/components/payment/acceptToken';

type CardInfo = {
  state: 'active' | 'needs_payment' | 'none';
  plan?: string;
  planTitle?: string;
  billing?: 'monthly' | 'yearly';
  amount?: number;
  renewsOn?: string | null;
  last4?: string | null;
  expiry?: string | null;
};

const fieldCls = 'bg-white/5 border border-white/10 rounded-xl px-4 py-3 outline-none focus:border-orange-500/50 transition-all text-sm sm:text-base w-full';
const labelCls = 'text-xs sm:text-sm text-white/60 font-medium uppercase tracking-wider';

/** Payment card for automatic renewal: view it, replace it, or recover from a failed renewal. */
export default function BillingCardPage() {
  const { toast } = useToast();
  const [info, setInfo] = useState<CardInfo | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [cardNumber, setCardNumber] = useState('');
  const [expire, setExpire] = useState('');
  const [cvv, setCvv] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoadError(false);
      const res = await axios.get('/api/v1/subscription/card');
      setInfo(res.data);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  // Load Accept.js early so Pay doesn't wait for it.
  useEffect(() => { preloadCardTokenizer(); }, []);

  const period = info?.billing === 'yearly' ? '365 days' : '30 days';
  const renewsOn = info?.renewsOn ? new Date(info.renewsOn) : null;

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving) return;
    const { card, error } = validateCardFields(cardNumber, expire, cvv);
    if (!card) {
      toast({ title: error || 'Please check your card details.' });
      return;
    }
    setSaving(true);
    try {
      // The card goes straight to Authorize.Net; we only send its one-time token.
      const token = await tokenizeCard(card);
      const res = await axios.put('/api/v1/subscription/card', token);
      setInfo(res.data);
      setCardNumber('');
      setExpire('');
      setCvv('');
      toast({ title: 'Card updated', description: 'Your next renewal will use this card.' });
    } catch (error: any) {
      const data = error?.response?.data;
      if (error?.response?.status === 409 && data?.state) setInfo(data);
      toast({ title: data?.message || 'Could not update your card. Please try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  if (!info && !loadError) return <Loader />;

  return (
    <section className='flex size-full flex-col gap-6 text-white pb-10'>
      <div className="flex items-center justify-center flex-col mt-8 md:mt-12 mb-4 md:mb-6 px-4">
        <h2 className="text-2xl sm:text-4xl md:text-5xl font-bold text-white text-center">Payment Card</h2>
        <p className="text-sm md:text-lg text-white/70 mt-2 text-center max-w-2xl">The card that pays for your plan&apos;s automatic renewal.</p>
      </div>

      <div className='max-w-xl mx-auto w-full px-2 sm:px-6'>
        <div className='bg-background-3/40 backdrop-blur-xl border border-white/10 rounded-xl sm:rounded-2xl p-4 sm:p-6 shadow-2xl card-premium flex flex-col gap-5'>
          {loadError && (
            <div className='flex flex-col gap-3'>
              <p className='m-0 text-white/80'>We couldn&apos;t load your card details.</p>
              <button onClick={load} className='self-start text-orange-500 font-bold hover:text-orange-400'>Try again</button>
            </div>
          )}

          {info?.state === 'none' && (
            <div className='flex flex-col gap-3'>
              <h3 className='m-0 text-lg font-bold'>Auto-renew is off</h3>
              <p className='m-0 text-white/70 text-sm'>There&apos;s no card on file. When you buy a plan, the card you pay with is used for its automatic renewal.</p>
              <Link href="/plans" className='self-start text-orange-500 text-sm font-bold hover:text-orange-400'>View plans &rarr;</Link>
            </div>
          )}

          {info?.state === 'needs_payment' && (
            <div className='flex flex-col gap-3'>
              <h3 className='m-0 text-lg font-bold text-orange-400'>Your last renewal payment failed</h3>
              <p className='m-0 text-white/80 text-sm'>
                We couldn&apos;t charge your card for your {info.planTitle} plan. Pay ${info.amount} with a new card to restore it.
                That card will then be used for future renewals, and you won&apos;t be charged twice.
              </p>
              <Link
                href={`/checkout?plan=${encodeURIComponent(info.plan || '')}&billing=${info.billing === 'yearly' ? 'yearly' : 'monthly'}`}
                className='w-full py-3.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-center transition-all text-sm sm:text-base'
              >
                Pay ${info.amount} with a new card
              </Link>
            </div>
          )}

          {info?.state === 'active' && (
            <>
              <div className='flex items-center gap-3 bg-white/5 p-4 rounded-xl border border-white/10'>
                <CreditCard size={24} className='text-orange-500 shrink-0' />
                <div>
                  <p className='m-0 font-bold'>
                    {info.last4 ? `Card ending ${info.last4}` : 'Card on file'}
                    {info.expiry ? <span className='font-normal text-white/60'> · expires {info.expiry}</span> : null}
                  </p>
                  <p className='m-0 text-white/60 text-xs sm:text-sm'>
                    {info.planTitle}: ${info.amount} every {period}
                    {renewsOn && !isNaN(renewsOn.getTime()) ? `, next on ${renewsOn.toLocaleDateString()}` : ''}
                  </p>
                </div>
              </div>

              <form onSubmit={handleSubmit} className='flex flex-col gap-4' noValidate>
                <h3 className='m-0 text-lg font-bold'>Use a different card</h3>
                <div className='flex flex-col gap-2'>
                  <label htmlFor="new-card-number" className={labelCls}>Card Number</label>
                  <input
                    id="new-card-number"
                    type="text"
                    inputMode="numeric"
                    autoComplete="cc-number"
                    className={fieldCls}
                    placeholder="xxxx-xxxx-xxxx-xxxx"
                    value={cardNumber}
                    onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                  />
                </div>
                <div className='grid grid-cols-2 gap-4'>
                  <div className='flex flex-col gap-2'>
                    <label htmlFor="new-card-expiry" className={labelCls}>Expiry</label>
                    <input
                      id="new-card-expiry"
                      type="text"
                      inputMode="numeric"
                      autoComplete="cc-exp"
                      className={fieldCls}
                      placeholder="MM/YY"
                      value={expire}
                      onChange={(e) => setExpire(formatExpiry(e.target.value))}
                    />
                  </div>
                  <div className='flex flex-col gap-2'>
                    <label htmlFor="new-card-cvv" className={labelCls}>CVV</label>
                    <input
                      id="new-card-cvv"
                      type="text"
                      inputMode="numeric"
                      autoComplete="cc-csc"
                      maxLength={4}
                      className={fieldCls}
                      placeholder="•••"
                      value={cvv}
                      onChange={(e) => setCvv(formatCvv(e.target.value))}
                    />
                  </div>
                </div>
                <p className='m-0 text-white/60 text-xs sm:text-sm'>You won&apos;t be charged now. Your next renewal will use this card.</p>
                <button
                  type="submit"
                  disabled={saving}
                  className='w-full py-3.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold transition-all flex items-center justify-center gap-2 disabled:opacity-50 text-sm sm:text-base'
                >
                  <Lock size={18} />
                  {saving ? 'Updating...' : 'Update card'}
                </button>
              </form>
            </>
          )}

          <div className='flex flex-col items-center gap-2 border-t border-white/10 pt-4 text-center sm:flex-row sm:justify-center sm:gap-3'>
            <span className='rounded-lg bg-white px-2 py-1'>
              <img src="/images/an.svg" alt="Authorize.Net — Secure Payment Processor" className="logo-an h-6 w-auto" />
            </span>
            <p className='m-0 text-xs sm:text-sm text-white/70'>
              Secured by <span className="font-bold text-[#F2B035]">Authorize.Net</span>. Card details go straight to Authorize.Net and never touch our servers.
            </p>
          </div>
        </div>

        <div className='mt-4 text-center'>
          <Link href="/dashboard/settings" className='text-white/60 text-sm hover:text-white'>&larr; Back to Settings</Link>
        </div>
      </div>
    </section>
  );
}
