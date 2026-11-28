import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// The page itself is a client component, so its metadata lives here.
export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'How SingAlong Connect collects, uses and protects your personal information.',
  alternates: { canonical: '/policy' },
  openGraph: { type: 'website', siteName: 'SingAlong Connect', images: ['/images/home/hero-laptop.webp'], title: 'Privacy Policy', description: 'How SingAlong Connect collects, uses and protects your personal information.', url: '/policy' },
  twitter: { card: 'summary_large_image', images: ['/images/home/hero-laptop.webp'], title: 'Privacy Policy', description: 'How SingAlong Connect collects, uses and protects your personal information.' },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
