import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// The page itself is a client component, so its metadata lives here.
export const metadata: Metadata = {
  title: 'Features',
  description: 'HD video and audio, encryption, custom branding and interactive tools — explore what SingAlong Connect offers.',
  alternates: { canonical: '/feature' },
  openGraph: { type: 'website', siteName: 'SingAlong Connect', images: ['/images/home/hero-laptop.webp'], title: 'Features', description: 'HD video and audio, encryption, custom branding and interactive tools — explore what SingAlong Connect offers.', url: '/feature' },
  twitter: { card: 'summary_large_image', images: ['/images/home/hero-laptop.webp'], title: 'Features', description: 'HD video and audio, encryption, custom branding and interactive tools — explore what SingAlong Connect offers.' },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
