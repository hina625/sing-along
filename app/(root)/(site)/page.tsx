"use client"
import React, { useContext, useEffect, useState } from 'react'
import {
  ArrowRight,
  Briefcase,
  Building2,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronRight,
  ClipboardList,
  Cloud,
  FileText,
  Folder,
  Gem,
  Globe,
  Headphones,
  Heart,
  Infinity as InfinityIcon,
  Layers,
  Library,
  Lock,
  MessageSquare,
  Megaphone,
  Monitor,
  MonitorSmartphone,
  Play,
  Plus,
  Pointer,
  Radio,
  Repeat,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  User,
  UserCheck,
  UserPlus,
  Users,
  Video,
  Volume2,
} from 'lucide-react'
import MeetingModal from '@/components/MeetingModal';
import { Textarea } from '@/components/ui/textarea';
import { Rating } from 'react-simple-star-rating'
import { useRouter } from 'next/navigation';
import { MdOutlineContentCopy } from "react-icons/md";
import {
  EmailShareButton,
  EmailIcon,
  FacebookShareButton,
  WhatsappShareButton,
  WhatsappIcon,
  FacebookIcon,
  InstapaperShareButton,
  InstapaperIcon,
  TwitterShareButton,
  TwitterIcon,
  TelegramShareButton,
  TelegramIcon,
  LinkedinShareButton,
  LinkedinIcon
} from 'react-share';
import { useToast } from '@/components/ui/use-toast';
import { planslist } from '@/constants';
import { subscriptionContext } from '@/providers/SubscriptionProvider';
import { useUser } from '@clerk/nextjs';
import Link from 'next/link';
import TwoButtonModel from '@/components/TwoButtonModel';
import HomeNavbar from '@/components/home/HomeNavbar';
import HomeFooter from '@/components/home/HomeFooter';
import PlanCard, { PlanButton } from '@/components/home/PlanCard';
import { Eyebrow, Gold, GoldDefs, IconTile, SectionTitle, Swoosh, homeFont } from '@/components/home/HomeShared';

const sectionBg = 'relative overflow-hidden bg-[#F5F8FD]'

const valueCards = [
  {
    image: '/images/home/why-card-1.webp',
    icon: Monitor,
    title: 'Easy to Set Up & Use',
    body: <>No need to download or install any software. Just start a meeting and share the link with your guests or participants to join using any web browser, or our easy-to-use app.</>,
  },
  {
    image: '/images/home/why-card-2.webp',
    icon: ShieldCheck,
    title: 'Fully Controlled by You',
    body: (
      <>
        We have completely managed servers so you have full control of your own meetings. You can set up{' '}
        <b className="text-[#E2900C]" title="A system of communication where the only people who can read the messages sent back and forth are the people in the conversation">peer-to-peer encryption</b>, too.
      </>
    ),
  },
  {
    image: '/images/home/why-card-3.webp',
    icon: Video,
    title: 'Unlimited Meetings & Recordings',
    body: (
      <>
        Go with unlimited meetings and recordings as per your activated plan with no hidden charges. We offer{' '}
        <b className="text-[#E2900C]" title="You will have your own (personal) meeting platform with your branding, that you will control.">private servers</b> as well.
      </>
    ),
  },
]

// dx/dy: offset of the icon from the ring centre, in px (ring radius 250).
const whyItems = [
  { label: 'Crystal Clear Audio', icon: Volume2, side: 'left', dx: -167, dy: -186, info: 'Professional-grade audio clarity that captures every word with precision.' },
  { label: 'Secure', icon: Lock, side: 'left', dx: -250, dy: 0, info: 'Your data and privacy are our top priorities.' },
  { label: 'Extendable', icon: Plus, side: 'left', dx: -167, dy: 186, info: 'Build and scale with ease as your requirements evolve.' },
  { label: 'Easy To Use', icon: Pointer, side: 'right', dx: 167, dy: -186, info: 'An intuitive interface — no technical know-how needed.' },
  { label: 'Collaborative', icon: Users, side: 'right', dx: 250, dy: 0, info: 'Work with others effortlessly and in real time.' },
  { label: 'Rich Features', icon: Gem, side: 'right', dx: 167, dy: 186, info: 'All the tools you need to enhance your experience and productivity.' },
] as const

const featureGroups = [
  { title: 'Meetings & Events', image: '/images/home/feature-1.webp', icon: Video, features: ['HD Video Calls', 'Screen Sharing', 'Live Chat', 'Session Recording'] },
  { title: 'Collaboration Tools', image: '/images/home/feature-2.webp', icon: Users, features: ['Shared Notes', 'Task Management', 'Team Spaces', 'File Sharing'] },
  { title: 'Community Engagement', image: '/images/home/feature-3.webp', icon: Users, features: ['Member Access', 'Announcements', 'Event Scheduling', 'Discussions'] },
  { title: 'Content & Media', image: '/images/home/feature-4.webp', icon: Layers, features: ['Media Library', 'Live Broadcasts', 'Shared Resources', 'Content Management'] },
]

const categories = [
  {
    key: 'professional',
    title: 'Professional Workspace',
    icon: Briefcase,
    image: '/images/home/workspace.webp',
    description: 'Manage meetings, projects, clients, and team collaboration from a single workspace.',
    features: [
      { label: 'Team Meetings', icon: Users },
      { label: 'Client Sessions', icon: User },
      { label: 'Shared Notes', icon: FileText },
      { label: 'File Sharing', icon: Folder },
      { label: 'Task Tracking', icon: CheckSquare },
      { label: 'Calendar Sync', icon: CalendarDays },
    ],
  },
  {
    key: 'community',
    title: 'Community Hub',
    icon: Users,
    image: '/images/home/feature-3.webp',
    description: 'Bring people together through live events, discussions, announcements, and member spaces.',
    features: [
      { label: 'Live Events', icon: Video },
      { label: 'Group Spaces', icon: Users },
      { label: 'Member Access', icon: UserCheck },
      { label: 'Announcements', icon: Megaphone },
      { label: 'Discussions', icon: MessageSquare },
      { label: 'Event Scheduling', icon: CalendarDays },
    ],
  },
  {
    key: 'organization',
    title: 'Organization Suite',
    icon: Building2,
    image: '/images/home/feature-4.webp',
    description: 'Organize recurring sessions, member engagement, shared content, and audience management tools.',
    features: [
      { label: 'Recurring Sessions', icon: Repeat },
      { label: 'Media Library', icon: Library },
      { label: 'Member Contributions', icon: Heart },
      { label: 'Request Management', icon: ClipboardList },
      { label: 'Scheduled Broadcasts', icon: Radio },
      { label: 'Engagement Tools', icon: Sparkles },
    ],
  },
]


const pricingPerks = [
  { label: 'Secure & Encrypted', icon: ShieldCheck },
  { label: 'Unlimited Meetings', icon: InfinityIcon },
  { label: 'Cloud or Private Servers', icon: Cloud },
  { label: 'Priority Support', icon: Headphones },
  { label: 'Enterprise Ready', icon: Settings },
]

const steps = [
  {
    title: 'Create an Account',
    icon: UserPlus,
    image: '/images/home/step-1.webp',
    body: <>Sign up with your Name, Email Address, and Password. Verify your email and get full access to the SingAlong Connect <b className="text-[#0B1C47]">workspace</b>.</>,
  },
  {
    title: 'Set Up Your Meeting',
    icon: CalendarDays,
    image: '/images/home/step-2.webp',
    body: <>Schedule a meeting, click on <b className="text-[#0B1C47]">Host a Meeting</b>, and configure your session settings. Share the meeting link with your participants or add it to your calendar.</>,
  },
  {
    title: 'Enter Your Meeting',
    icon: Users,
    image: '/images/home/step-3.webp',
    body: <>Join the meeting using the <b className="text-[#0B1C47]">meeting</b> link or ID. Set up your microphone and video, and you&apos;re good to go!</>,
  },
]

// `offline: true` hides a card without deleting its content. hgpipeline.com
// (HTTPS timeout) and hgvibelive.org (DNS fails) were unreachable on
// 2026-11-23 — flip the flag back once those sites are live again.
const products: Array<{
  brandName: string; brandTag: string; heading1: string; heading2: string;
  description: string; points: string[]; buttonText: string; image: string;
  bg: string; link: string; offline?: boolean
}> = [
  {
    brandName: 'singalong',
    brandTag: 'Meetings',
    heading1: 'MEET. CONNECT.',
    heading2: 'COLLABORATE.',
    description: 'A professional video meeting platform for conferences, webinars, and business collaboration.',
    points: ['HD Video Meetings', 'Screen Sharing', 'Webinars', 'Secure Rooms'],
    buttonText: 'Start a Meeting',
    image: '/images/home/product-1.webp',
    bg: 'linear-gradient(90deg, #0A2463 0%, #0C2C78 55%, #0A215A 100%)',
    link: 'https://hgsingalong.org/',
  },
  {
    brandName: 'pipeline',
    brandTag: 'Video Sharing',
    heading1: 'SHARE YOUR VIDEOS',
    heading2: 'WITH THE WORLD.',
    description: 'Upload, watch, and discover videos on our community video sharing platform — your stage, your audience.',
    points: ['Upload Videos', 'Subscribe & Like', 'Comment & Share', 'Grow Your Channel'],
    buttonText: 'Watch Now',
    image: '/images/home/product-2.webp',
    bg: 'linear-gradient(90deg, #2E1468 0%, #3A1C86 55%, #2A1060 100%)',
    link: 'https://hgpipeline.com/',
    offline: true,
  },
  {
    brandName: 'vibelive',
    brandTag: 'Live Streaming',
    heading1: 'STREAM LIVE.',
    heading2: 'REACH EVERYONE.',
    description: 'Broadcast in HD to a global audience. Engage viewers in real time with live chat and interactive streams.',
    points: ['HD Live Streaming', 'Real-Time Chat', 'Multi-Camera', 'Global Reach'],
    buttonText: 'Start Streaming',
    image: '/images/home/product-3.webp',
    bg: 'linear-gradient(90deg, #0B4A2B 0%, #0E5A33 55%, #0A3A22 100%)',
    link: 'https://hgvibelive.org/',
    offline: true,
  },
  {
    brandName: 'cradio',
    brandTag: 'Audio Streaming',
    heading1: 'TUNE IN. LISTEN LIVE.',
    heading2: 'ANYWHERE.',
    description: '24/7 audio streaming platform — live radio, music, podcasts, and talk shows in crystal-clear sound.',
    points: ['Live Radio', 'Music Library', 'Podcasts', 'Talk Shows'],
    buttonText: 'Listen Now',
    image: '/images/home/product-4.webp',
    bg: 'linear-gradient(90deg, #5A2A06 0%, #6B3308 55%, #46200A 100%)',
    link: 'https://hgcradio.com/',
  },
]

const trialPerks = [
  { label: 'Secure & Encrypted', sub: 'Your privacy matters.', icon: ShieldCheck },
  { label: 'Global Access', sub: 'Join from anywhere.', icon: Globe },
  { label: 'Any Device', sub: 'Desktop, tablet or mobile.', icon: MonitorSmartphone },
  { label: 'Easy Collaboration', sub: 'Share, discuss, get results.', icon: Users },
  { label: 'Reliable & Scalable', sub: 'For individuals and organizations.', icon: UploadCloud },
]

const PlayBadge = () => (
  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0B2A6B] md:h-10 md:w-10">
    <Play size={16} className="ml-0.5 text-white" fill="currentColor" />
  </span>
)

const HomePage = () => {

  const [ratingValue, setRatingValue] = useState(0);
  const [open, setOpen] = useState(false)
  const [openshare, setOpenShare] = useState(false)
  const [freePlanModel, setFreePlanModel] = useState(false);
  const [activeCategory, setActiveCategory] = useState(categories[0].key);
  const [meetingQuery, setMeetingQuery] = useState('');
  const router = useRouter()
  const { toast } = useToast()
  const { subscription } = useContext(subscriptionContext)
  const { user } = useUser()

  const handleRating = (rate: number) => {
    setRatingValue(rate)
  }

  const handleCopy = async () => {
    try {

      await navigator.clipboard.writeText(`${process.env.NEXT_PUBLIC_BASE_URL}`);
      toast({
        title: "Copy Successfully"

      });
    } catch (err) {
      console.error('Failed to copy: ', err);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window?.location.search);
    const showFeedback = params.get('show_feedback');
    if (showFeedback) {
      setOpen(true);
    } else {
      setOpen(false)
    }
  }, [])


  const handlePurchanse = async (e: any, key: string) => {
    e.stopPropagation()
    if (user) {
      router.push(`/checkout?plan=${key}`)
    } else {
      toast({
        title: "Please Login First"
      })
      router.push('/sign-in')
    }
  }


  const handleShare = () => {
    setOpen(false);
    setOpenShare(true)
  }

  // "Share Now": native share sheet where available, otherwise copy the site
  // URL to the clipboard and confirm with a toast.
  const handleShareNow = async () => {
    const url = process.env.NEXT_PUBLIC_BASE_URL || (typeof window !== 'undefined' ? window.location.origin : '')
    const shareData = {
      title: 'SingAlong Connect',
      text: 'Meet, worship and collaborate together on SingAlong Connect.',
      url,
    }
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share(shareData)
        setOpenShare(false)
        return
      }
    } catch (err: any) {
      // User dismissed the share sheet — nothing to do.
      if (err?.name === 'AbortError') return
    }
    try {
      await navigator.clipboard.writeText(url)
      toast({ title: 'Link copied', description: 'Share it with your friends!' })
    } catch {
      toast({ title: 'Copy this link to share', description: url })
    }
  }

  const handleMeetingSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const q = meetingQuery.trim()
    router.push(q ? `/meetings?q=${encodeURIComponent(q)}` : '/meetings')
  }

  const category = categories.find((c) => c.key === activeCategory) ?? categories[0]

  return (
    <div className={`home-v2 ${homeFont.variable} w-full overflow-x-hidden bg-[#F4F8FD]`}>
      <GoldDefs />
      <HomeNavbar />

      {/* ---------------- Hero ---------------- */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#F7FAFE] via-[#EEF4FC] to-[#E3ECF8]">
        <img
          src="/images/home/hero-laptop.webp"
          alt="SingAlong Connect video meeting on a laptop"
          className="home-fade-left absolute right-0 top-0 hidden h-full w-[56%] object-cover object-left lg:block"
        />
        <div className="relative z-10 mx-auto max-w-[1440px] px-4 pb-32 pt-12 md:px-16 md:pb-48 md:pt-16">
          <div className="max-w-[640px]">
            <p className="m-0 text-xs font-bold uppercase tracking-[0.3em] text-[#0B1C47] md:text-base">
              Professional <span className="mx-2 md:mx-4">•</span> Secure <span className="mx-2 md:mx-4">•</span> Global
            </p>
            <h1 className="m-0 mt-5 text-[38px] font-bold leading-[1.08] tracking-tight text-[#0B1C47] md:text-[64px]">
              One Platform for Meetings, Communities &amp; <Gold>Collaboration</Gold>
            </h1>
            <p className="m-0 mt-5 max-w-[600px] text-base leading-relaxed text-[#1F2D4D] md:text-[21px]">
              Host live sessions, manage teams, engage members, and organize everything in one workspace.
            </p>
            <div className="mt-8 flex flex-wrap gap-4 md:gap-7">
              <a href="/sign-up" className="home-gold-btn inline-flex items-center gap-3 rounded-full px-7 py-3.5 text-lg font-semibold md:px-10 md:py-4 md:text-[22px]">
                <Video size={28} fill="currentColor" /> Start Free <ArrowRight size={22} />
              </a>
              <a href="/how-to-use" className="inline-flex items-center gap-3 rounded-full border-2 border-[#0B1C47] bg-white/70 px-7 py-3 text-lg font-semibold !text-[#0B2A6B] transition hover:bg-white md:px-10 md:py-3.5 md:text-[22px]">
                <PlayBadge /> Watch Demo
              </a>
            </div>
          </div>
          <img src="/images/home/hero-laptop.webp" alt="" className="mt-10 w-full rounded-2xl lg:hidden" />
        </div>
        <svg viewBox="0 0 1440 170" preserveAspectRatio="none" className="absolute bottom-0 left-0 z-10 h-[90px] w-full md:h-[170px]" aria-hidden>
          <path d="M0 170 L0 40 C 240 120, 620 150, 960 120 C 1180 100, 1340 60, 1440 20 L1440 170 Z" fill="#F5F8FD" />
          <path d="M520 142 C 700 146, 860 135, 960 120 C 1180 100, 1340 60, 1440 20" fill="none" stroke="url(#home-gold-line)" strokeWidth="4" />
        </svg>
      </section>

      {/* ---------------- Value cards ---------------- */}
      <section className={`${sectionBg} py-16 md:py-20`}>
        <Swoosh corner="tl" />
        <Swoosh corner="br" />
        <div className="relative z-10 mx-auto max-w-[1440px] px-4 md:px-14">
          <SectionTitle sub="We offer competitive pricing, great features, and better value. See our difference!">
            Ready to use + carefully crafted performance for <Gold>quality meetings</Gold>
          </SectionTitle>
          <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3 md:gap-8">
            {valueCards.map(({ image, icon: Icon, title, body }) => (
              <div key={title} className="rounded-[28px] border border-[#E2EAF6] bg-white p-2 shadow-[0_20px_45px_-25px_rgba(11,28,71,0.35)]">
                <img src={image} alt={title} className="h-[220px] w-full rounded-[22px] object-cover md:h-[260px]" />
                <div className="px-4 pb-6 pt-5 md:px-6">
                  <div className="flex items-center gap-4 md:gap-6">
                    <IconTile><Icon size={30} /></IconTile>
                    <h3 className="m-0 text-2xl font-bold leading-tight text-[#0B1C47] md:text-[30px]">{title}</h3>
                  </div>
                  <p className="m-0 mt-5 text-base leading-relaxed text-[#2B3A55] md:text-lg">{body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Why SingAlong ---------------- */}
      <section className={`${sectionBg} py-16 md:py-20`}>
        <Swoosh corner="tl" />
        <Swoosh corner="br" />
        <div className="relative z-10 mx-auto max-w-[1440px] px-4 md:px-14">
          <div className="flex items-center justify-center gap-5">
            <span className="hidden h-[2px] w-24 bg-gradient-to-r from-transparent to-[#E9A21B] sm:block" />
            <h2 className="m-0 text-3xl font-bold tracking-tight text-[#0B1C47] md:text-5xl">
              Why SingAlong <Gold>Connect</Gold>
            </h2>
            <span className="hidden h-[2px] w-24 bg-gradient-to-l from-transparent to-[#E9A21B] sm:block" />
          </div>
          <p className="mx-auto mb-0 mt-4 max-w-3xl text-center text-base leading-relaxed text-[#2B3A55] md:text-lg">
            Discover the difference with our professional communication tools, collaboration features, and AI-powered platform built to help any organization grow.
          </p>

          {/* Desktop: icons on a ring around the logo */}
          <div className="relative mx-auto mt-10 hidden h-[580px] w-[920px] xl:block">
            <div className="absolute left-1/2 top-1/2 h-[500px] w-[500px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[4px] border-[#F0B53A] shadow-[0_0_40px_rgba(240,181,58,0.25)]" />
            <CenterLogo className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" />
            {whyItems.map(({ label, icon: Icon, side, dx, dy, info }) => (
              <div
                key={label}
                title={info}
                className="absolute"
                style={{ left: `calc(50% + ${dx}px)`, top: `calc(50% + ${dy}px)` }}
              >
                <div
                  className={`absolute top-1/2 flex h-[80px] w-[290px] -translate-y-1/2 items-center rounded-full border-2 border-[#F3C766] bg-white text-[26px] font-bold leading-tight text-[#0B1C47] shadow-[0_14px_30px_-18px_rgba(11,28,71,0.45)] ${side === 'left' ? 'right-[-8px] justify-center pr-[64px] pl-6 text-center' : 'left-[-8px] justify-center pl-[64px] pr-6 text-center'}`}
                >
                  {label}
                </div>
                <span className="absolute left-0 top-0 z-10 flex h-[96px] w-[96px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-[5px] border-[#F3C255] bg-gradient-to-b from-[#16346F] to-[#0B1C47] text-white shadow-[0_10px_24px_-8px_rgba(11,28,71,0.6)]">
                  <Icon size={40} fill={label === 'Crystal Clear Audio' || label === 'Secure' || label === 'Collaborative' ? 'currentColor' : 'none'} />
                </span>
              </div>
            ))}
          </div>

          {/* Mobile / tablet: logo then a grid of pills */}
          <div className="mt-10 xl:hidden">
            <CenterLogo className="mx-auto" />
            <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {whyItems.map(({ label, icon: Icon, info }) => (
                <div key={label} className="flex items-center gap-4 rounded-full border-2 border-[#F3C766] bg-white p-2 pr-6 shadow-sm" title={info}>
                  <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-[3px] border-[#F3C255] bg-[#0B1C47] text-white">
                    <Icon size={24} />
                  </span>
                  <span className="text-lg font-bold text-[#0B1C47]">{label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ---------------- Features ---------------- */}
      <section className={`${sectionBg} py-16 md:py-20`}>
        <Swoosh corner="tl" />
        <Swoosh corner="br" />
        <div className="relative z-10 mx-auto max-w-[1440px] px-4 md:px-14">
          <Eyebrow>Everything you need</Eyebrow>
          <SectionTitle sub="From hosting live sessions to managing communities — SingAlong Connect brings it all together.">
            Features Built for <Gold>Every Workspace</Gold>
          </SectionTitle>
          <div className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {featureGroups.map(({ title, image, icon: Icon, features }) => (
              <div key={title} className="overflow-hidden rounded-[26px] border border-[#E2EAF6] bg-white shadow-[0_20px_45px_-25px_rgba(11,28,71,0.35)] transition hover:-translate-y-1">
                <img src={image} alt={title} className="h-[200px] w-full object-cover" />
                <div className="px-6 pb-7">
                  <div className="-mt-8 flex items-center gap-4">
                    <span className="rounded-2xl bg-white p-1"><IconTile><Icon size={32} fill={Icon === Users ? 'currentColor' : 'none'} /></IconTile></span>
                    <h3 className="m-0 mt-8 text-2xl font-bold leading-tight text-[#0B1C47]">{title}</h3>
                  </div>
                  <div className="my-5 h-[2px] bg-gradient-to-r from-[#F2B035] to-[#F2B035]/20" />
                  <ul className="m-0 list-none space-y-3 p-0">
                    {features.map((f) => (
                      <li key={f} className="flex items-center gap-4 text-lg text-[#1F2D4D]">
                        <Check size={22} strokeWidth={3} className="shrink-0 text-[#E9A21B]" />
                        {f}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Choose how ---------------- */}
      <section className={`${sectionBg} py-16 md:py-20`}>
        <Swoosh corner="tl" />
        <Swoosh corner="br" />
        <div className="relative z-10 mx-auto max-w-[1440px] px-4 md:px-14">
          <Eyebrow variant="plain">One workspace, every use case</Eyebrow>
          <SectionTitle>
            Choose how you&apos;ll use <Gold>SingAlong Connect</Gold>
          </SectionTitle>

          <div className="mt-10 flex flex-wrap justify-center gap-4 md:gap-8">
            {categories.map(({ key, title, icon: Icon }) => {
              const isActive = activeCategory === key
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveCategory(key)}
                  className={`flex min-w-[260px] items-center justify-center gap-4 rounded-2xl px-8 py-4 text-lg font-semibold transition md:min-w-[340px] md:text-xl ${isActive
                    ? 'border-2 border-[#F2B035] bg-gradient-to-b from-[#173A85] to-[#0B2563] text-white shadow-[0_10px_24px_-6px_rgba(242,176,53,0.6)]'
                    : 'border-2 border-[#D5E1F2] bg-white text-[#0B1C47] shadow-[0_8px_20px_-14px_rgba(11,28,71,0.4)] hover:border-[#F2B035]'
                    }`}
                >
                  <Icon size={28} className={isActive ? 'text-white' : 'text-[#0B2A6B]'} fill={Icon === Users ? 'currentColor' : 'none'} />
                  {title}
                </button>
              )
            })}
          </div>

          <div className="mt-10 grid grid-cols-1 items-center gap-8 overflow-hidden rounded-[32px] border border-[#DCE6F4] bg-gradient-to-br from-white to-[#F1F6FD] shadow-[0_24px_50px_-30px_rgba(11,28,71,0.45)] lg:grid-cols-[1fr_1.3fr]">
            <img src={category.image} alt={category.title} className="h-[260px] w-full object-cover md:h-[420px]" />
            <div className="px-6 pb-8 lg:py-10 lg:pr-12">
              <div className="flex items-start gap-6">
                <IconTile><category.icon size={34} /></IconTile>
                <div>
                  <h3 className="m-0 text-3xl font-bold text-[#0B1C47] md:text-[44px]">{category.title}</h3>
                  <p className="m-0 mt-3 text-base leading-relaxed text-[#5B6880] md:text-xl">{category.description}</p>
                </div>
              </div>
              <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {category.features.map(({ label, icon: Icon }) => (
                  <span key={label} className="flex items-center gap-3 rounded-full border-2 border-[#F4CF7C] bg-gradient-to-b from-[#FFFBF1] to-[#FDEFCF] whitespace-nowrap px-4 py-3.5 text-[15px] font-semibold text-[#0B1C47] shadow-[0_8px_18px_-12px_rgba(224,139,11,0.7)] md:text-base">
                    <Icon size={24} className="shrink-0 text-[#E9A21B]" fill={Icon === Users || Icon === User ? 'currentColor' : 'none'} />
                    {label}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ---------------- Pricing ---------------- */}
      <section className={`${sectionBg} py-16 md:py-20`}>
        <Swoosh corner="tl" />
        <Swoosh corner="br" />
        <div className="relative z-10 mx-auto max-w-[1440px] px-4 md:px-14">
          <div className="flex items-center justify-center gap-5">
            <span className="hidden h-[2px] w-20 bg-[#E9A21B] sm:block" />
            <h2 className="m-0 text-3xl font-bold tracking-tight text-[#0B1C47] md:text-[56px]">
              Pricing for <Gold>Every Team</Gold>
            </h2>
            <span className="hidden h-[2px] w-20 bg-[#E9A21B] sm:block" />
          </div>
          <p className="mx-auto mb-0 mt-4 max-w-3xl text-center text-base leading-relaxed text-[#2B3A55] md:text-lg">
            Start free. Upgrade as your audience grows. All plans include live meetings and real-time collaboration; recording comes with paid plans.
          </p>

          <div className="mt-12 grid grid-cols-1 items-stretch gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {Object.keys(planslist)
              .filter((key) => !planslist[key].hidden)
              .map((key) => {
                const plan = planslist[key];
                const isCurrent = subscription === key;
                const isFreePlan = key === 'free';
                const isEnterprise = key === 'enterprise';
                const showFreePlanBadge = isFreePlan && subscription !== 'free';

                const action = showFreePlanBadge ? (
                  <PlanButton plan={plan} disabled>Free Plan</PlanButton>
                ) : isCurrent ? (
                  isFreePlan
                    ? <PlanButton plan={plan} onClick={() => setFreePlanModel(true)}>Continue With Free</PlanButton>
                    : <PlanButton plan={plan} disabled>Current Plan</PlanButton>
                ) : (
                  <PlanButton plan={plan} onClick={(e) => isEnterprise ? router.push('/contact-us?subject=enterprise') : handlePurchanse(e, key)}>
                    {isFreePlan ? 'Continue With Free' : (plan.ctaText || 'Get Started')}
                  </PlanButton>
                );

                return <PlanCard key={key} planKey={key} plan={plan} action={action} />;
              })}
          </div>

          <div className="mt-12 grid grid-cols-2 gap-y-8 md:grid-cols-5">
            {pricingPerks.map(({ label, icon: Icon }, i) => (
              <div key={label} className={`flex flex-col items-center gap-3 text-center ${i > 0 ? 'md:border-l md:border-[#D5E1F2]' : ''}`}>
                <Icon size={40} strokeWidth={1.6} className="text-[#0B2A6B]" />
                <span className="text-lg font-semibold text-[#0B1C47]">{label}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- How it works ---------------- */}
      <section className={`${sectionBg} py-16 md:py-20`}>
        <Swoosh corner="tl" />
        <Swoosh corner="br" />
        <div className="relative z-10 mx-auto max-w-[1440px] px-4 md:px-14">
          <Eyebrow>How it works</Eyebrow>
          <SectionTitle sub="Experience engaging video and audio communication tools that are easy to use and navigate. There's never a dull moment!">
            Get Started in <Gold>3 Simple Steps</Gold>
          </SectionTitle>

          <div className="mt-12 flex flex-col items-stretch gap-6 lg:flex-row lg:items-center lg:gap-4">
            {steps.map(({ title, icon: Icon, image, body }, i) => (
              <React.Fragment key={title}>
                <div className="flex flex-1 flex-col rounded-[28px] border-2 border-[#F4D08A] bg-white p-6 shadow-[0_20px_45px_-28px_rgba(11,28,71,0.4)] md:p-7">
                  <div className="flex items-center gap-4">
                    <span className="home-gold-btn flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-3xl font-bold">{i + 1}</span>
                    <h3 className="m-0 flex-1 text-2xl font-bold text-[#0B1C47] md:text-[28px]">{title}</h3>
                    <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#E2EAF6] bg-white text-[#0B2A6B] shadow-[0_8px_20px_-12px_rgba(11,28,71,0.5)]">
                      <Icon size={30} strokeWidth={1.7} />
                    </span>
                  </div>
                  <p className="m-0 mt-5 text-base leading-relaxed text-[#1F2D4D] md:text-lg">{body}</p>
                  <img src={image} alt={title} className="mt-6 w-full rounded-2xl object-cover" />
                </div>
                {i < steps.length - 1 && (
                  <span className="home-gold-btn mx-auto hidden h-12 w-12 shrink-0 items-center justify-center rounded-full lg:flex">
                    <ArrowRight size={24} strokeWidth={3} />
                  </span>
                )}
              </React.Fragment>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Products ---------------- */}
      <section className={`${sectionBg} py-16 md:py-20`}>
        <Swoosh corner="tl" />
        <Swoosh corner="br" />
        <div className="relative z-10 mx-auto max-w-[1440px] px-4 md:px-14">
          <Eyebrow>Discover our products</Eyebrow>
          <SectionTitle sub="A complete set of communication tools for meetings, video sharing, live streaming, and audio broadcasting.">
            Explore the <Gold>SingAlong Connect</Gold> Suite
          </SectionTitle>

          <div className="mx-auto mt-10 flex max-w-[1380px] flex-col gap-5">
            {products.filter((item) => !item.offline).map((item) => (
              <a
                key={item.brandName}
                href={item.link}
                className="block overflow-hidden rounded-[24px] shadow-[0_20px_40px_-24px_rgba(11,28,71,0.6)] transition hover:scale-[1.005]"
                style={{ background: item.bg }}
              >
                <div className="flex flex-col items-stretch xl:h-[168px] xl:flex-row">
                  <div className="flex shrink-0 items-center justify-center gap-3 px-6 py-5 xl:w-[230px] xl:flex-col xl:gap-1 xl:border-r xl:border-white/20 xl:py-0">
                    <img src="/images/banners/img.png" alt="" className="h-14 w-14 object-contain xl:h-16 xl:w-16" />
                    <div className="flex flex-col items-center leading-none">
                      <span className="text-2xl font-semibold text-white xl:text-[28px]">HG{item.brandName}</span>
                      <span className="mt-1.5 text-xs font-bold uppercase tracking-[0.14em] text-[#F5B82E] xl:text-sm">{item.brandTag}</span>
                    </div>
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col justify-center gap-3 px-6 pb-4 xl:w-[380px] xl:flex-none xl:py-4">
                    <h3 className="m-0 text-2xl font-extrabold leading-tight !text-white xl:text-[24px]">
                      {item.heading1}
                      <br />
                      <span className="text-[#F5B82E]">{item.heading2}</span>
                    </h3>
                    <p className="m-0 max-w-md text-sm leading-snug text-white/90">{item.description}</p>
                  </div>

                  <img src={item.image} alt={item.heading1} className="h-[180px] w-full object-cover xl:h-full xl:w-[290px] xl:shrink-0" />

                  <div className="flex flex-col justify-between gap-6 px-6 py-5 sm:flex-row sm:items-center xl:flex-1 xl:py-0">
                    <ul className="m-0 list-none space-y-1.5 p-0">
                      {item.points.map((pt) => (
                        <li key={pt} className="flex items-center gap-3 whitespace-nowrap text-[15px] font-medium text-white">
                          <Check size={18} strokeWidth={3} className="shrink-0 text-[#F5B82E]" />
                          {pt}
                        </li>
                      ))}
                    </ul>
                    <span className="inline-flex items-center justify-center gap-2 self-start whitespace-nowrap rounded-full bg-gradient-to-b from-[#FFD24A] to-[#F2AE1C] px-6 py-3 text-base font-semibold text-[#0B1C47] shadow-lg sm:self-center">
                      {item.buttonText} <ArrowRight size={18} />
                    </span>
                  </div>
                </div>
              </a>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Free trial CTA ---------------- */}
      <section className={`${sectionBg} py-16 md:py-20`}>
        <Swoosh corner="tl" />
        <Swoosh corner="br" />
        <div className="relative z-10 mx-auto max-w-[1440px] px-4 md:px-16">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-[1.75fr_1fr]">
            <div>
              <div className="flex items-center gap-5">
                <span className="hidden h-[2px] w-24 bg-[#E9A21B] sm:block" />
                <span className="whitespace-nowrap text-xs font-semibold uppercase tracking-[0.25em] text-[#0B2A6B] md:text-lg">Are you ready to grow faster?</span>
                <span className="hidden h-[2px] w-36 bg-gradient-to-r from-[#E9A21B] to-transparent sm:block" />
              </div>
              <h2 className="m-0 mt-6 text-4xl font-bold leading-[1.08] tracking-tight text-[#0B1C47] md:text-[54px] xl:text-[64px]">
                Start Your Free Trial with <Gold>SingAlong Connect</Gold>
              </h2>
              <p className="m-0 mt-5 max-w-[620px] text-base leading-relaxed text-[#1F2D4D] md:text-[21px]">
                Activate any plan and get started today. Experience the power of meetings, collaboration, and more — all in one platform.
              </p>
              <div className="mt-8 flex flex-wrap gap-4 md:gap-7">
                <a href="/plans" className="home-gold-btn inline-flex items-center gap-3 rounded-full px-7 py-3.5 text-lg font-semibold md:px-10 md:py-4 md:text-[24px]">
                  <Video size={30} fill="currentColor" /> Start Free Trial <ArrowRight size={22} />
                </a>
                <a href="/how-to-use" className="inline-flex items-center gap-3 rounded-full border-2 border-[#0B1C47] bg-white px-7 py-3 text-lg font-semibold !text-[#0B1C47] transition hover:bg-[#F4F8FD] md:px-10 md:py-3.5 md:text-[22px]">
                  <PlayBadge /> Watch Demo
                </a>
              </div>
            </div>
            <img src="/images/home/award.webp" alt="The Commitment to Excellence Awards — SingAlong Connect, Virtual Meeting" className="home-radial-fade mx-auto w-full max-w-[460px]" />
          </div>

          <div className="mt-14 grid grid-cols-2 gap-y-8 md:grid-cols-5">
            {trialPerks.map(({ label, sub, icon: Icon }, i) => (
              <div key={label} className={`flex flex-col items-center gap-1 px-2 text-center ${i > 0 ? 'md:border-l md:border-[#C9D7EE]' : ''}`}>
                <Icon size={44} strokeWidth={1.6} className={i === 0 ? 'text-[#E9A21B]' : 'text-[#0B2A6B]'} fill={Icon === Users ? 'currentColor' : 'none'} />
                <span className="mt-2 text-lg font-bold text-[#0B1C47]">{label}</span>
                <span className="text-sm text-[#2B3A55] md:text-base">{sub}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Public meetings ---------------- */}
      <section className={`${sectionBg} pb-12 pt-16 md:pb-16 md:pt-20`}>
        <Swoosh corner="tl" />
        <div className="relative z-10 mx-auto max-w-[1440px] px-4 md:px-14">
          <Eyebrow>Latest public meetings</Eyebrow>
          <SectionTitle sub="We offer both Public and Private meetings. Only Public meetings (live and scheduled) will be shown here so everyone can join and be part of the conversation.">
            Join Upcoming <Gold>Public Meetings</Gold>
          </SectionTitle>

          <form onSubmit={handleMeetingSearch} className="mx-auto mt-8 flex max-w-[970px] items-center gap-3 rounded-2xl border border-[#DCE6F4] bg-white p-2 pl-5 shadow-[0_14px_30px_-20px_rgba(11,28,71,0.45)]">
            <Search size={26} className="shrink-0 text-[#5B6880]" />
            <input
              value={meetingQuery}
              onChange={(e) => setMeetingQuery(e.target.value)}
              placeholder="Search public meetings by topic, host, or keyword..."
              className="min-w-0 flex-1 border-none bg-transparent py-2 text-base text-[#0B1C47] outline-none placeholder:text-[#7A869B] md:text-lg"
            />
            <button type="submit" className="rounded-xl bg-[#0B1C40] px-6 py-3 text-base font-semibold text-white transition hover:bg-[#13306B] md:px-9 md:text-lg">
              Search
            </button>
          </form>

          <div className="mt-6 text-center">
            <a href="/meetings" className="inline-flex items-center gap-3 border-b-2 border-[#DCE6F4] pb-1 text-lg font-semibold !text-[#0B2A6B] hover:border-[#E9A21B]">
              View all meetings <ArrowRight size={22} className="text-[#E9A21B]" />
            </a>
          </div>
        </div>
      </section>

      <HomeFooter />



      <TwoButtonModel
        isOpen={freePlanModel}
        onClose={() => setFreePlanModel(false)}
        title="Partner with us"
        className="text-center"
        buttonText="Partner with us"
        handleClick={() => { router.push('/donate'); setOpen(false) }}
        handleSecondClick={() => { router.push('/dashboard'); setOpen(false) }}
      >
        <p className='text-center'>How with free plan and partner with us .</p>

      </TwoButtonModel>





      <MeetingModal
        isOpen={open}
        onClose={() => { router.push('/'); setOpen(false) }}
        title="Your opinion matters to us!"
        className="text-center"
        buttonText="Submit"
        handleClick={() => { router.push('/'); setOpen(false) }}
      >
        <p className='text-center'>How was quality of the meet?</p>
        <div className='flex items-center justify-center'>
          <Rating onClick={handleRating} initialValue={2} />
        </div>
        <div className="flex flex-col gap-2.5">

          <Textarea
            className="border-none bg-dark-3 focus-visible:ring-0 focus-visible:ring-offset-0"
            placeholder='Leave a message, if you want'
          />
        </div>
        <p className='text-center'>
          <span className='font-semibold'>Invite Your Friends and Family!</span>
          <br />
          Thank you for using our meeting platform. Share the ease of seamless connections with your friends and family. Invite them to join today!
        </p>

        <div className='flex flex-col items-center gap-2'>
          <button
            type='button'
            onClick={handleShare}
            className='text-foregroud-primary cursor-pointer underline underline-offset-4 hover:opacity-80'
          >
            Share with friends
          </button>
          <Link href={'/plans'} className='text-foregroud-primary underline underline-offset-4 hover:opacity-80'>
            See Our Plans
          </Link>
        </div>
      </MeetingModal>

      <MeetingModal
        isOpen={openshare}
        onClose={() => { setOpenShare(false); setOpen(true) }}
        title="Share Our Platform"
        className="text-center"
        buttonText="Share Now"
        handleClick={handleShareNow}
      >
        <div className='flex items-center gap-4 justify-center'>
          <EmailShareButton
            url={`${process.env.NEXT_PUBLIC_BASE_URL}`}

          >
            <EmailIcon size={40} round={true} />
          </EmailShareButton>
          <FacebookShareButton
            url={`${process.env.NEXT_PUBLIC_BASE_URL}`}

          >
            <FacebookIcon size={40} round={true} />
          </FacebookShareButton>

          <WhatsappShareButton
            url={`${process.env.NEXT_PUBLIC_BASE_URL}`}

          >
            <WhatsappIcon size={40} round={true} />
          </WhatsappShareButton>
          <InstapaperShareButton
            url={`${process.env.NEXT_PUBLIC_BASE_URL}`}

          >
            <InstapaperIcon size={40} round={true} />
          </InstapaperShareButton>
          <TwitterShareButton
            url={`${process.env.NEXT_PUBLIC_BASE_URL}`}

          >
            <TwitterIcon size={40} round={true} />
          </TwitterShareButton>
          <TelegramShareButton
            url={`${process.env.NEXT_PUBLIC_BASE_URL}`}

          >
            <TelegramIcon size={40} round={true} />
          </TelegramShareButton>
          <LinkedinShareButton
            url={`${process.env.NEXT_PUBLIC_BASE_URL}`}

          >
            <LinkedinIcon size={40} round={true} />
          </LinkedinShareButton>
        </div>
        <div className='py-4 px-2 w-full rounded-md border border-gray-100 flex items-center bg-gray-200' aria-readonly>
          <input value={`${process.env.NEXT_PUBLIC_BASE_URL}`} className='text-gray-500 outline-none border-none bg-transparent w-full' />
          <button className='text-gray-800 bg-none outline-none border-none' onClick={handleCopy}><MdOutlineContentCopy /></button>
        </div>
      </MeetingModal>

    </div>

  )
}

// Gold disc with the emblem and wordmark at the centre of the "Why" ring.
const CenterLogo = ({ className = '' }: { className?: string }) => (
  <div
    className={`flex h-[260px] w-[260px] flex-col items-center justify-center rounded-full border-[8px] border-white shadow-[0_20px_50px_-15px_rgba(224,139,11,0.55)] ${className}`}
    style={{ background: 'radial-gradient(circle at 45% 35%, #FFF7D1 0%, #FDDD72 40%, #F5BC3A 75%, #E9A21B 100%)' }}
  >
    <img src="/images/home/emblem.png" alt="" className="h-[130px] w-[130px] object-contain" />
    <span className="mt-1 bg-gradient-to-b from-[#FF5A14] to-[#C81E0E] bg-clip-text text-[30px] font-extrabold leading-none text-transparent">SING ALONG</span>
    <span className="mt-1 text-[24px] font-bold leading-none text-[#0B1C47]">CONNECT</span>
  </div>
)

export default HomePage
