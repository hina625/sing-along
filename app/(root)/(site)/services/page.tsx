"use client";
import React from 'react'
import { Activity, Check, Headphones, Lock, ShoppingCart, Video, Wrench } from 'lucide-react'
import { Gold, IconTile, SectionTitle, Swoosh } from '@/components/home/HomeShared'
import { PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'

const keyFeatures = [
    { title: "Unlimited Meetings", desc: "Based on active plans" },
    { title: "Unlimited Recordings", desc: "No hidden cloud charges" },
    { title: "P2P Encrypted", desc: "Secure peer connections" },
    { title: "Moderator Rights", desc: "Full room management" },
    { title: "Screen Sharing", desc: "Crystal clear presentations" },
    { title: "Zero Install", desc: "Runs in any browser" },
    { title: "Mobile Apps", desc: "Available for iOS & Android" },
    { title: "Custom UI", desc: "Tailored to your brand" },
    { title: "High Fidelity", desc: "Superior audio/video sync" }
];

const supportOptions = [
    { title: "Sales Inquiry", desc: "Have questions about bulk pricing or enterprise features? Talk to us.", icon: ShoppingCart, link: "/contact-us" },
    { title: "24/7 Support", desc: "Our live support is always active to assist you with any technical issues.", icon: Headphones, link: "/contact-us" },
    { title: "Custom Offers", desc: "Need a private server or custom development? We build for you.", icon: Wrench, link: "/contact-us" },
];

// Image + copy row; `reverse` puts the image on the left at desktop widths.
const Split = ({ image, alt, reverse = false, children }: { image: string; alt: string; reverse?: boolean; children: React.ReactNode }) => (
    <div className={`flex flex-col items-center gap-[3rem] lg:flex-row ${reverse ? 'lg:flex-row-reverse' : ''}`}>
        <div className="w-full lg:w-1/2">{children}</div>
        <div className={`${cardCls} w-full p-[0.5rem] lg:w-1/2`}>
            <img src={image} alt={alt} className="h-[260px] w-full rounded-[20px] object-cover md:h-[380px]" />
        </div>
    </div>
)

const ServicesPage = () => {
    return (
        <SitePage ads>
            <PageHero
                eyebrow="Our services"
                title={<>Global Services <br /><Gold>Without Limits</Gold></>}
                sub="Transform your virtual interactions with unparalleled performance, secure encryption, and a suite of professional tools designed for creators."
            />

            <section className={sectionCls}>
                <div className={`${containerCls} space-y-[5rem]`}>
                    <Split image="/images/home/why-card-1.webp" alt="Meeting Platform">
                        <h2 className="m-0 text-3xl font-bold leading-tight text-[#0B1C47] md:text-5xl">Easy to set up, <br /><Gold>Instant to Join</Gold></h2>
                        <p className="m-0 mt-[1.25rem] text-base leading-relaxed text-[#2B3A55] md:text-lg">
                            No complicated downloads or installation required. Start a meeting instantly from the web browser or our intuitive mobile application. Simply share your link and go live in seconds.
                        </p>
                        <blockquote className="m-0 mt-[1.5rem] rounded-2xl border-l-4 border-[#E9A21B] bg-white p-[1.25rem] text-base italic leading-relaxed text-[#5B6880] shadow-[0_14px_30px_-22px_rgba(11,28,71,0.45)]">
                            &ldquo;Sing Along has redefined how we host global gospel events. The zero-install feature is a game changer for our international audience.&rdquo;
                        </blockquote>
                    </Split>

                    <Split image="/images/home/why-card-2.webp" alt="Controls" reverse>
                        <h2 className="m-0 text-3xl font-bold leading-tight text-[#0B1C47] md:text-5xl">Total Privacy, <Gold>Full Control</Gold></h2>
                        <p className="m-0 mt-[1.25rem] text-base leading-relaxed text-[#2B3A55] md:text-lg">
                            Our platform is built on fully managed, high-performance servers giving you complete command over your data. Enable peer-to-peer encryption for the ultimate security in your conversations.
                        </p>
                        <div className="mt-[1.5rem] grid grid-cols-2 gap-[1rem]">
                            {[{ icon: Lock, label: 'P2P Encrypted' }, { icon: Activity, label: 'Pro Sync' }].map(({ icon: Icon, label }) => (
                                <div key={label} className={`${cardCls} flex items-center gap-[0.75rem] !rounded-2xl p-[1rem]`}>
                                    <IconTile size="sm"><Icon size={20} /></IconTile>
                                    <span className="text-base font-bold text-[#0B1C47]">{label}</span>
                                </div>
                            ))}
                        </div>
                    </Split>

                    <Split image="/images/home/why-card-3.webp" alt="Unlimited Events">
                        <h2 className="m-0 text-3xl font-bold leading-tight text-[#0B1C47] md:text-5xl">Unlimited Meetings <br /><Gold>& Recordings</Gold></h2>
                        <p className="m-0 mt-[1.25rem] text-base leading-relaxed text-[#2B3A55] md:text-lg">
                            Host as many meetings as you need and record them all without hidden cloud charges. Our platform scales with your global audience seamlessly.
                        </p>
                        <div className="mt-[1.5rem] inline-flex items-center gap-[0.75rem] rounded-full border-2 border-[#F4CF7C] bg-gradient-to-b from-[#FFFBF1] to-[#FDEFCF] px-[1.25rem] py-[0.75rem] font-bold text-[#0B1C47]">
                            <Video size={22} className="text-[#E9A21B]" /> Pro Unlimited Plan Included
                        </div>
                    </Split>
                </div>
            </section>

            {/* Key Features Matrix */}
            <section className={sectionCls}>
                <Swoosh corner="tl" />
                <Swoosh corner="br" />
                <div className={containerCls}>
                    <SectionTitle sub="Discover the professional tools included in our service ecosystem designed to simplify your workflow.">
                        Unified <Gold>Feature Suite</Gold>
                    </SectionTitle>
                    <div className="mt-[2.5rem] grid grid-cols-1 gap-[1.25rem] md:grid-cols-2 lg:grid-cols-3">
                        {keyFeatures.map((feature) => (
                            <div key={feature.title} className={`${cardCls} flex items-center gap-[1rem] !rounded-2xl p-[1.25rem] transition hover:-translate-y-1`}>
                                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FFF1D0] text-[#E9A21B]">
                                    <Check size={20} strokeWidth={3} />
                                </span>
                                <div>
                                    <h4 className="m-0 text-lg font-bold text-[#0B1C47]">{feature.title}</h4>
                                    <p className="m-0 text-sm text-[#5B6880]">{feature.desc}</p>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* Support Cards */}
            <section className={`${sectionCls} !pt-0`}>
                <div className={containerCls}>
                    <div className="grid grid-cols-1 gap-[1.5rem] md:grid-cols-3">
                        {supportOptions.map(({ title, desc, icon: Icon, link }) => (
                            <div key={title} className={`${cardCls} flex flex-col items-center p-[2rem] text-center transition hover:-translate-y-1`}>
                                <IconTile><Icon size={28} /></IconTile>
                                <h3 className="m-0 mt-[1.25rem] text-2xl font-bold text-[#0B1C47]">{title}</h3>
                                <p className="m-0 mt-[0.5rem] text-base leading-relaxed text-[#2B3A55]">{desc}</p>
                                <a href={link} className="mt-[1.5rem] inline-flex items-center justify-center rounded-full border-2 border-[#0B1C47] px-[1.5rem] py-[0.5rem] text-base font-semibold !text-[#0B1C47] transition hover:bg-[#0B1C47] hover:!text-white">
                                    Contact Now
                                </a>
                            </div>
                        ))}
                    </div>
                </div>
            </section>
        </SitePage>
    )
}

export default ServicesPage
