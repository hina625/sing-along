'use client';
import { useContext, useMemo } from 'react';
import { ArrowRight, Cloud, Headphones, Infinity as InfinityIcon, Settings, ShieldCheck } from 'lucide-react';
import { planslist, Plan } from '@/constants';
import { subscriptionContext } from '@/providers/SubscriptionProvider';
import { useUser } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/ui/use-toast';
import { Gold, Swoosh } from '@/components/home/HomeShared';
import { PageHero, SitePage, containerCls, sectionCls } from '@/components/home/SitePage';
import PlanCard, { PlanButton } from '@/components/home/PlanCard';

interface VisiblePlan extends Plan {
    key: string;
}

const pricingPerks = [
    { label: 'Secure & Encrypted', icon: ShieldCheck },
    { label: 'Unlimited Meetings', icon: InfinityIcon },
    { label: 'Cloud or Private Servers', icon: Cloud },
    { label: 'Priority Support', icon: Headphones },
    { label: 'Enterprise Ready', icon: Settings },
];

const PlansPage = () => {
    const { subscription } = useContext(subscriptionContext);
    const { user } = useUser();
    const router = useRouter();
    const { toast } = useToast();

    const handlePurchase = (e: React.MouseEvent, key: string) => {
        e.stopPropagation();
        if (!user) {
            toast({ title: 'Please sign in first' });
            router.push('/sign-in');
            return;
        }
        if (key === 'enterprise') {
            router.push('/contact-us?subject=enterprise');
            return;
        }
        router.push(`/checkout?plan=${key}`);
    };

    // Standard tiers first, then enterprise — one row, as on the homepage.
    const visiblePlans: VisiblePlan[] = useMemo(
        () => Object.entries(planslist)
            .filter(([, p]) => !p.hidden && (p.audience === 'standard' || p.audience === 'enterprise'))
            .sort(([, a], [, b]) => Number(a.audience === 'enterprise') - Number(b.audience === 'enterprise'))
            .map(([key, p]) => ({ key, ...p })),
        [],
    );

    const renderAction = (plan: VisiblePlan) => {
        // Only a signed-in visitor has a "current" plan — logged-out visitors
        // default to 'free' in the context and must not see "Current Plan".
        const isCurrent = !!user && (subscription === plan.key
            || (plan.key === 'growth' && subscription === 'plus')); // legacy alias
        if (isCurrent) return <PlanButton plan={plan} disabled>Current Plan</PlanButton>;
        if (plan.key === 'free') return <PlanButton plan={plan} disabled>Free Forever</PlanButton>;
        return (
            <PlanButton plan={plan} onClick={(e) => handlePurchase(e, plan.key)}>
                {plan.ctaText || 'Get Started'}
            </PlanButton>
        );
    };

    return (
        <SitePage>
            <PageHero
                eyebrow="Pricing plans"
                title={<>Pricing for <Gold>Every Team</Gold></>}
                sub="Start free. Upgrade as your audience grows. All plans include live meetings and real-time collaboration; recording comes with paid plans."
            />

            <section className={`${sectionCls} !pt-[1.5rem]`}>
                <Swoosh corner="br" />
                <div className={`${containerCls} !max-w-[1440px]`}>
                    <div className="grid grid-cols-1 items-stretch gap-[1.5rem] sm:grid-cols-2 lg:grid-cols-4">
                        {visiblePlans.map((plan) => (
                            <PlanCard key={plan.key} planKey={plan.key} plan={plan} action={renderAction(plan)} />
                        ))}
                    </div>

                    <div className="mt-[3rem] grid grid-cols-2 gap-y-8 md:grid-cols-5">
                        {pricingPerks.map(({ label, icon: Icon }, i) => (
                            <div key={label} className={`flex flex-col items-center gap-3 text-center ${i > 0 ? 'md:border-l md:border-[#D5E1F2]' : ''}`}>
                                <Icon size={40} strokeWidth={1.6} className="text-[#0B2A6B]" />
                                <span className="text-lg font-semibold text-[#0B1C47]">{label}</span>
                            </div>
                        ))}
                    </div>

                    <div className="mt-[3rem] text-center">
                        <p className="m-0 mb-[0.5rem] text-base text-[#2B3A55]">Priority support is included with the Business plan. Questions?</p>
                        <a href="/contact-us" className="inline-flex items-center gap-2 border-b-2 border-[#DCE6F4] pb-1 text-lg font-semibold !text-[#0B2A6B] hover:border-[#E9A21B]">
                            Contact us <ArrowRight size={20} className="text-[#E9A21B]" />
                        </a>
                    </div>
                </div>
            </section>
        </SitePage>
    );
};

export default PlansPage;
