import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// The page itself is a client component, so its metadata lives here.
export const metadata: Metadata = {
  title: 'Services',
  description: 'Meetings, webinars, worship gatherings, live streaming and audio broadcasting — the services SingAlong Connect provides.',
  alternates: { canonical: '/services' },
  openGraph: { type: 'website', siteName: 'SingAlong Connect', images: ['/images/home/hero-laptop.webp'], title: 'Services', description: 'Meetings, webinars, worship gatherings, live streaming and audio broadcasting — the services SingAlong Connect provides.', url: '/services' },
  twitter: { card: 'summary_large_image', images: ['/images/home/hero-laptop.webp'], title: 'Services', description: 'Meetings, webinars, worship gatherings, live streaming and audio broadcasting — the services SingAlong Connect provides.' },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
