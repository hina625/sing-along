"use client"
import React, { useEffect, useState } from 'react'
import { useClerk, useUser } from '@clerk/nextjs'
import { ArrowRight, Menu, User, X } from 'lucide-react'
import { BrandLogo, homeFont } from './HomeShared'

const links = [
  { label: 'Home', href: '/' },
  { label: 'Features', href: '/features' },
  { label: 'Pricing', href: '/plans' },
  { label: 'About', href: '/about' },
  { label: 'Contact', href: '/contact-us' },
]

// overlay: float over the page top (legacy pages reserve top padding for it).
const HomeNavbar = ({ overlay = false }: { overlay?: boolean }) => {
  const { user } = useUser()
  const { signOut } = useClerk()
  const [isMounted, setIsMounted] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [path, setPath] = useState('/')

  useEffect(() => {
    setIsMounted(true)
    setPath(window.location.pathname)
  }, [])

  // Relative redirect so it can never be built as http:// behind the proxy.
  const signInHref = `/sign-in?redirect_url=${encodeURIComponent('/dashboard')}`

  const actions = isMounted && (
    user ? (
      <>
        <button
          type="button"
          onClick={() => signOut({ redirectUrl: '/' })}
          className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full border-2 border-[#0B1C47] bg-white px-[1.25rem] py-[0.625rem] text-[15px] font-semibold 2xl:px-[1.5rem] 2xl:text-base text-[#0B1C47] transition hover:bg-[#0B1C47] hover:text-white"
        >
          Sign Out
        </button>
        <a href="/dashboard" className="home-gold-btn inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full px-[1.25rem] py-[0.75rem] text-[15px] font-semibold 2xl:px-[1.5rem] 2xl:text-base">
          Dashboard <ArrowRight size={18} />
        </a>
      </>
    ) : (
      <>
        <a
          href={signInHref}
          className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full border-2 border-[#0B1C47] bg-white px-[1.25rem] py-[0.625rem] text-[15px] font-semibold 2xl:px-[1.5rem] 2xl:text-base !text-[#0B1C47] transition hover:bg-[#0B1C47] hover:!text-white"
        >
          <User size={18} fill="currentColor" /> Sign In
        </a>
        <a href="/sign-up" className="home-gold-btn inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full px-[1.25rem] py-[0.75rem] text-[15px] font-semibold 2xl:px-[1.5rem] 2xl:text-base">
          Get Started <ArrowRight size={18} />
        </a>
      </>
    )
  )

  return (
    <header className={`home-v2 ${homeFont.variable} ${overlay ? 'absolute inset-x-0 top-0' : 'relative'} z-30 border-b border-[#E3EAF5] bg-white/95 backdrop-blur`}>
      <div className="mx-auto flex h-[80px] max-w-[1440px] items-center justify-between gap-4 px-[1rem] md:h-[96px] md:px-6 2xl:px-10">
        <BrandLogo tagline={['Hallelujah Gospel Globally', 'Meet • Collaborate • Grow']} />

        <div role="navigation" aria-label="Main" className="hidden items-center gap-6 xl:flex 2xl:gap-10">
          {links.map((l) => {
            const active = path === l.href
            return (
              <a
                key={l.href}
                href={l.href}
                className={`relative whitespace-nowrap py-[0.5rem] text-base font-medium 2xl:text-lg transition ${active ? '!text-[#0B1C47]' : '!text-[#1F2D4D] hover:!text-[#E2900C]'}`}
              >
                {l.label}
                {active && <span className="absolute -bottom-2 left-0 h-[3px] w-full rounded-full bg-[#E9A21B]" />}
              </a>
            )
          })}
        </div>

        <div className="hidden shrink-0 items-center gap-3 xl:flex">{actions}</div>

        <button
          type="button"
          aria-label="Toggle navigation"
          onClick={() => setMenuOpen((o) => !o)}
          className="flex h-11 w-11 items-center justify-center rounded-full border border-[#D9E2F0] text-[#0B1C47] xl:hidden"
        >
          {menuOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>

      {menuOpen && (
        <div className="absolute inset-x-0 top-full border-b border-[#E3EAF5] bg-white px-[1rem] pb-[1.5rem] pt-[0.5rem] shadow-lg xl:hidden">
          {links.map((l) => (
            <a
              key={l.href}
              href={l.href}
              className={`block border-b border-[#EEF2F8] py-[0.75rem] text-lg font-medium ${path === l.href ? '!text-[#E2900C]' : '!text-[#0B1C47]'}`}
            >
              {l.label}
            </a>
          ))}
          <div className="mt-[1rem] flex flex-col gap-3">{actions}</div>
        </div>
      )}
    </header>
  )
}

export default HomeNavbar
