import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// The page itself is a client component, so its metadata lives here.
export const metadata: Metadata = {
  title: 'Pricing',
  description: 'Simple plans for individuals, teams, ministries and enterprises. Start free and upgrade when you grow.',
  alternates: { canonical: '/plans' },
  openGraph: { type: 'website', siteName: 'SingAlong Connect', images: ['/images/home/hero-laptop.webp'], title: 'Pricing', description: 'Simple plans for individuals, teams, ministries and enterprises. Start free and upgrade when you grow.', url: '/plans' },
  twitter: { card: 'summary_large_image', images: ['/images/home/hero-laptop.webp'], title: 'Pricing', description: 'Simple plans for individuals, teams, ministries and enterprises. Start free and upgrade when you grow.' },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
