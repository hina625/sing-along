import React from 'react'
import type { Metadata } from 'next'
import { Gold } from '@/components/home/HomeShared'
import { PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'
import ManageGiftClient from './ManageGiftClient'

// The link carries a private token: keep it out of search engines and referrers.
export const metadata: Metadata = {
  title: 'Manage your gift',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

interface ManagePageProps {
  searchParams: Promise<{ token?: string }>
}

const ManageGiftPage = async ({ searchParams }: ManagePageProps) => {
  const { token } = await searchParams
  return (
    <SitePage>
      <PageHero eyebrow="Partnership" title={<>Manage your <Gold>recurring gift</Gold></>} />
      <section className={`${sectionCls} !pt-[1rem]`}>
        <div className={containerCls}>
          <div className={`${cardCls} mx-auto max-w-[680px] p-[1.75rem] md:p-[2.5rem]`}>
            <ManageGiftClient token={typeof token === 'string' ? token : ''} />
          </div>
        </div>
      </section>
    </SitePage>
  )
}

export default ManageGiftPage
