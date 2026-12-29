import React from 'react'
import { ArrowRight } from 'lucide-react'
import HomeNavbar from './HomeNavbar'
import HomeFooter from './HomeFooter'
import SiteAds from '@/components/ads/SiteAds'
import { Eyebrow, Swoosh, homeFont } from './HomeShared'

export const sectionCls = 'relative overflow-hidden bg-[#F5F8FD] py-[4rem] md:py-[5rem]'
export const containerCls = 'relative z-10 mx-auto max-w-[1280px] px-[1rem] md:px-[3rem]'
export const cardCls = 'rounded-[26px] border border-[#E2EAF6] bg-white shadow-[0_20px_45px_-28px_rgba(11,28,71,0.4)]'

// Light navy/gold shell for the public inner pages. Deliberately not wrapped in the
// legacy `zeeshan` class, whose Bootstrap rules clash with Tailwind utilities.
// `ads` adds an ad row above the footer: never on checkout, donation or account pages.
export const SitePage = ({ children, ads = false }: { children: React.ReactNode; ads?: boolean }) => (
  <div className={`home-v2 ${homeFont.variable} min-h-screen w-full overflow-x-hidden bg-[#F5F8FD]`}>
    <HomeNavbar />
    {children}
    {ads && <SiteAds placement="sa_strip" count={2} className="px-[1rem] pb-[4rem] md:px-[3rem]" />}
    <HomeFooter />
  </div>
)

export const PageHero = ({
  eyebrow,
  title,
  sub,
  children,
}: {
  eyebrow: string
  title: React.ReactNode
  sub?: React.ReactNode
  children?: React.ReactNode
}) => (
  <section className="relative overflow-hidden bg-gradient-to-br from-[#F7FAFE] via-[#EEF4FC] to-[#E3ECF8]">
    <Swoosh corner="tl" />
    <div className="relative z-10 mx-auto max-w-[1000px] px-[1rem] pb-[7rem] pt-[4rem] text-center md:pb-[9rem] md:pt-[5rem]">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h1 className="m-0 mt-[1.25rem] text-[36px] font-bold leading-[1.1] tracking-tight text-[#0B1C47] md:text-[60px]">{title}</h1>
      {sub ? <p className="mx-auto mb-0 mt-[1.25rem] max-w-[720px] text-base leading-relaxed text-[#1F2D4D] md:text-xl">{sub}</p> : null}
      {children}
    </div>
    <svg viewBox="0 0 1440 120" preserveAspectRatio="none" className="absolute bottom-0 left-0 z-10 h-[60px] w-full md:h-[110px]" aria-hidden>
      <path d="M0 120 L0 30 C 260 100, 640 115, 960 90 C 1180 72, 1340 40, 1440 10 L1440 120 Z" fill="#F5F8FD" />
      <path d="M480 108 C 700 112, 860 102, 960 90 C 1180 72, 1340 40, 1440 10" fill="none" stroke="url(#home-gold-line)" strokeWidth="4" />
    </svg>
  </section>
)

export const GoldButton = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} className="home-gold-btn inline-flex items-center justify-center gap-[0.75rem] whitespace-nowrap rounded-full px-[2rem] py-[0.875rem] text-lg font-semibold">
    {children} <ArrowRight size={20} />
  </a>
)

export const OutlineButton = ({ href, children, onDark = false }: { href: string; children: React.ReactNode; onDark?: boolean }) => (
  <a
    href={href}
    className={`inline-flex items-center justify-center gap-[0.75rem] whitespace-nowrap rounded-full border-2 px-[2rem] py-[0.75rem] text-lg font-semibold transition ${onDark ? 'border-white/70 !text-white hover:bg-white hover:!text-[#0B1C47]' : 'border-[#0B1C47] bg-white !text-[#0B1C47] hover:bg-[#0B1C47] hover:!text-white'}`}
  >
    {children}
  </a>
)

// Navy closing band used at the bottom of inner pages.
export const CtaBand = ({ title, sub, children }: { title: React.ReactNode; sub: React.ReactNode; children: React.ReactNode }) => (
  <section className={sectionCls}>
    <Swoosh corner="br" />
    <div className={containerCls}>
      <div className="relative overflow-hidden rounded-[32px] bg-gradient-to-br from-[#0B2563] via-[#0B1C47] to-[#0A1638] px-[1.5rem] py-[3rem] text-center shadow-[0_30px_60px_-30px_rgba(11,28,71,0.8)] md:px-[4rem] md:py-[4rem]">
        <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-[#F2B035]/20 blur-3xl" />
        <h2 className="m-0 text-3xl font-bold leading-tight !text-white md:text-[44px]">{title}</h2>
        <p className="mx-auto mb-0 mt-[1rem] max-w-[640px] text-base leading-relaxed text-white/80 md:text-lg">{sub}</p>
        <div className="mt-[2rem] flex flex-col justify-center gap-[1rem] sm:flex-row">{children}</div>
      </div>
    </div>
  </section>
)
