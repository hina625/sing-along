'use client'
import { CreditCard, Lock, ShieldCheck } from 'lucide-react'
import { Gold, IconTile, Swoosh } from '@/components/home/HomeShared'
import { PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'
import { useToast } from '@/components/ui/use-toast'
import { formatCardNumber, formatCvv, formatExpiry, validateCardFields } from '@/components/payment/cardValidation'
import { planslist } from '@/constants'
import { useUser } from '@clerk/nextjs'
import axios from 'axios'
import { useRouter } from 'next/navigation';
import React, { useState } from 'react'

interface CheckoutPageProps {
  searchParams: {
    plan?: string
    billing?: string
  }
}

type Billing = 'monthly' | 'yearly'

const CheckoutPage = ({ searchParams }: CheckoutPageProps) => {
  const planKey = searchParams?.plan || '';
  const plan = planslist[planKey];
  // Only self-serve plans can be bought here (Enterprise is "Contact Sales").
  const currentPlan = plan && !plan.hidden && plan.price > 0 && planKey !== 'enterprise' ? plan : undefined;

  const [billing, setBilling] = useState<Billing>(
    searchParams?.billing === 'yearly' && currentPlan?.yearlyPrice ? 'yearly' : 'monthly'
  );
  const [cardNumber, setCardNumber] = useState('');
  const [expire, setExpire] = useState('');
  const [cvv, setCvv] = useState('');
  const [loading, setLoading] = useState(false);
  const { user } = useUser();
  const { toast } = useToast();
  const router = useRouter()

  const total = currentPlan
    ? (billing === 'yearly' && currentPlan.yearlyPrice ? currentPlan.yearlyPrice : currentPlan.price)
    : 0;
  const periodLabel = billing === 'yearly' ? 'year' : 'month';

  const handlePayment = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading) return;

    if (!currentPlan) {
      toast({ title: 'Please select a plan.' });
      return;
    }
    if (!user) {
      toast({ title: 'Please sign in first.' });
      return;
    }
    const { card, error } = validateCardFields(cardNumber, expire, cvv);
    if (!card) {
      toast({ title: error || 'Please check your card details.' });
      return;
    }

    setLoading(true);
    try {
      // Price and the account to upgrade are decided server-side from the
      // plan key and the signed-in session.
      const res = await axios.post(`/api/v1/payment`, {
        cardNumber: card.number,
        expiryMonth: card.expiryMonth,
        expiryYear: card.expiryYear,
        cvv: card.cvv,
        plan: planKey,
        billing,
      }, {
        headers: { 'Content-Type': 'application/json' },
      });

      if (res.data?.success) {
        router.push(`/success?type=plan&receipt=${encodeURIComponent(res.data.receipt || '')}`);
        return;
      }
      toast({ title: res.data?.message || 'Payment failed. Please try again.' });
    } catch (error: any) {
      toast({
        title: error?.response?.data?.message || 'Payment failed. Please try again.',
      });
    } finally {
      setLoading(false);
    }
  }

  const fieldCls = 'block w-full rounded-xl border border-[#D5E1F2] bg-[#F8FBFF] px-[1rem] py-[0.875rem] text-base text-[#0B1C47] outline-none transition placeholder:text-[#9AA6BA] focus:border-[#E9A21B] focus:bg-white focus:ring-2 focus:ring-[#F2B035]/25'
  const labelCls = 'mb-[0.5rem] block text-sm font-semibold text-[#0B1C47]'

  return (
    <SitePage>
      <PageHero
        eyebrow="Secure checkout"
        title={<>Complete Your <Gold>Purchase</Gold></>}
        sub={currentPlan ? <>You&apos;re subscribing to the <b className="text-[#0B1C47]">{currentPlan.title}</b> plan.</> : 'Choose a plan to continue.'}
      />

      <section className={`${sectionCls} !pt-[1rem]`}>
        <Swoosh corner="br" />
        <div className={containerCls}>
          <div className="mx-auto grid max-w-[1050px] grid-cols-1 items-start gap-[1.5rem] lg:grid-cols-[1.25fr_1fr]">
            <form onSubmit={handlePayment} className={`${cardCls} space-y-5 p-[1.5rem] md:p-[2rem]`} noValidate>
              <div className="flex items-center gap-[0.75rem] border-b border-[#E2EAF6] pb-[1rem]">
                <IconTile size="sm"><CreditCard size={20} /></IconTile>
                <h3 className="m-0 text-xl font-bold text-[#0B1C47]">Payment Details</h3>
              </div>

              {currentPlan?.yearlyPrice ? (
                <div>
                  <span className={labelCls}>Billing</span>
                  <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Billing period">
                    {(['monthly', 'yearly'] as const).map((b) => (
                      <button
                        key={b}
                        type="button"
                        role="radio"
                        aria-checked={billing === b}
                        onClick={() => setBilling(b)}
                        className={`rounded-full px-[0.75rem] py-[0.625rem] text-sm font-semibold transition ${billing === b
                          ? 'home-gold-btn'
                          : 'border-2 border-[#D5E1F2] bg-white text-[#0B1C47] hover:border-[#F2B035]'
                          }`}
                      >
                        {b === 'monthly'
                          ? `Monthly · $${currentPlan.price}/mo`
                          : `Yearly · $${currentPlan.yearlyPrice}/yr`}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div>
                <label htmlFor="card-number-input" className={labelCls}>Card Number*</label>
                <input
                  type="text"
                  id="card-number-input"
                  inputMode="numeric"
                  autoComplete="cc-number"
                  className={fieldCls}
                  placeholder="xxxx-xxxx-xxxx-xxxx"
                  required
                  value={cardNumber}
                  onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                />
              </div>

              <div className="grid grid-cols-2 gap-[1rem]">
                <div>
                  <label htmlFor="card-expiration-input" className={labelCls}>
                    <span className="sm:hidden">Expiry*</span>
                    <span className="hidden sm:inline">Expiration Date*</span>
                  </label>
                  <input
                    id="card-expiration-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="cc-exp"
                    className={fieldCls}
                    placeholder="MM/YY"
                    required
                    pattern="(0[1-9]|1[0-2])/[0-9]{2}"
                    value={expire}
                    onChange={(e) => setExpire(formatExpiry(e.target.value))}
                  />
                </div>
                <div>
                  <label htmlFor="cvv-input" className={labelCls}>CVV*</label>
                  <input
                    type="text"
                    id="cvv-input"
                    inputMode="numeric"
                    autoComplete="cc-csc"
                    pattern="[0-9]{3,4}"
                    maxLength={4}
                    className={fieldCls}
                    placeholder="•••"
                    required
                    value={cvv}
                    onChange={(e) => setCvv(formatCvv(e.target.value))}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || !currentPlan}
                className="home-gold-btn flex w-full items-center justify-center gap-[0.75rem] rounded-full py-[0.875rem] text-lg font-semibold disabled:opacity-70"
              >
                <Lock size={20} />
                {loading ? 'Processing...' : `Pay $${total}.00 Now`}
              </button>

              <div className="rounded-2xl border border-[#F4D08A] bg-gradient-to-b from-[#FFFBF1] to-white p-[1rem]">
                <div className="flex items-center justify-center gap-2 text-[#0B1C47]">
                  <ShieldCheck size={18} className="text-[#E9A21B]" />
                  <span className="text-xs font-bold uppercase tracking-[0.18em]">Secure Checkout</span>
                </div>
                <p className="m-0 mt-[0.5rem] text-center text-sm leading-relaxed text-[#5B6880]">
                  Your information is protected with <span className="font-semibold text-[#0B1C47]">256-bit SSL encryption</span>. Card details are tokenized by our payment gateway and are never stored on our servers.
                </p>
                <div className="mt-[0.75rem] flex flex-col items-center gap-2 border-t border-[#F4E2B8] pt-[0.75rem] text-center sm:flex-row sm:justify-center sm:gap-3">
                  <img
                    src="/images/an.svg"
                    alt="Authorize.Net — Secure Payment Processor"
                    className="logo-an h-7 w-auto shrink-0"
                  />
                  <p className="m-0 text-sm text-[#5B6880]">
                    Secure payments powered by <span className="font-bold text-[#E2900C]">Authorize.Net</span>
                  </p>
                </div>
              </div>
            </form>

            <div className="space-y-[1.5rem]">
              <div className={`${cardCls} p-[1.5rem] md:p-[2rem]`}>
                <h3 className="m-0 border-b border-[#E2EAF6] pb-[1rem] text-xl font-bold text-[#0B1C47]">Order Summary</h3>
                <div className="mt-[1rem] space-y-3 text-base">
                  <div className="flex items-center justify-between">
                    <span className="text-[#5B6880]">Selected Plan</span>
                    <span className="font-semibold uppercase text-[#0B1C47]">{currentPlan?.title || 'None'}</span>
                  </div>
                  {currentPlan && (
                    <div className="flex items-center justify-between">
                      <span className="text-[#5B6880]">Billing</span>
                      <span className="font-medium text-[#0B1C47]">{billing === 'yearly' ? 'Yearly' : 'Monthly'}</span>
                    </div>
                  )}
                  <div className="mt-[0.5rem] flex items-center justify-between border-t border-[#E2EAF6] pt-[1rem]">
                    <span className="text-xl font-bold text-[#0B1C47]">Total</span>
                    <span className="home-gold-text text-3xl font-extrabold">
                      ${total}.00{currentPlan && <span className="text-base font-semibold">/{periodLabel}</span>}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-center gap-6">
                <img className="logo-brand h-8 w-auto" src="https://flowbite.s3.amazonaws.com/blocks/e-commerce/brand-logos/visa.svg" alt="Visa" />
                <img className="logo-brand h-8 w-auto" src="https://flowbite.s3.amazonaws.com/blocks/e-commerce/brand-logos/mastercard.svg" alt="Mastercard" />
              </div>
            </div>
          </div>
        </div>
      </section>
    </SitePage>
  )
}

export default CheckoutPage
