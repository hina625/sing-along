import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// The page itself is a client component, so its metadata lives here.
export const metadata: Metadata = {
  title: 'How to Use',
  description: 'Get started with SingAlong Connect: create an account, set up your meeting and invite your participants in minutes.',
  alternates: { canonical: '/how-to-use' },
  openGraph: { type: 'website', siteName: 'SingAlong Connect', images: ['/images/home/hero-laptop.webp'], title: 'How to Use', description: 'Get started with SingAlong Connect: create an account, set up your meeting and invite your participants in minutes.', url: '/how-to-use' },
  twitter: { card: 'summary_large_image', images: ['/images/home/hero-laptop.webp'], title: 'How to Use', description: 'Get started with SingAlong Connect: create an account, set up your meeting and invite your participants in minutes.' },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
