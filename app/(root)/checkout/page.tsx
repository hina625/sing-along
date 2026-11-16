'use client'
import { CreditCard, Lock, ShieldCheck } from 'lucide-react'
import { Gold, IconTile, Swoosh } from '@/components/home/HomeShared'
import { PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'
import { useToast } from '@/components/ui/use-toast'
import { planslist } from '@/constants'
import { useUser } from '@clerk/nextjs'
import axios from 'axios'
import { useRouter } from 'next/navigation';
import React, { useState } from 'react'

interface props 
{
  searchParams: {
    plan?: string
  }
}

const page = ({searchParams}:props) => {
  const planKey = searchParams?.plan || '';
  const currentPlan = planslist[planKey];

  const [cardNumber,setCardNumber] = useState('');
  const [expire,setExpire] = useState('');
  const [cvv,setCvv] = useState('');
  const [loading, setLoading] = useState(false);
  const {user} = useUser();
  const {toast} = useToast();
  const router = useRouter()


  const handleCardNumberChange = (e:React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target.value.replace(/\D/g, ''); // Remove all non-digit characters
    const formattedCardNumber = input.replace(/(\d{4})(?=\d)/g, '$1-'); // Add hyphen every 4 digits
    setCardNumber(formattedCardNumber.slice(0, 19)); // Limit to 19 characters (16 digits + 3 hyphens)
  };

  const handleExpiryDateChange = (e:React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target.value.replace(/\D/g, ''); // Remove all non-digit characters
    const formattedExpiryDate = input.replace(/(\d{2})(?=\d)/, '$1/'); // Add slash after 2 digits
    setExpire(formattedExpiryDate.slice(0, 5)); // Limit to 5 characters (MM/YY)
  };

 

  const handlePayment = async (e: React.FormEvent<HTMLFormElement>) => {
    try {
      e.preventDefault();
      setLoading(true)
      if(!searchParams.plan){
        toast({
          title: 'please select plan.'
        })
        return
      }
      
      if(!user){
        toast({
          title: 'please login first.'
        })
        return
      }

      if(!cardNumber || !cvv || !expire){
        toast({
          title: 'please fill all fields.'
        })
        return
      }

      const res = await axios.post(`/api/v1/payment`,{
        cardNumber: cardNumber.replaceAll('-',''),
        expiryMonth: expire.split('/')[0],
        expiryYear: expire.split('/')[1],
        cvv: cvv,
        amount: currentPlan?.price || 0,
        email: user?.primaryEmailAddress?.emailAddress,
        firstName: `${user?.firstName || ''} ${user?.lastName || ''}`,
        user_id: user.id,
        plan: planKey,
      
      },{
        headers: {
          'Content-Type': 'application/json'
        }
      });
      setLoading(false);

      if(res.data.success){
        router.push(`/success?session_id=${res.data.transactionId}`);
      }
      
    } catch (error : any) {
      setLoading(false)
      toast({
        title: error?.response?.data?.message
      });
      console.log(error.message);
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
            <form onSubmit={handlePayment} className={`${cardCls} space-y-5 p-[1.5rem] md:p-[2rem]`}>
              <div className="flex items-center gap-[0.75rem] border-b border-[#E2EAF6] pb-[1rem]">
                <IconTile size="sm"><CreditCard size={20} /></IconTile>
                <h3 className="m-0 text-xl font-bold text-[#0B1C47]">Payment Details</h3>
              </div>

              <div>
                <label htmlFor="card-number-input" className={labelCls}>Card Number*</label>
                <input
                  type="text"
                  id="card-number-input"
                  className={fieldCls}
                  placeholder="xxxx-xxxx-xxxx-xxxx"
                  required
                  value={cardNumber}
                  onChange={handleCardNumberChange}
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
                    className={fieldCls}
                    placeholder="MM/YY"
                    required
                    value={expire}
                    onChange={handleExpiryDateChange}
                  />
                </div>
                <div>
                  <label htmlFor="cvv-input" className={labelCls}>CVV*</label>
                  <input
                    type="number"
                    id="cvv-input"
                    className={fieldCls}
                    placeholder="•••"
                    required
                    value={cvv}
                    onChange={(e) => setCvv(e.target.value)}
                    maxLength={3}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="home-gold-btn flex w-full items-center justify-center gap-[0.75rem] rounded-full py-[0.875rem] text-lg font-semibold disabled:opacity-70"
              >
                <Lock size={20} />
                {loading ? 'Processing...' : `Pay $${currentPlan?.price || 0}.00 Now`}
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
                  <div className="flex items-center justify-between">
                    <span className="text-[#5B6880]">Base Price</span>
                    <span className="font-medium text-[#0B1C47]">${(currentPlan?.price || 0) + (currentPlan?.saving || 0)}.00</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#5B6880]">Savings</span>
                    <span className="font-medium text-emerald-600">-${currentPlan?.saving || 0}.00</span>
                  </div>
                  <div className="mt-[0.5rem] flex items-center justify-between border-t border-[#E2EAF6] pt-[1rem]">
                    <span className="text-xl font-bold text-[#0B1C47]">Total</span>
                    <span className="home-gold-text text-3xl font-extrabold">${currentPlan?.price || 0}.00</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-center gap-6">
                <img className="logo-brand h-8 w-auto" src="https://flowbite.s3.amazonaws.com/blocks/e-commerce/brand-logos/paypal.svg" alt="paypal" />
                <img className="logo-brand h-8 w-auto" src="https://flowbite.s3.amazonaws.com/blocks/e-commerce/brand-logos/visa.svg" alt="visa" />
                <img className="logo-brand h-8 w-auto" src="https://flowbite.s3.amazonaws.com/blocks/e-commerce/brand-logos/mastercard.svg" alt="mastercard" />
              </div>
            </div>
          </div>
        </div>
      </section>
    </SitePage>
  )
}

export default page