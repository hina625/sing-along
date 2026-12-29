import { Bitcoin, Disc3, EarthLock, Feather, SignalHigh, VideoIcon } from 'lucide-react'
import { Gold, IconTile, SectionTitle, Swoosh } from '@/components/home/HomeShared'
import { PageHero, SitePage, cardCls, containerCls, sectionCls } from '@/components/home/SitePage'

const features = [
    {
        title: 'High-Quality Video and Audio',
        description: 'Experience crystal-clear communication with ultra-low latency and smooth performance. Enjoy adaptive streaming that ensures uninterrupted video quality, HD audio and video for immersive calls, and noise suppression to eliminate distractions for seamless conversations.',
        icon: VideoIcon,
    },
    {
        title: 'End-to-End Encryption',
        description: 'Your meetings are always private and fully secure with advanced encryption protocols. Protect sensitive discussions with secure connections, maintain confidentiality, and manage access with role-based controls for every participant.',
        icon: EarthLock,
    },
    {
        title: 'Custom Branding',
        description: 'Showcase your brand with personalized meeting interfaces and features. Add your logo, customize colors, and create branded URLs, ensuring your platform aligns perfectly with your organization’s identity.',
        icon: Bitcoin,
    },
    {
        title: 'Interactive Features',
        description: 'Enhance collaboration with intuitive tools designed for engagement. Share your screen, conduct live polls, manage Q&A sessions, or create breakout rooms for focused discussions, all within an easy-to-use interface.',
        icon: Feather,
    },
    {
        title: 'Global Reach with Low Latency',
        description: 'Effortlessly connect with participants worldwide through optimized servers. Enjoy low-latency performance for smooth communication, 24/7 service reliability, and an uninterrupted meeting experience, no matter the location.',
        icon: SignalHigh,
    },
    {
        title: 'Meeting Recording and Playback',
        description: 'Never miss a moment with built-in recording. Record meetings in the cloud or locally, and play back sessions anytime for review and reference.',
        icon: Disc3,
    },
]

export default function FeaturesPage() {
    return (
        <SitePage ads>
            <PageHero
                eyebrow="Features"
                title={<>Our <Gold>Features</Gold></>}
                sub="Our platform provides cutting-edge online meeting solutions for businesses of all sizes."
            />

            <section className={`${sectionCls} !pt-[1.5rem]`}>
                <Swoosh corner="br" />
                <div className={containerCls}>
                    <SectionTitle sub="Empower your business with a robust meeting platform designed for seamless collaboration, high performance, and enhanced security.">
                        Reliable and Scalable <Gold>Meeting Server Solutions</Gold>
                    </SectionTitle>
                    <div className="mt-[2.5rem] grid grid-cols-1 gap-[1.5rem] md:grid-cols-2 lg:grid-cols-3">
                        {features.map(({ title, description, icon: Icon }) => (
                            <div key={title} className={`${cardCls} flex flex-col items-center p-[1.75rem] text-center transition hover:-translate-y-1`}>
                                <IconTile><Icon size={28} /></IconTile>
                                <h3 className="m-0 mt-[1.25rem] text-xl font-bold text-[#0B1C47]">{title}</h3>
                                <p className="m-0 mt-[0.5rem] text-base leading-relaxed text-[#2B3A55]">{description}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </section>
        </SitePage>
    )
}
