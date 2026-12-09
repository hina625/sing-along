'use client'
import { useToast } from '@/components/ui/use-toast'
import { useUser } from '@clerk/nextjs'
import axios from 'axios'
import { useRouter } from 'next/navigation';
import React, { useEffect, useMemo, useState } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import MeetingModal from '@/components/MeetingModal'
import { formatCardNumber, formatCvv, formatExpiry, validateCardFields } from '@/components/payment/cardValidation'
import { tokenizeCard, preloadCardTokenizer } from '@/components/payment/acceptToken';
import { Heart, ShieldCheck } from 'lucide-react'
import { Gold, Swoosh } from '@/components/home/HomeShared'
import { PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'


export interface DonatePageProps {
  searchParams: {
    amount?: string
    // Set when giving from inside a meeting so the gift is attributed to
    // that meeting's workspace / host.
    room?: string
    room_id?: string
    workspace_id?: string
  }
}

// ?amount=25 (e.g. from the in-call Give modal) pre-fills the amount.
const initialAmount = (raw?: string) => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 && n <= 10000 ? Math.round(n * 100) / 100 : 5;
};


const methodsContent = {
  "cash": {
    heading: "Cash App Payment",
    content: "Please use this $Cashtag on your Cash App.",
    id: "$HallelujahGospel"
  },
  "zelle": {
    heading: "Zelle Payment",
    content: "Please use this Zelle number on your Zelle App.",
    id: "9255942138"
  },
  "venmo": {
    heading: "Venmo Payment",
    content: "Please use this Venmo number on your Venmo App.",
    id: "9255942138"
  },
}

const DonatePage = ({ searchParams }: DonatePageProps) => {
  const [cardNumber, setCardNumber] = useState('');
  const [expire, setExpire] = useState('');
  const [donationAmount, setdonationAmount] = useState<number>(() => initialAmount(searchParams?.amount));
  const roomId = searchParams?.room || searchParams?.room_id || '';
  const workspaceId = searchParams?.workspace_id || '';
  const [firstname, setFirstName] = useState('');
  const [lastname, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [cvv, setCvv] = useState('');
  // Load Accept.js early so Pay doesn't wait for it.
  useEffect(() => { preloadCardTokenizer(); }, []);
  const [loading, setLoading] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'cash'|'zelle'|'venmo' | undefined>(undefined);
  const [isRecurring, setIsRecurring] = useState(false);
  const [frequency, setFrequency] = useState<'weekly' | 'monthly' | 'yearly'>('monthly');
  // Donor attribution happens server-side from the Clerk session cookie.
  useUser();
  const { toast } = useToast();
  const router = useRouter();

  // const heading = useMemo(() => methodsContent[paymentMethod]?.heading,[paymentMethod]);
  // const content = useMemo(() => methodsContent[paymentMethod]?.content,[paymentMethod]);
  // const id = useMemo(() => methodsContent[paymentMethod]?.id,[paymentMethod]);

  const heading = useMemo(() => {
    if (!paymentMethod) return "";
    return methodsContent[paymentMethod]?.heading || "";
  }, [paymentMethod]);


  const content = useMemo(() => {
    if (!paymentMethod) return "";
    return methodsContent[paymentMethod]?.content || "";
  }, [paymentMethod]);

  const id = useMemo(() => {
    if (!paymentMethod) return "";
    return methodsContent[paymentMethod]?.id || "";
  }, [paymentMethod]);
  



  const handleCardNumberChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setCardNumber(formatCardNumber(e.target.value));
  };

  const handleExpiryDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setExpire(formatExpiry(e.target.value));
  };



  const handlePayment = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading) return;

    const amount = Number(donationAmount);
    if (!Number.isFinite(amount) || amount < 1 || amount > 10000 || Math.round(amount * 100) !== Math.round(amount * 100 * 1e6) / 1e6) {
      toast({ title: 'Please enter an amount between $1 and $10,000 (max 2 decimals).' });
      return;
    }
    const { card, error } = validateCardFields(cardNumber, expire, cvv);
    if (!card) {
      toast({ title: error || 'Please check your card details.' });
      return;
    }

    setLoading(true);
    try {
      // The card goes straight to Authorize.Net; we only send its one-time token.
      const token = await tokenizeCard(card);
      const payload = {
        ...token,
        amount,
        email: email,
        firstName: `${firstname || ''}`,
        lastName: `${lastname || ''}`,
        ...(roomId && { room_id: roomId }),
        ...(workspaceId && { workspace_id: workspaceId }),
        ...(isRecurring && { frequency }),
      };

      const endpoint = isRecurring ? `/api/v1/donate/recurring` : `/api/v1/donate`;
      const res = await axios.post(endpoint, payload, {
        headers: { 'Content-Type': 'application/json' },
      });

      if (res.data?.success) {
        if (isRecurring && res.data.recurringError) {
          toast({ title: res.data.recurringError });
        } else if (isRecurring) {
          toast({
            title: '🎉 Partnership Support Received Successfully!',
            description: `Your ${frequency} partnership of $${amount} is scheduled. We've emailed you a link to manage it.`,
          });
        }
        // /success looks the gift up server-side by this one-time receipt token.
        const receipt = res.data.receipt ? `&receipt=${encodeURIComponent(res.data.receipt)}` : '';
        router.push(`/success?type=donation${receipt}`);
        return;
      }
      toast({ title: res.data?.message || 'Donation failed. Please try again.' });
    } catch (error: any) {
      toast({
        title: error?.response?.data?.message || 'Donation failed. Please try again.',
      });
    } finally {
      setLoading(false);
    }
  }

  const fieldCls = 'block w-full rounded-xl border border-[#D5E1F2] bg-[#F8FBFF] px-[1rem] py-[0.75rem] text-base text-[#0B1C47] outline-none transition placeholder:text-[#9AA6BA] focus:border-[#E9A21B] focus:bg-white focus:ring-2 focus:ring-[#F2B035]/25'
  const labelCls = 'mb-[0.5rem] block text-sm font-semibold text-[#0B1C47]'

  return (
    <SitePage>
      <PageHero
        eyebrow="Partner with us"
        title={<>Partner <Gold>with Us</Gold></>}
        sub="Your partnership keeps this community growing."
      />

      <section className={`${sectionCls} !pt-[1rem]`}>
        <Swoosh corner="br" />
        <div className={containerCls}>
          <div className="mx-auto grid max-w-[1100px] grid-cols-1 items-start gap-[1.5rem] lg:grid-cols-[1.3fr_1fr]">
            <form onSubmit={handlePayment} className={`${cardCls} space-y-4 p-[1.5rem] md:p-[2rem]`}>
              <div className="grid grid-cols-2 gap-[1rem]">
                <div>
                  <label className={labelCls}>First Name*</label>
                  <input type="text" className={fieldCls} placeholder="First Name" required value={firstname} onChange={(e) => setFirstName(e.target.value)} />
                </div>
                <div>
                  <label className={labelCls}>Last Name*</label>
                  <input type="text" className={fieldCls} placeholder="Last Name" required value={lastname} onChange={(e) => setLastName(e.target.value)} />
                </div>
              </div>

              <div>
                <label className={labelCls}>Email Address*</label>
                <input type="email" className={fieldCls} placeholder="email@example.com" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>

              <div>
                <label className={labelCls}>Physical Address*</label>
                <input type="text" className={fieldCls} placeholder="Your Address" required value={address} onChange={(e) => setAddress(e.target.value)} />
              </div>

              <div>
                <label className={labelCls}>Amount ($)*</label>
                <div className="relative">
                  <span className="absolute left-[1rem] top-1/2 -translate-y-1/2 font-semibold text-[#5B6880]">$</span>
                  <input type="number" inputMode="decimal" className={`${fieldCls} !pl-[2rem]`} placeholder="0.00" min={1} max={10000} step="0.01" required value={donationAmount} onChange={(e) => setdonationAmount(+e.target.value)} />
                </div>
              </div>

              {/* === Recurring toggle === */}
              <div className="rounded-2xl border border-[#E2EAF6] bg-[#F8FBFF] p-[1rem]">
                <label className="flex cursor-pointer select-none items-center gap-3">
                  <input type="checkbox" checked={isRecurring} onChange={(e) => setIsRecurring(e.target.checked)} className="h-4 w-4 accent-[#E9A21B]" />
                  <span className="text-sm font-semibold text-[#0B1C47]">Make this a recurring contribution</span>
                </label>
                {isRecurring && (
                  <div className="mt-[1rem] grid grid-cols-3 gap-2">
                    {(['weekly', 'monthly', 'yearly'] as const).map((freq) => (
                      <button
                        type="button"
                        key={freq}
                        onClick={() => setFrequency(freq)}
                        className={`rounded-full px-[0.75rem] py-[0.5rem] text-sm font-semibold transition ${frequency === freq
                          ? 'home-gold-btn'
                          : 'border-2 border-[#D5E1F2] bg-white text-[#0B1C47] hover:border-[#F2B035]'
                          }`}
                      >
                        {freq[0].toUpperCase() + freq.slice(1)}
                      </button>
                    ))}
                  </div>
                )}
                {isRecurring && (
                  <p className="m-0 mt-[0.75rem] text-xs italic text-[#5B6880]">
                    ${donationAmount} will be charged every {frequency === 'monthly' ? 'month' : frequency === 'weekly' ? 'week' : 'year'} until you cancel. Cancel any time from your dashboard.
                  </p>
                )}
              </div>

              <div>
                <label className={labelCls}>Card Number*</label>
                <input type="text" inputMode="numeric" autoComplete="cc-number" className={fieldCls} placeholder="xxxx-xxxx-xxxx-xxxx" required value={cardNumber} onChange={handleCardNumberChange} />
              </div>

              <div className="grid grid-cols-2 gap-[1rem]">
                <div>
                  <label className={labelCls}>Expiration (MM/YY)*</label>
                  <input type="text" inputMode="numeric" autoComplete="cc-exp" pattern="(0[1-9]|1[0-2])/[0-9]{2}" className={fieldCls} placeholder="MM/YY" required value={expire} onChange={handleExpiryDateChange} />
                </div>
                <div>
                  <label className={labelCls}>CVV*</label>
                  <input type="text" inputMode="numeric" autoComplete="cc-csc" pattern="[0-9]{3,4}" maxLength={4} className={fieldCls} placeholder="•••" required value={cvv} onChange={(e) => setCvv(formatCvv(e.target.value))} />
                </div>
              </div>

              <button
                disabled={loading}
                type="submit"
                className="home-gold-btn flex w-full items-center justify-center gap-2 rounded-full py-[0.875rem] text-lg font-semibold disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <svg className="h-5 w-5 animate-spin" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    Processing...
                  </>
                ) : (
                  <><Heart size={20} fill="currentColor" /> {isRecurring ? `Partner ${frequency[0].toUpperCase() + frequency.slice(1)}` : 'Partner with Us'}</>
                )}
              </button>

              <div className="flex items-center py-[0.25rem]">
                <div className="flex-grow border-t border-[#E2EAF6]"></div>
                <span className="mx-[1rem] text-xs font-bold uppercase tracking-widest text-[#9AA6BA]">or</span>
                <div className="flex-grow border-t border-[#E2EAF6]"></div>
              </div>

              <Select value={paymentMethod} onValueChange={(value) => setPaymentMethod(value as 'cash' | 'zelle' | 'venmo')}>
                <SelectTrigger className="h-12 w-full rounded-full border-2 !border-[#0B1C47] !bg-white px-[1.25rem] font-semibold text-[#0B1C47] focus:ring-[#F2B035]">
                  <SelectValue placeholder="Other Payment Methods" />
                </SelectTrigger>
                <SelectContent className="!border-[#E2EAF6] !bg-white text-[#0B1C47]">
                  <SelectItem value="cash">Cash App</SelectItem>
                  <SelectItem value="zelle">Zelle</SelectItem>
                  <SelectItem value="venmo">Venmo</SelectItem>
                </SelectContent>
              </Select>
            </form>

            <div className="space-y-[1.5rem] lg:sticky lg:top-24">
              <div className="relative overflow-hidden rounded-[26px] bg-gradient-to-br from-[#0B2563] via-[#0B1C47] to-[#0A1638] p-[1.75rem] shadow-[0_24px_50px_-28px_rgba(11,28,71,0.8)] md:p-[2rem]">
                <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-[#F2B035]/20 blur-3xl" />
                <h3 className="m-0 text-xl font-bold !text-white">Our <span className="text-[#F5B82E]">Mission</span></h3>
                <p className="m-0 mt-[1rem] text-base italic leading-relaxed text-white/85">
                  &ldquo;Join us in sustaining and expanding this important work. Your partnership not only supports our community but also empowers us to reach more people with our message of hope and connection. Together, we can make a lasting impact.&rdquo;
                </p>
              </div>

              <div className="rounded-2xl border border-[#F4D08A] bg-gradient-to-b from-[#FFFBF1] to-white p-[1rem]">
                <div className="flex items-center gap-2 text-[#0B1C47]">
                  <ShieldCheck size={18} className="text-[#E9A21B]" />
                  <span className="text-xs font-bold uppercase tracking-[0.18em]">Secure Checkout</span>
                </div>
                <p className="m-0 mt-[0.5rem] text-sm leading-relaxed text-[#5B6880]">
                  Your information is protected with <span className="font-semibold text-[#0B1C47]">256-bit SSL encryption</span>. Card details go straight to Authorize.Net and never touch our servers.
                </p>
                <div className="mt-[0.75rem] flex flex-col items-center gap-2 border-t border-[#F4E2B8] pt-[0.75rem] text-center sm:flex-row sm:gap-3 sm:text-left">
                  <img
                    src="/images/an.svg"
                    alt="Authorize.Net — Secure Payment Processor"
                    className="logo-an h-6 w-auto shrink-0"
                  />
                  <p className="m-0 text-sm text-[#5B6880]">
                    Secure payments powered by <span className="font-bold text-[#E2900C]">Authorize.Net</span>
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 items-center gap-6">
                <img className="logo-brand mx-auto h-6 w-auto" src="https://flowbite.s3.amazonaws.com/blocks/e-commerce/brand-logos/visa.svg" alt="Visa" />
                <img className="logo-brand mx-auto h-6 w-auto" src="https://flowbite.s3.amazonaws.com/blocks/e-commerce/brand-logos/mastercard.svg" alt="Mastercard" />
              </div>
            </div>
          </div>
        </div>
      </section>

      <MeetingModal
        isOpen={!!paymentMethod}
        onClose={() => setPaymentMethod(undefined) }
        title={heading}
        className="text-center"
        isButtonShow={false}
      >
         <div className="py-6 space-y-4">
           <p className="text-lg text-white/80">{content}</p>
           <div className="bg-white/5 border border-white/10 rounded-2xl p-6">
             <p className="text-3xl font-bold text-orange-500 tracking-wider">{id}</p>
           </div>
           <p className="text-sm text-white/40">Please screenshot your payment for confirmation.</p>
         </div>
      </MeetingModal>
    </SitePage>
  )
}

export default DonatePage