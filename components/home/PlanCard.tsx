import React from 'react'
import { Building2, Check, ChevronRight, Layers, User, Users } from 'lucide-react'
import { Plan } from '@/constants'

const planIcons: Record<string, React.ElementType> = {
  free: User,
  starter: Users,
  growth: Building2,
  enterprise: Layers,
}

export const planOutlineBtn = 'flex w-full items-center justify-center gap-2 rounded-full border-2 border-[#0B1C47] bg-white py-[0.75rem] text-lg font-semibold text-[#0B1C47] transition hover:bg-[#0B1C47] hover:text-white'
export const planGoldBtn = 'home-gold-btn flex w-full items-center justify-center gap-3 rounded-full py-[0.875rem] text-lg font-semibold'

// Button for a plan card: gold for the popular plan, navy outline otherwise.
export const PlanButton = ({ plan, onClick, disabled = false, children }: { plan: Plan; onClick?: (e: React.MouseEvent) => void; disabled?: boolean; children: React.ReactNode }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className={`${plan.popular ? planGoldBtn : planOutlineBtn} ${disabled ? 'cursor-default' : ''}`}
  >
    {children}
    {plan.popular && !disabled && <ChevronRight size={20} />}
  </button>
)

// Pricing card shared by the homepage and /plans; `action` is the CTA each page decides.
const PlanCard = ({ planKey, plan, action }: { planKey: string; plan: Plan; action: React.ReactNode }) => {
  const PlanIcon = planIcons[planKey] ?? Layers
  const isEnterprise = planKey === 'enterprise'

  return (
    <div
      className={`relative flex flex-col rounded-[26px] p-[1.5rem] transition hover:-translate-y-1 md:p-[1.75rem] ${plan.popular
        ? 'border-2 border-[#F2B035] bg-gradient-to-b from-[#FFF8E8] to-white shadow-[0_24px_50px_-24px_rgba(224,139,11,0.55)]'
        : 'border border-[#E2EAF6] bg-white shadow-[0_20px_45px_-28px_rgba(11,28,71,0.4)]'
        }`}
    >
      {plan.popular && (
        <span className="home-gold-btn absolute -top-4 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-[1.5rem] py-[0.375rem] text-xs font-bold uppercase tracking-[0.1em]">
          Most Popular
        </span>
      )}

      <div className="flex items-center gap-4">
        <span className={`flex h-12 w-12 items-center justify-center rounded-full border ${plan.popular ? 'border-[#F4CF7C] bg-[#FFF1D0] text-[#E9A21B]' : 'border-[#C9D7EE] bg-[#EEF3FB] text-[#0B2A6B]'}`}>
          <PlanIcon size={24} fill={plan.popular ? 'currentColor' : 'none'} />
        </span>
        <h3 className="m-0 text-[28px] font-bold text-[#0B1C47]">{plan.title}</h3>
      </div>

      <div className="mt-[1.25rem] flex items-baseline gap-2">
        <span className="text-5xl font-extrabold leading-none text-[#0B1C47]">${plan.price}</span>
        {/* Self-serve plans bill every 30 days; Enterprise is invoiced monthly by sales. */}
        <span className="text-2xl text-[#0B1C47]">{isEnterprise ? '/mo' : '/30 days'}</span>
        {isEnterprise && <span className="text-xl text-[#0B1C47]">and up</span>}
      </div>
      {plan.yearlyPrice ? <p className="m-0 ml-[1rem] mt-[0.25rem] text-base text-[#2B3A55]">or ${plan.yearlyPrice}/yr</p> : null}
      {plan.bestFor ? <p className="m-0 mt-[0.5rem] text-base text-[#1F2D4D]">{plan.bestFor}</p> : null}

      <div className="my-[1.25rem] h-[2px] bg-gradient-to-r from-[#F2B035] to-[#F2B035]/10" />

      <ul className="m-0 flex-1 list-none space-y-2.5 p-0">
        {plan.features.map((text, i) => (
          <li key={i} className={`flex items-start gap-3 text-base text-[#1F2D4D] ${i === 0 && text.endsWith(':') ? 'font-semibold' : ''}`}>
            <Check size={20} strokeWidth={3} className="mt-0.5 shrink-0 text-[#E9A21B]" />
            <span className="break-words">{text}</span>
          </li>
        ))}
      </ul>

      <div className="mt-[1.75rem]">{action}</div>
    </div>
  )
}

export default PlanCard
