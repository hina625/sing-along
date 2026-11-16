import React from 'react'
import { BrandLogo, GoldDefs, Swoosh, homeFont } from './HomeShared'

// Clerk widget styling to match the navy/gold site.
export const clerkAppearance = {
  variables: {
    colorPrimary: '#0B1C47',
    colorText: '#0B1C47',
    borderRadius: '0.75rem',
    fontFamily: 'var(--font-home), Montserrat, sans-serif',
  },
  elements: {
    card: 'shadow-[0_24px_50px_-28px_rgba(11,28,71,0.45)] border border-[#E2EAF6]',
    formButtonPrimary: 'home-gold-btn !rounded-full !py-[0.75rem] !text-base !font-semibold !normal-case',
    footerActionLink: '!text-[#E2900C] hover:!text-[#B7700A]',
  },
}

// Centered single-card layout for sign-in, sign-up and invite pages.
const AuthShell = ({ children }: { children: React.ReactNode }) => (
  <main className={`home-v2 ${homeFont.variable} relative flex min-h-screen w-full flex-col items-center overflow-hidden bg-gradient-to-br from-[#F7FAFE] via-[#EEF4FC] to-[#E3ECF8] px-[1rem] py-[2.5rem]`}>
    <GoldDefs />
    <Swoosh corner="tl" />
    <Swoosh corner="br" />
    <div className="relative z-10">
      <BrandLogo tagline={['Hallelujah Gospel Globally', 'Meet • Collaborate • Grow']} />
    </div>
    <div className="relative z-10 flex w-full flex-1 items-center justify-center py-[2rem]">{children}</div>
  </main>
)

export default AuthShell
