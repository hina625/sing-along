import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// The page itself is a client component, so its metadata lives here.
export const metadata: Metadata = {
  title: 'Contact Us',
  description: "Questions about SingAlong Connect? Get in touch with our team and we'll respond as soon as possible.",
  alternates: { canonical: '/contact-us' },
  openGraph: { type: 'website', siteName: 'SingAlong Connect', images: ['/images/home/hero-laptop.webp'], title: 'Contact Us', description: "Questions about SingAlong Connect? Get in touch with our team and we'll respond as soon as possible.", url: '/contact-us' },
  twitter: { card: 'summary_large_image', images: ['/images/home/hero-laptop.webp'], title: 'Contact Us', description: "Questions about SingAlong Connect? Get in touch with our team and we'll respond as soon as possible." },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
