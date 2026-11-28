import type { Metadata } from 'next'
import { Gold } from '@/components/home/HomeShared'
import { GoldButton, OutlineButton, PageHero, SitePage } from '@/components/home/SitePage'

export const metadata: Metadata = {
  title: 'Page not found',
  robots: { index: false },
}

export default function NotFound() {
  return (
    <SitePage>
      <PageHero
        eyebrow="404"
        title={<>Page <Gold>not found</Gold></>}
        sub="The page you're looking for doesn't exist or may have moved. If you followed a meeting link, ask the host for a fresh invite."
      >
        <div className="mt-[2rem] flex flex-col justify-center gap-[1rem] sm:flex-row">
          <GoldButton href="/">Back to home</GoldButton>
          <OutlineButton href="/dashboard">Go to dashboard</OutlineButton>
        </div>
      </PageHero>
    </SitePage>
  )
}
