"use client"
import React from 'react'
import { Check, Globe, Lock, Smartphone, Users } from 'lucide-react'
import { Gold, IconTile, Swoosh } from '@/components/home/HomeShared'
import { CtaBand, GoldButton, PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'

const StepBadge = ({ n }: { n: number }) => (
    <span className="home-gold-btn flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-2xl font-bold">{n}</span>
)

const StepImage = ({ src, alt }: { src: string; alt: string }) => (
    <div className="w-full rounded-[28px] border-2 border-[#F4D08A] bg-white p-[0.75rem] shadow-[0_20px_45px_-28px_rgba(11,28,71,0.4)] lg:w-1/2">
        <img src={src} alt={alt} className="w-full rounded-[20px] object-cover" />
    </div>
)

const HowToUsePage = () => {
    return (
        <SitePage ads>
            <PageHero
                eyebrow="How it works"
                title={<>Master Your <br /><Gold>Performance</Gold></>}
                sub="Discover how to navigate the SingAlong Connect platform, host global meetings, and ensure the highest quality for your audience."
            />

            <section className={sectionCls}>
                <Swoosh corner="br" />
                <div className={`${containerCls} space-y-[5rem]`}>
                    {/* Step 1: Getting Started */}
                    <div className="flex flex-col items-center gap-[3rem] lg:flex-row">
                        <div className="w-full lg:w-1/2">
                            <div className="flex items-center gap-[1rem]">
                                <StepBadge n={1} />
                                <h2 className="m-0 text-3xl font-bold leading-tight text-[#0B1C47] md:text-[44px]">Creating Your <Gold>Account</Gold></h2>
                            </div>
                            <p className="m-0 mt-[1.25rem] text-base leading-relaxed text-[#2B3A55] md:text-lg">
                                Join the global community in seconds. Visit our secure login page or use the app&apos;s fast-registration to set up your profile.
                            </p>
                            <ul className="m-0 mt-[1.5rem] list-none space-y-3 p-0">
                                {[
                                    "Enter your Name & Email Address",
                                    "Choose your Country for localized sync",
                                    "Set a strong password to protect your recordings"
                                ].map((item) => (
                                    <li key={item} className="flex items-center gap-[0.75rem] text-base text-[#1F2D4D] md:text-lg">
                                        <Check size={22} strokeWidth={3} className="shrink-0 text-[#E9A21B]" />
                                        {item}
                                    </li>
                                ))}
                            </ul>
                        </div>
                        <StepImage src="/images/home/step-1.webp" alt="Getting Started" />
                    </div>

                    {/* Step 2: Hosting Meetings */}
                    <div className="flex flex-col items-center gap-[3rem] lg:flex-row-reverse">
                        <div className="w-full lg:w-1/2">
                            <div className="flex items-center gap-[1rem]">
                                <StepBadge n={2} />
                                <h2 className="m-0 text-3xl font-bold leading-tight text-[#0B1C47] md:text-[44px]">Hosting Your <Gold>First Room</Gold></h2>
                            </div>
                            <p className="m-0 mt-[1.25rem] text-base leading-relaxed text-[#2B3A55] md:text-lg">
                                Take control of your stage. Whether you&apos;re on the web or our mobile app, starting a meeting is just a click away.
                            </p>
                            <div className="mt-[1.5rem] grid grid-cols-1 gap-[1rem] sm:grid-cols-2">
                                {[
                                    { icon: Globe, title: 'On Website', desc: "Use 'Quick Start' on your dashboard or schedule a future session from the meetings tab." },
                                    { icon: Smartphone, title: 'On Mobile App', desc: "Tap 'Start Meeting' and enter a title to immediately ignite your session." },
                                ].map(({ icon: Icon, title, desc }) => (
                                    <div key={title} className={`${cardCls} !rounded-2xl p-[1.25rem] transition hover:-translate-y-1`}>
                                        <div className="flex items-center gap-[0.75rem]">
                                            <IconTile size="sm"><Icon size={20} /></IconTile>
                                            <h4 className="m-0 text-lg font-bold text-[#0B1C47]">{title}</h4>
                                        </div>
                                        <p className="m-0 mt-[0.75rem] text-sm leading-relaxed text-[#5B6880]">{desc}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                        <StepImage src="/images/home/step-2.webp" alt="Hosting" />
                    </div>

                    {/* Step 3: Audience & Quality */}
                    <div className="flex flex-col items-center gap-[3rem] lg:flex-row">
                        <div className="w-full lg:w-1/2">
                            <div className="flex items-center gap-[1rem]">
                                <StepBadge n={3} />
                                <h2 className="m-0 text-3xl font-bold leading-tight text-[#0B1C47] md:text-[44px]">Interaction <Gold>& Security</Gold></h2>
                            </div>
                            <p className="m-0 mt-[1.25rem] text-base leading-relaxed text-[#2B3A55] md:text-lg">
                                Connect with your audience while maintaining complete privacy. SingAlong Connect gives you tools to manage who joins and how they interact.
                            </p>
                            <div className="mt-[1.5rem] space-y-5">
                                {[
                                    { icon: Users, title: 'Easy Sharing', desc: 'Instantly generate and share secure links to invite your audience.' },
                                    { icon: Lock, title: 'Total Control', desc: 'Lock your room to prevent unauthorized access from external users.' },
                                ].map(({ icon: Icon, title, desc }) => (
                                    <div key={title} className="flex gap-[1rem]">
                                        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-[3px] border-[#F3C255] bg-[#0B1C47] text-white">
                                            <Icon size={22} />
                                        </span>
                                        <div>
                                            <h4 className="m-0 text-lg font-bold text-[#0B1C47]">{title}</h4>
                                            <p className="m-0 mt-[0.25rem] text-base text-[#2B3A55]">{desc}</p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                        <StepImage src="/images/home/step-3.webp" alt="Audience" />
                    </div>
                </div>
            </section>

            <CtaBand
                title={<>Still have <span className="text-[#F5B82E]">questions?</span></>}
                sub="Our support team is available 24/7 to help you refine your experience."
            >
                <GoldButton href="/contact-us">Contact Support</GoldButton>
            </CtaBand>
        </SitePage>
    )
}

export default HowToUsePage
