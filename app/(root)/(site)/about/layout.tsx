import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// The page itself is a client component, so its metadata lives here.
export const metadata: Metadata = {
  title: 'About Us',
  description: 'Learn about SingAlong Connect by Hallelujah Gospel Global — the people and mission behind our meeting, collaboration and streaming platform.',
  alternates: { canonical: '/about' },
  openGraph: { type: 'website', siteName: 'SingAlong Connect', images: ['/images/home/hero-laptop.webp'], title: 'About Us', description: 'Learn about SingAlong Connect by Hallelujah Gospel Global — the people and mission behind our meeting, collaboration and streaming platform.', url: '/about' },
  twitter: { card: 'summary_large_image', images: ['/images/home/hero-laptop.webp'], title: 'About Us', description: 'Learn about SingAlong Connect by Hallelujah Gospel Global — the people and mission behind our meeting, collaboration and streaming platform.' },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
