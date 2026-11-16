'use client'
import React from 'react'
import { BarChart3, Puzzle, Sparkles, Star, TrendingUp, Users, Video } from 'lucide-react'
import { Gold, IconTile, SectionTitle, Swoosh } from '@/components/home/HomeShared'
import { CtaBand, GoldButton, OutlineButton, PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'

const features = [
    {
        title: "AI Voice Enhancement",
        description: "Enhance communication clarity with advanced AI audio technology for meetings, presentations, interviews, customer support, podcasts, and live business events.",
        icon: BarChart3,
    },
    {
        title: "Professional Meeting Quality",
        description: "Experience crystal-clear audio and video designed to improve communication, team collaboration, and professional client interactions.",
        icon: Puzzle,
    },
    {
        title: "Business Networking Rooms",
        description: "Connect with entrepreneurs, companies, investors, ministries, professionals, and organizations worldwide through interactive networking rooms and live events.",
        icon: Users,
    },
    {
        title: "AI Business Recommendations",
        description: "Receive intelligent recommendations for potential business partnerships, services, collaborations, networking opportunities, and strategic connections.",
        icon: Star,
    },
    {
        title: "Sales & Marketing Growth Tools",
        description: "Promote products, services, events, and business opportunities while increasing visibility, customer engagement, and revenue potential.",
        icon: TrendingUp,
    },
    {
        title: "Enhanced Virtual Conferences",
        description: "Host secure conferences, training sessions, webinars, interviews, live streams, business presentations, and team meetings with ease.",
        icon: Video,
    },
    {
        title: "Much More",
        description: "Discover additional tools designed to support communication, automation, collaboration, scheduling, audience engagement, branding, and business growth.",
        icon: Sparkles,
    }
];

const steps = [
    { title: "Create Account", desc: "Register your account to access meetings, networking opportunities, virtual conferences, and collaboration tools instantly." },
    { title: "Set Up Your Meeting or Event", desc: "Create virtual rooms, customize your settings, schedule sessions, and invite clients, teams, partners, or audiences worldwide." },
    { title: "Go Live & Connect", desc: "Launch your meetings, webinars, interviews, networking sessions, and live events with high-quality audio and video communication." },
];

const FeaturesPage = () => {
    return (
        <SitePage>
            <PageHero
                eyebrow="Coming soon"
                title={<>Explore Our Exciting Upcoming <Gold>Business Features</Gold></>}
                sub="We are excited to introduce powerful new tools designed to help entrepreneurs, organizations, professionals, creators, and teams connect, collaborate, communicate, and grow their businesses more effectively. Experience the future of professional networking, virtual meetings, and AI-powered business solutions."
            />

            <section className={`${sectionCls} !pt-[1.5rem]`}>
                <div className={containerCls}>
                    <div className="grid grid-cols-1 gap-[1.5rem] md:grid-cols-2">
                        {features.map(({ title, description, icon: Icon }, i) => (
                            <div
                                key={title}
                                className={`${cardCls} flex flex-col items-center gap-[1.25rem] p-[1.5rem] text-center transition hover:-translate-y-1 md:flex-row md:items-start md:p-[1.75rem] md:text-left ${i === features.length - 1 ? 'md:col-span-2' : ''}`}
                            >
                                <IconTile><Icon size={28} /></IconTile>
                                <div>
                                    <h3 className="m-0 text-xl font-bold text-[#0B1C47] md:text-2xl">{title}</h3>
                                    <p className="m-0 mt-[0.5rem] text-base leading-relaxed text-[#2B3A55]">{description}</p>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* How it Works */}
            <section className={sectionCls}>
                <Swoosh corner="tl" />
                <div className={containerCls}>
                    <SectionTitle sub="Experience professional communication and business networking tools that are simple, secure, and easy to use.">
                        How It <Gold>Works</Gold>
                    </SectionTitle>
                    <div className="mt-[2.5rem] grid grid-cols-1 gap-[1.5rem] md:grid-cols-3">
                        {steps.map((item, i) => (
                            <div key={item.title} className="rounded-[26px] border-2 border-[#F4D08A] bg-white p-[1.75rem] shadow-[0_20px_45px_-28px_rgba(11,28,71,0.4)] transition hover:-translate-y-1">
                                <span className="home-gold-btn flex h-12 w-12 items-center justify-center rounded-full text-xl font-bold">
                                    {String(i + 1).padStart(2, '0')}
                                </span>
                                <h3 className="m-0 mt-[1.25rem] text-xl font-bold text-[#0B1C47] md:text-2xl">{item.title}</h3>
                                <p className="m-0 mt-[0.5rem] text-base leading-relaxed text-[#2B3A55]">{item.desc}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            <CtaBand
                title={<>Ready to experience the <br className="hidden md:block" /><span className="text-[#F5B82E]">Future of Business Networking?</span></>}
                sub="Join entrepreneurs, organizations, ministries, professionals, creators, and companies already using our advanced AI-powered communication platform to build meaningful connections and expand business opportunities globally."
            >
                <GoldButton href="/plans">Get Started Now</GoldButton>
                <OutlineButton href="/contact-us" onDark>Contact Sales</OutlineButton>
            </CtaBand>
        </SitePage>
    )
}

export default FeaturesPage
