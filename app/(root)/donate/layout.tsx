import type { Metadata } from 'next'
import type { ReactNode } from 'react'

const title = 'Donate'
const description = 'Partner with SingAlong Connect. Your one-time or recurring gift keeps this community growing. Payments are secured by Authorize.Net.'

// The page itself is a client component, so its metadata lives here.
export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: '/donate' },
  openGraph: { type: 'website', siteName: 'SingAlong Connect', images: ['/images/home/hero-laptop.webp'], title, description, url: '/donate' },
  twitter: { card: 'summary_large_image', images: ['/images/home/hero-laptop.webp'], title, description },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
