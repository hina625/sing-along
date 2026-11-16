import React from 'react'
import { Montserrat } from 'next/font/google'

export const homeFont = Montserrat({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-home',
})

export const NAVY = '#0B1C47'

// Shared gradient defs; every Swoosh references these ids.
export const GoldDefs = () => (
  <svg width="0" height="0" className="absolute" aria-hidden>
    <defs>
      <linearGradient id="home-gold-grad" x1="0" y1="1" x2="1" y2="0">
        <stop offset="0%" stopColor="#FFE7A3" stopOpacity="0.2" />
        <stop offset="45%" stopColor="#F5B42A" />
        <stop offset="100%" stopColor="#E08B0B" />
      </linearGradient>
      <linearGradient id="home-gold-line" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#E9A21B" stopOpacity="0" />
        <stop offset="30%" stopColor="#F2B035" />
        <stop offset="70%" stopColor="#E08B0B" />
        <stop offset="100%" stopColor="#E9A21B" stopOpacity="0" />
      </linearGradient>
    </defs>
  </svg>
)

// Gold ribbon in a section corner. corner="tl" sweeps from the left edge to the top edge.
export const Swoosh = ({ corner }: { corner: 'tl' | 'br' }) => (
  <svg
    viewBox="0 0 320 180"
    fill="none"
    aria-hidden
    className={`pointer-events-none absolute z-0 w-[180px] md:w-[300px] ${corner === 'tl' ? 'left-0 top-0' : 'bottom-0 right-0 rotate-180'}`}
  >
    <path d="M0 150 C 70 95, 170 35, 300 8" stroke="url(#home-gold-grad)" strokeWidth="10" strokeLinecap="round" />
    <path d="M0 175 C 80 120, 190 55, 310 26" strokeLinecap="round" stroke="url(#home-gold-grad)" strokeWidth="2.5" opacity="0.7" />
  </svg>
)

export const Gold = ({ children }: { children: React.ReactNode }) => (
  <span className="home-gold-text">{children}</span>
)

// Small uppercase label. variant="pill" draws the gold-bordered capsule, "plain" just the text; both get side rules.
export const Eyebrow = ({ children, variant = 'pill' }: { children: React.ReactNode; variant?: 'pill' | 'plain' }) => (
  <div className="flex items-center justify-center gap-3 md:gap-5">
    <span className="hidden sm:block h-[2px] w-16 md:w-24 bg-gradient-to-r from-transparent to-[#E9A21B]" />
    <span
      className={
        variant === 'pill'
          ? 'rounded-full border-2 border-[#F2B035] bg-gradient-to-b from-white to-[#FFF6E2] px-[1.5rem] md:px-10 py-[0.375rem] md:py-2 text-xs md:text-base font-semibold uppercase tracking-[0.22em] text-[#0B1C47] shadow-[0_6px_16px_-8px_rgba(233,162,27,0.6)]'
          : 'text-xs md:text-base font-semibold uppercase tracking-[0.22em] text-[#0B1C47]'
      }
    >
      {children}
    </span>
    <span className="hidden sm:block h-[2px] w-16 md:w-24 bg-gradient-to-l from-transparent to-[#E9A21B]" />
  </div>
)

export const SectionTitle = ({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) => (
  <div className="mx-auto max-w-5xl text-center">
    <h2 className="m-0 mt-[1rem] text-3xl font-bold leading-tight tracking-tight text-[#0B1C47] md:text-5xl">{children}</h2>
    {sub ? <p className="mx-auto mb-0 mt-[1rem] max-w-3xl text-base leading-relaxed text-[#2B3A55] md:text-lg">{sub}</p> : null}
  </div>
)

export const IconTile = ({ children, size = 'md' }: { children: React.ReactNode; size?: 'sm' | 'md' }) => (
  <span
    className={`flex shrink-0 items-center justify-center rounded-2xl border border-[#F5D58A] bg-gradient-to-b from-[#FFF8E6] to-[#FDEBC2] text-[#E2900C] shadow-[0_8px_18px_-10px_rgba(224,139,11,0.7)] ${size === 'md' ? 'h-14 w-14 md:h-16 md:w-16' : 'h-10 w-10'}`}
  >
    {children}
  </span>
)

// Emblem + "SING ALONG® CONNECT" wordmark used in the header and footer.
export const BrandLogo = ({ dark = false, tagline }: { dark?: boolean; tagline: string[] }) => (
  <a href="/" className="flex shrink-0 items-center gap-3">
    <img src="/images/home/emblem.png" alt="Sing Along Connect" className="h-11 w-11 sm:h-14 sm:w-14 md:h-[62px] md:w-[62px] 2xl:h-[74px] 2xl:w-[74px] object-contain drop-shadow" />
    <span className="flex flex-col leading-none">
      <span className="flex items-start gap-1 whitespace-nowrap text-[16px] font-extrabold sm:text-[20px] md:text-[24px] 2xl:text-[30px]">
        <span className="bg-gradient-to-b from-[#FF6A1A] to-[#D9280F] bg-clip-text text-transparent">SING ALONG</span>
        <span className={`-mt-[0.25rem] text-[10px] leading-none ${dark ? 'text-white' : 'text-[#0B1C47]'}`}>®</span>
        <span className="home-gold-text">CONNECT</span>
      </span>
      {tagline.map((t, i) => (
        <span
          key={t}
          className={`mt-[0.375rem] whitespace-nowrap font-semibold uppercase ${i === 0 ? 'text-[8px] tracking-[0.28em] md:text-[12px]' : 'text-[7px] tracking-[0.42em] md:text-[10px]'} ${dark ? 'text-white/90' : 'text-[#0B1C47]'}`}
        >
          {t}
        </span>
      ))}
    </span>
  </a>
)
