import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// The page itself is a client component, so its metadata lives here.
export const metadata: Metadata = {
  title: 'Terms of Service',
  description: 'The terms and conditions for using SingAlong Connect.',
  alternates: { canonical: '/terms' },
  openGraph: { type: 'website', siteName: 'SingAlong Connect', images: ['/images/home/hero-laptop.webp'], title: 'Terms of Service', description: 'The terms and conditions for using SingAlong Connect.', url: '/terms' },
  twitter: { card: 'summary_large_image', images: ['/images/home/hero-laptop.webp'], title: 'Terms of Service', description: 'The terms and conditions for using SingAlong Connect.' },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
