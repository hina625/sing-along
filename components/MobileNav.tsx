'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';


import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { sidebarLinks, isSidebarLinkVisible, sidebarLabelFor, getPlan } from '@/constants';
import { cn } from '@/lib/utils';
import { BsCalendar2Check } from "react-icons/bs";
import { MdOutlineDashboard, MdSettings } from "react-icons/md";
import { AiOutlineVideoCamera } from "react-icons/ai";
import { RiVideoChatLine } from "react-icons/ri";
import { FiUsers, FiMenu } from "react-icons/fi";
import { BiDonateHeart } from "react-icons/bi";
import { FaPrayingHands, FaMusic, FaBookOpen } from "react-icons/fa";
import { TbActivityHeartbeat } from "react-icons/tb";
import { Lock } from 'lucide-react';
import { useContext, useMemo } from 'react';
import { subscriptionContext } from '@/providers/SubscriptionProvider'
import { WorkspaceContext } from '@/providers/WorkspaceProvider';
import PartnerDialog from './PartnerDialog';
import ThemeToggle from './ThemeToggle';

interface IconMap {
  [key: string]: JSX.Element;
}



const MobileNav = () => {
  const pathname = usePathname();
  const { subscription } = useContext(subscriptionContext)
  const { activeWorkspace, can } = useContext(WorkspaceContext);
  const wsMode = activeWorkspace?.mode || 'worship';

  // Mirror Sidebar.tsx: workspace-scoped features gate against the workspace
  // OWNER's plan, falling back to the viewer's plan only when no workspace is
  // active. Without this, free viewers in a paid workspace would see entries
  // as locked even though the workspace already unlocks them.
  const viewerPlan = useMemo(() => getPlan(subscription), [subscription]);
  const plan = activeWorkspace?.ownerPlan ?? viewerPlan;

  const visibleLinks = useMemo(
    () =>
      sidebarLinks.filter((l) => {
        if (!isSidebarLinkVisible(l.audience, wsMode)) return false;
        if (!l.resource) return true;
        return can(l.resource, l.action || 'view');
      }),
    [wsMode, can]
  );

  const icons: IconMap = {
    '1': <AiOutlineVideoCamera size={24} />,
    '2': <RiVideoChatLine size={24} />,
    '3': <BsCalendar2Check size={24} />,
    '4': <MdOutlineDashboard size={24} />,
    '5': <FiUsers size={24} />,
    '6': <BiDonateHeart size={24} />,
    '7': <MdSettings size={24} />,
    '8': <FaPrayingHands size={22} />,
    '9': <TbActivityHeartbeat size={24} />,
    '10': <FaMusic size={20} />,
    '11': <FaBookOpen size={20} />,
  };

  return (
    <section className="sm:hidden">
      <Sheet>
        <SheetTrigger asChild>
          <button
            type="button"
            aria-label="Open menu"
            className="cursor-pointer text-white bg-white/[0.06] border border-white/10 rounded-lg p-2 hover:bg-white/[0.1] transition-colors"
          >
            <FiMenu size={20} />
          </button>
        </SheetTrigger>
        <SheetContent side="left" className="border-none bg-background-3 p-0">
          {/* Radix Dialog requires a title/description for screen readers. */}
          <SheetTitle className="sr-only">Navigation menu</SheetTitle>
          <SheetDescription className="sr-only">Dashboard sections and plan details</SheetDescription>
          <div className="flex h-full flex-col sidebar-glow no-scrollbar overflow-y-auto">
            <div className="p-6 pb-4 flex items-center justify-between">
              {/* Same emblem + wordmark as the desktop Sidebar. */}
              <SheetClose asChild>
                <Link href="/" className="flex flex-col items-center justify-center gap-1">
                  <Image
                    src="/images/home/emblem.png"
                    width={60}
                    height={56}
                    alt="SingAlong Connect logo"
                  />
                  <span className="m-0 text-base font-extrabold leading-none tracking-wide">
                    <span className="bg-gradient-to-b from-[#FF6A1A] to-[#D9280F] bg-clip-text text-transparent">SING ALONG</span>{' '}
                    <span className="bg-gradient-to-b from-[#F6B730] to-[#E2900C] bg-clip-text text-transparent">CONNECT</span>
                  </span>
                </Link>
              </SheetClose>
              <ThemeToggle />
            </div>

            <div className="flex flex-1 flex-col justify-between p-6 pt-0">
              <section className="flex h-full flex-col gap-6 text-white">
                {visibleLinks.map((item) => {
                  const isActive = pathname === item.route;
                  const ss: string = String(item.Icon);
                  const Icon = icons[ss];
                  const label = sidebarLabelFor(item, wsMode);
                  // Locked when the link declares a plan flag and the current plan
                  // doesn't include it. Clicking still navigates to /plans so the
                  // upgrade path is obvious.
                  const locked = !!(item.planFeature && !plan[item.planFeature]);
                  const href = locked ? '/plans' : item.route;
                  return (
                    <SheetClose asChild key={item.route}>
                      <Link
                        href={href}
                        key={item.label}
                        title={locked ? `Available on ${item.planFeature === 'analytics' ? 'Professional+' : 'paid plans'} — upgrade to unlock` : undefined}
                        className={cn(
                          'flex gap-4 items-center p-4 rounded-xl w-full max-w-60 transition-colors',
                          {
                            // Same treatment as the desktop Sidebar; text-[#fff] (not
                            // text-white) so the light theme's text-white flip can't
                            // turn the label navy on the gold gradient.
                            'sidebar-link-active bg-gradient-to-b from-[#F7B52F] to-[#E08B0B] text-[#fff] shadow-[0_10px_24px_-10px_rgba(224,139,11,0.7)]': isActive && !locked,
                            'hover:bg-[#E9A21B]/10': !isActive || locked,
                            'opacity-60': locked,
                          }
                        )}
                      >
                        <span className={isActive && !locked ? 'text-[#fff]' : 'text-white'}>
                          {Icon}
                        </span>
                        <p className={cn('m-0 font-semibold flex items-center gap-2', isActive && !locked ? 'text-[#fff]' : 'text-white')}>
                          {label}
                          {locked && <Lock size={12} className="opacity-80" aria-label="Locked — upgrade required" />}
                        </p>
                      </Link>
                    </SheetClose>
                  );
                })}

                <div className='mt-auto'>
                  <div className='rounded-xl bg-white/[0.04] border border-white/10 p-3 flex items-center justify-between gap-3'>
                    <div className='flex flex-col'>
                      <span className='text-[10px] uppercase tracking-wider text-white/60'>Plan</span>
                      <h4 className='text-white font-semibold text-lg mb-0'>{viewerPlan.title}</h4>
                      <p className='text-white/55 text-xs m-0'>{viewerPlan.price ? `$${viewerPlan.price}/30 days` : 'Free'}</p>
                    </div>
                    <SheetClose asChild>
                      <Link href={'/plans'} className='shrink-0 px-3 py-1.5 rounded-md text-xs font-semibold text-deep-gold border border-deep-gold/50 hover:bg-deep-gold/10 transition-colors'>Upgrade</Link>
                    </SheetClose>
                  </div>

                  {
                    (subscription === "free" || !subscription) &&
                    <div className='pb-8'>
                      <PartnerDialog>
                        <div className='flex items-center justify-center mt-2 cursor-pointer w-full'>
                          <button
                            className="relative btn-primary-worship py-3 w-full group overflow-hidden"
                          >
                            <span
                              className="absolute top-0 right-0 inline-block w-4 h-4 transition-all duration-500 ease-in-out bg-orange-700 rounded group-hover:-mr-4 group-hover:-mt-4"
                            >
                              <span
                                className="absolute top-0 right-0 w-5 h-5 rotate-45 translate-x-1/2 -translate-y-1/2 bg-background-3"
                              ></span>
                            </span>
                            <span
                              className="absolute bottom-0 rotate-180 left-0 inline-block w-4 h-4 transition-all duration-500 ease-in-out bg-orange-700 rounded group-hover:-ml-4 group-hover:-mb-4"
                            >
                              <span
                                className="absolute top-0 right-0 w-5 h-5 rotate-45 translate-x-1/2 -translate-y-1/2 bg-background-3"
                              ></span>
                            </span>
                            <span
                              className="absolute bottom-0 left-0 w-full h-full transition-all duration-500 ease-in-out delay-200 -translate-x-full bg-orange-600 rounded-md group-hover:translate-x-0"
                            ></span>
                            <span
                              className="relative w-full text-left text-white transition-colors duration-200 ease-in-out group-hover:text-white"
                            >Partnering with Us</span
                            >
                          </button>
                        </div>
                      </PartnerDialog>
                      <p className='text-xs font-light mt-1'>Working together, we can make an eternal impact.</p>
                    </div>
                  }
                </div>
              </section>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </section>
  );
};

export default MobileNav;
