'use client'

import { useSearchParams } from 'next/navigation'
import React, { Suspense } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { Gold } from '@/components/home/HomeShared'
import { GoldButton, PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'

const formatDate = (date: Date) => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${month}/${day}/${year}`
}

const SuccessContent = () => {
  const searchParams = useSearchParams()
  const name = searchParams.get('name') || ''
  const amount = searchParams.get('amount') || ''
  const frequency = searchParams.get('frequency') || ''
  const isRecurring = searchParams.get('recurring') === '1'
  const date = formatDate(new Date())

  return (
    <SitePage>
      <PageHero eyebrow="Thank you" title={<>Partnership Support <Gold>Received Successfully!</Gold></>} />

      <section className={`${sectionCls} !pt-[1rem]`}>
        <div className={containerCls}>
          <div className={`${cardCls} mx-auto max-w-[680px] p-[1.75rem] md:p-[2.5rem]`}>
            <CheckCircle2 size={64} strokeWidth={1.6} className="mx-auto text-emerald-600" />
            {name && <p className="m-0 mt-[1.5rem] text-lg font-semibold text-[#0B1C47]">{`Hello ${name},`}</p>}
            <p className="m-0 mt-[0.75rem] text-base leading-relaxed text-[#2B3A55]">
              Thank you for partnering with Hallelujah Gospel Globally. Your support and generosity help us
              continue building meaningful connections and creating a platform that brings people together
              worldwide.
            </p>
            {amount && (
              <div className="mt-[1.25rem] space-y-2 rounded-2xl border border-[#F4D08A] bg-gradient-to-b from-[#FFFBF1] to-white p-[1.25rem] text-base text-[#0B1C47]">
                <p className="m-0">
                  <strong>Partnership Amount:</strong> ${amount}
                  {isRecurring && frequency ? ` (${frequency})` : ''}
                </p>
                <p className="m-0">
                  <strong>Date:</strong> {date}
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

const Page = () => {
  return (
    <Suspense fallback={null}>
      <SuccessContent />
    </Suspense>
  )
}

export default Page
