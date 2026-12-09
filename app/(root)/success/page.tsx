import React from 'react'
import { CheckCircle2 } from 'lucide-react'
import { Gold } from '@/components/home/HomeShared'
import { GoldButton, PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'
import connectDB from '@/lib/connnectDB'
import donationModel from '@/lib/donationModel'
import subscriptionModel from '@/lib/userModel'
import { getPlan } from '@/constants'

// Always render per request: the receipt is looked up server-side.
export const dynamic = 'force-dynamic'

interface SuccessPageProps {
  // A Promise since Next 15.
  searchParams: Promise<{
    type?: string
    receipt?: string
  }>
}

// Receipts are shown for a limited time after the purchase so an old /success
// URL lingering in browser history doesn't keep exposing the details.
const RECEIPT_TTL_MS = 7 * 24 * 60 * 60 * 1000

const formatDate = (date: Date) => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${month}/${day}/${year}`
}

type DonationReceipt = { kind: 'donation'; name: string; amount: number; frequency: string | null; date: Date }
type PlanReceipt = { kind: 'plan'; planTitle: string; amount: number; billing: string; date: Date; expires: Date | null }

async function loadReceipt(type: string | undefined, token: string | undefined): Promise<DonationReceipt | PlanReceipt | null> {
  if (!token || !/^[a-f0-9]{32}$/i.test(token)) return null
  try {
    await connectDB()
    if (type === 'plan') {
      const sub: any = await subscriptionModel.findOne({ last_receipt_token: token }).lean()
      if (!sub || !sub.last_paid_at) return null
      const paidAt = new Date(sub.last_paid_at)
      if (Date.now() - paidAt.getTime() > RECEIPT_TTL_MS) return null
      return {
        kind: 'plan',
        planTitle: getPlan(sub.subscription).title,
        amount: Number(sub.last_amount) || 0,
        billing: sub.billing === 'yearly' ? 'yearly' : 'every 30 days',
        date: paidAt,
        expires: sub.subscription_expire ? new Date(sub.subscription_expire) : null,
      }
    }
    const d: any = await donationModel.findOne({ receiptToken: token }).lean()
    if (!d) return null
    const date = new Date(d.timestamp)
    if (Date.now() - date.getTime() > RECEIPT_TTL_MS) return null
    return {
      kind: 'donation',
      name: `${d.firstName || ''} ${d.lastName || ''}`.trim(),
      amount: Number(d.amount) || 0,
      frequency: d.isRecurring ? d.frequency : null,
      date,
    }
  } catch (err) {
    console.error('success receipt lookup failed', err)
    return null
  }
}

const SuccessPage = async (props: SuccessPageProps) => {
  const searchParams = await props.searchParams
  const type = searchParams?.type === 'plan' ? 'plan' : 'donation'
  const receipt = await loadReceipt(type, searchParams?.receipt)

  if (type === 'plan') {
    const plan = receipt?.kind === 'plan' ? receipt : null
    return (
      <SitePage>
        <PageHero eyebrow="Thank you" title={<>Subscription <Gold>Activated!</Gold></>} />
        <section className={`${sectionCls} !pt-[1rem]`}>
          <div className={containerCls}>
            <div className={`${cardCls} mx-auto max-w-[680px] p-[1.75rem] md:p-[2.5rem]`}>
              <CheckCircle2 size={64} strokeWidth={1.6} className="mx-auto text-emerald-600" />
              <p className="m-0 mt-[1.5rem] text-base leading-relaxed text-[#2B3A55]">
                {plan
                  ? <>Your <strong>{plan.planTitle}</strong> plan is now active. A receipt has been sent to your email.</>
                  : <>Thank you for your purchase. Your plan will appear on your dashboard shortly, and a receipt has been sent to your email.</>}
              </p>
              {plan && (
                <div className="mt-[1.25rem] space-y-2 rounded-2xl border border-[#F4D08A] bg-gradient-to-b from-[#FFFBF1] to-white p-[1.25rem] text-base text-[#0B1C47]">
                  <p className="m-0"><strong>Amount:</strong> ${plan.amount.toFixed(2)} ({plan.billing})</p>
                  <p className="m-0"><strong>Date:</strong> {formatDate(plan.date)}</p>
                  {plan.expires && <p className="m-0"><strong>Renews:</strong> {formatDate(plan.expires)}</p>}
                </div>
              )}
              <div className="mt-[2rem] text-center">
                <GoldButton href="/dashboard">Go to Dashboard</GoldButton>
              </div>
            </div>
          </div>
        </section>
      </SitePage>
    )
  }

  const gift = receipt?.kind === 'donation' ? receipt : null
  return (
    <SitePage>
      <PageHero eyebrow="Thank you" title={<>Partnership Support <Gold>Received Successfully!</Gold></>} />

      <section className={`${sectionCls} !pt-[1rem]`}>
        <div className={containerCls}>
          <div className={`${cardCls} mx-auto max-w-[680px] p-[1.75rem] md:p-[2.5rem]`}>
            <CheckCircle2 size={64} strokeWidth={1.6} className="mx-auto text-emerald-600" />
            {gift?.name && <p className="m-0 mt-[1.5rem] text-lg font-semibold text-[#0B1C47]">{`Hello ${gift.name},`}</p>}
            <p className="m-0 mt-[0.75rem] text-base leading-relaxed text-[#2B3A55]">
              Thank you for partnering with Hallelujah Gospel Globally. Your support and generosity help us
              continue building meaningful connections and creating a platform that brings people together
              worldwide.
            </p>
            {gift && (
              <div className="mt-[1.25rem] space-y-2 rounded-2xl border border-[#F4D08A] bg-gradient-to-b from-[#FFFBF1] to-white p-[1.25rem] text-base text-[#0B1C47]">
                <p className="m-0">
                  <strong>Partnership Amount:</strong> ${gift.amount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                  {gift.frequency ? ` (${gift.frequency})` : ''}
                </p>
                <p className="m-0">
                  <strong>Date:</strong> {formatDate(gift.date)}
                </p>
              </div>
            )}
            <p className="m-0 mt-[1.25rem] text-base leading-relaxed text-[#2B3A55]">
              We truly appreciate your trust and support. Thank you for being part of our journey.
            </p>
            <p className="m-0 mt-[1rem] text-base leading-relaxed text-[#2B3A55]">
              Warm regards,
              <br />
              The Hallelujah Gospel Globally Team
            </p>
            <div className="mt-[2rem] text-center">
              <GoldButton href="/">Go Back</GoldButton>
            </div>
          </div>
        </div>
      </section>
    </SitePage>
  )
}

export default SuccessPage
