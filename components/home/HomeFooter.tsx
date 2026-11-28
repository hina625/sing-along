import React from 'react'
import { FileText, Lock, Shield, ShieldCheck } from 'lucide-react'
import { BrandLogo, GoldDefs, homeFont } from './HomeShared'

const columns = [
  {
    title: 'Account',
    links: [
      { label: 'Profile', href: '/dashboard/settings' },
      { label: 'My Meetings', href: '/dashboard/upcoming' },
      { label: 'Recordings', href: '/dashboard/recordings' },
    ],
  },
  {
    title: 'Information',
    links: [
      { label: 'About', href: '/about' },
      { label: 'Services', href: '/services' },
      { label: 'Pricing', href: '/plans' },
      { label: 'Security', href: '/policy' },
    ],
  },
]

const bottomLinks = [
  { label: 'SSL/TLS Encrypted', icon: Lock, href: undefined },
  { label: 'Privacy Policy', icon: ShieldCheck, href: '/policy' },
  { label: 'Terms of Service', icon: FileText, href: '/terms' },
  { label: 'Security Center', icon: Shield, href: '/policy' },
]

// Store badges render only once real listing URLs are configured.
const APP_STORE_URL = process.env.NEXT_PUBLIC_APP_STORE_URL || ''
const PLAY_STORE_URL = process.env.NEXT_PUBLIC_PLAY_STORE_URL || ''

const HomeFooter = () => (
  // Self-contained (own font scope + gradient defs) so any page can drop it in.
  <footer className={`home-v2 ${homeFont.variable} relative text-white`}>
    <GoldDefs />
    {/* Gold-edged wave joining whatever section sits above */}
    <svg viewBox="0 0 1440 90" preserveAspectRatio="none" className="-mb-px block h-[62px] w-full md:h-[90px]" aria-hidden>
      <path d="M0 90 L0 55 C 360 0, 760 10, 1080 40 C 1260 57, 1360 50, 1440 30 L1440 90 Z" fill="#0B1C40" />
      <path d="M0 55 C 360 0, 760 10, 1080 40 C 1260 57, 1360 50, 1440 30" fill="none" stroke="url(#home-gold-line)" strokeWidth="5" />
    </svg>

    <div className="bg-[#0B1C40]">
    <div className="mx-auto max-w-[1440px] px-[1rem] pb-[5.5rem] pt-[1.5rem] sm:pb-[6rem] md:px-16 md:pt-8 lg:pb-[1.5rem] lg:pr-[6.5rem]">
      <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-[minmax(480px,1.5fr)_auto_1fr_1fr_1fr] lg:gap-12">
        <div className="sm:col-span-2 lg:col-span-1">
          <BrandLogo dark tagline={['Hallelujah Gospel Global']} />
          <p className="!mb-0 !mt-[1.25rem] max-w-sm text-[17px] font-semibold leading-snug text-white">
            Built for teams, organizations, creators, and communities.
          </p>
          <p className="!mb-0 !mt-[0.5rem] max-w-sm text-[15px] leading-snug text-white/85">
            SingAlong Connect is a professional communication platform for meetings, collaboration, live streaming, and audio broadcasting.
          </p>
        </div>

        <span className="hidden w-px self-stretch bg-white/20 lg:block" />

        {columns.map((col) => (
          <div key={col.title}>
            <h4 className="!m-0 !mb-[1rem] text-xl font-semibold !text-white">{col.title}</h4>
            <ul className="!m-0 list-none space-y-3 p-0">
              {col.links.map((l) => (
                <li key={l.label}>
                  <a href={l.href} className="text-[17px] !text-white/85 transition hover:!text-[#F2B035]">
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}

        {(APP_STORE_URL || PLAY_STORE_URL) ? (
          <div>
            <h4 className="!m-0 !mb-[1rem] text-xl font-semibold !text-white">Our Apps</h4>
            <div className="flex flex-col gap-3">
              {APP_STORE_URL && (
                <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer" aria-label="Download on the App Store">
                  <img src="/images/app-store-badge.png" alt="Download on the App Store" className="h-[52px] w-auto rounded-lg border border-white/30" />
                </a>
              )}
              {PLAY_STORE_URL && (
                <a href={PLAY_STORE_URL} target="_blank" rel="noopener noreferrer" aria-label="Get it on Google Play">
                  <img src="/images/google-play-badge.png" alt="Get it on Google Play" className="h-[52px] w-auto rounded-lg border border-white/30" />
                </a>
              )}
            </div>
          </div>
        ) : null}
      </div>

      <div className="!mt-[2.5rem] border-t border-white/20 pt-[1.5rem]">
        <div className="flex flex-col items-center justify-between gap-5 lg:flex-row">
          <ul className="!m-0 flex list-none flex-wrap items-center justify-center gap-x-6 gap-y-3 p-0">
            {bottomLinks.map(({ label, icon: Icon, href }, i) => {
              const inner = (
                <span className="flex items-center gap-2.5 text-[15px] text-white/90">
                  <Icon size={22} className="text-white" /> {label}
                </span>
              )
              return (
                <li key={label} className={`flex items-center gap-6 ${i > 0 ? 'lg:border-l lg:border-white/25 lg:pl-6' : ''}`}>
                  {href ? <a href={href} className="hover:opacity-80">{inner}</a> : inner}
                </li>
              )
            })}
          </ul>
          <p className="!m-0 text-center text-[15px] text-white/90 lg:border-l lg:border-white/25 lg:pl-8">
            © 2026 Hallelujah Gospel Global. All rights reserved.
          </p>
        </div>
      </div>
    </div>
    </div>
  </footer>
)

export default HomeFooter
