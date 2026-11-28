import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// The page itself is a client component, so its metadata lives here.
export const metadata: Metadata = {
  title: 'Features',
  description: 'Everything you need to meet, collaborate and grow: HD meetings, screen sharing, whiteboard, recording, donations and more.',
  alternates: { canonical: '/features' },
  openGraph: { type: 'website', siteName: 'SingAlong Connect', images: ['/images/home/hero-laptop.webp'], title: 'Features', description: 'Everything you need to meet, collaborate and grow: HD meetings, screen sharing, whiteboard, recording, donations and more.', url: '/features' },
  twitter: { card: 'summary_large_image', images: ['/images/home/hero-laptop.webp'], title: 'Features', description: 'Everything you need to meet, collaborate and grow: HD meetings, screen sharing, whiteboard, recording, donations and more.' },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
