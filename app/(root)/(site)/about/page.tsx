"use client"
import React from 'react'
import { Heart, Music, ShieldCheck, Star, Users } from 'lucide-react'
import { Gold, IconTile, SectionTitle, Swoosh } from '@/components/home/HomeShared'
import { CtaBand, GoldButton, OutlineButton, PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'

const values = [
    { icon: Heart, title: 'Passion', desc: 'Every line of code is written with a passion for music and community engagement.' },
    { icon: Star, title: 'Quality', desc: 'We provide high-definition video and crystal-clear audio to ensure every note is heard.' },
    { icon: Users, title: 'Inclusivity', desc: 'Designed for everyone, regardless of technical skill, to join and sing along together.' },
]

const unique = [
    { icon: Star, title: 'Private Gospel Servers', desc: 'Unlike generic platforms, we offer dedicated servers optimized for musical frequencies and worship environments.' },
    { icon: Users, title: 'Built for Collaboration', desc: 'Share lyrics, chords, and music sheets in real-time during your sing-along sessions.' },
    { icon: Music, title: 'Crystal Clear Audio', desc: 'Advanced noise cancellation and high-fidelity audio streams ensure that every voice is heard in harmony.' },
]

const AboutPage = () => {
    return (
        <SitePage ads>
            <PageHero
                eyebrow="About us"
                title={<>About <Gold>Us</Gold></>}
                sub="Empowering communities to unite through the power of gospel music and seamless digital connection."
            />

            {/* Our Mission */}
            <section className={sectionCls}>
                <div className={containerCls}>
                    <div className="grid grid-cols-1 items-center gap-[3rem] lg:grid-cols-2">
                        <div>
                            <span className="text-sm font-bold uppercase tracking-[0.22em] text-[#E2900C]">01 / Our Mission</span>
                            <h2 className="m-0 mt-[0.75rem] text-3xl font-bold leading-tight text-[#0B1C47] md:text-5xl">
                                Spreading Joy <br /><Gold>Through Harmony</Gold>
                            </h2>
                            <p className="m-0 mt-[1.25rem] text-base leading-relaxed text-[#2B3A55] md:text-lg">
                                Hallelujah Gospel Sing-Along was founded with a simple yet profound vision: to bridge distances and bring people together through the transformative power of worship and song.
                            </p>
                            <div className="mt-[1.5rem] space-y-4">
                                {[
                                    { icon: Music, text: 'Professional Grade Audio for Pure Worship' },
                                    { icon: Users, text: 'Building Global Faith Communities' },
                                ].map(({ icon: Icon, text }) => (
                                    <div key={text} className={`${cardCls} flex items-center gap-[1rem] !rounded-2xl p-[1rem]`}>
                                        <IconTile size="sm"><Icon size={20} /></IconTile>
                                        <p className="m-0 text-base font-semibold text-[#0B1C47]">{text}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                        <div className={`${cardCls} p-[0.5rem]`}>
                            <img src="/images/home/hero-laptop.webp" alt="Community Singing" className="h-[280px] w-full rounded-[20px] object-cover md:h-[420px]" />
                        </div>
                    </div>
                </div>
            </section>

            {/* Core Values */}
            <section className={sectionCls}>
                <Swoosh corner="tl" />
                <div className={containerCls}>
                    <SectionTitle sub="The pillars that define our commitment to you and your community.">
                        Core <Gold>Values</Gold>
                    </SectionTitle>
                    <div className="mt-[2.5rem] grid grid-cols-1 gap-[1.5rem] md:grid-cols-3">
                        {values.map(({ icon: Icon, title, desc }) => (
                            <div key={title} className={`${cardCls} p-[1.75rem] transition hover:-translate-y-1`}>
                                <IconTile><Icon size={30} /></IconTile>
                                <h3 className="m-0 mt-[1.25rem] text-2xl font-bold text-[#0B1C47]">{title}</h3>
                                <p className="m-0 mt-[0.5rem] text-base leading-relaxed text-[#2B3A55]">{desc}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* What Makes Us Unique */}
            <section className={sectionCls}>
                <div className={containerCls}>
                    <div className="grid grid-cols-1 items-center gap-[3rem] lg:grid-cols-2">
                        <div>
                            <h2 className="m-0 text-3xl font-bold leading-tight text-[#0B1C47] md:text-5xl">
                                What Makes Us <Gold>Unique</Gold>
                            </h2>
                            <div className="mt-[2rem] space-y-6">
                                {unique.map(({ icon: Icon, title, desc }) => (
                                    <div key={title} className="flex gap-[1.25rem]">
                                        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-[3px] border-[#F3C255] bg-[#0B1C47] text-white">
                                            <Icon size={22} />
                                        </span>
                                        <div>
                                            <h4 className="m-0 text-xl font-bold text-[#0B1C47]">{title}</h4>
                                            <p className="m-0 mt-[0.375rem] text-base leading-relaxed text-[#2B3A55]">{desc}</p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                        <div className="relative">
                            <div className={`${cardCls} p-[0.5rem]`}>
                                <img src="/images/worship_hero.png" alt="Platform Highlights" className="w-full rounded-[20px] object-cover" />
                            </div>
                            <div className={`${cardCls} absolute -bottom-6 -left-6 hidden items-center gap-[1rem] !rounded-2xl px-[1.5rem] py-[1.25rem] md:flex`}>
                                <ShieldCheck size={36} className="text-[#E9A21B]" />
                                <div>
                                    <div className="text-3xl font-extrabold leading-none text-[#0B1C47]">100%</div>
                                    <div className="mt-[0.25rem] text-xs font-semibold uppercase tracking-[0.18em] text-[#5B6880]">Secured & Encrypted</div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            <CtaBand
                title={<>Ready to Join the <span className="text-[#F5B82E]">Harmony?</span></>}
                sub="Start your journey with Hallelujah Gospel Sing-Along today and experience worship like never before with our premium video conferencing suite."
            >
                <GoldButton href="/dashboard">Get Started Now</GoldButton>
                <OutlineButton href="/contact-us" onDark>Contact Us</OutlineButton>
            </CtaBand>
        </SitePage>
    )
}

export default AboutPage
