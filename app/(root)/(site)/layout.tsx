import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// The home page (./page.tsx) is a client component, so its canonical lives
// here. Every sibling page in (site) sets its own `alternates.canonical` in its
// layout, which overrides this — new (site) pages MUST do the same.
export const metadata: Metadata = {
  alternates: { canonical: '/' },
}

export default function Layout({ children }: { children: ReactNode }) {
  return children
}
