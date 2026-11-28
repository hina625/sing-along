import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// The page itself is a client component, so its metadata lives here.
export const metadata: Metadata = {
  title: 'Public Meetings',
  description: 'Browse and join public meetings and gatherings happening on SingAlong Connect.',
  alternates: { canonical: '/meetings' },
  openGraph: { type: 'website', siteName: 'SingAlong Connect', images: ['/images/home/hero-laptop.webp'], title: 'Public Meetings', description: 'Browse and join public meetings and gatherings happening on SingAlong Connect.', url: '/meetings' },
  twitter: { card: 'summary_large_image', images: ['/images/home/hero-laptop.webp'], title: 'Public Meetings', description: 'Browse and join public meetings and gatherings happening on SingAlong Connect.' },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
