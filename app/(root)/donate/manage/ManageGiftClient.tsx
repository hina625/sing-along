'use client'

import React, { useEffect, useState } from 'react'
import axios from 'axios'

interface Gift {
  amount: number
  currency: string
  frequency: 'weekly' | 'monthly' | 'yearly'
  startedAt: string
  nextChargeDate: string | null
  status: 'active' | 'suspended' | 'cancelled'
  cancelledAt: string | null
}

const fmtDate = (d: string) => new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
const fmtMoney = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
const errText = (e: unknown, fallback: string) =>
  (axios.isAxiosError(e) && (e.response?.data as { message?: string } | undefined)?.message) || fallback

/** View and cancel a recurring gift from the private link in the donor's email. */
export default function ManageGiftClient({ token }: { token: string }) {
  const [gift, setGift] = useState<Gift | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [confirming, setConfirming] = useState(false)
  const [cancelling, setCancelling] = useState(false)

  useEffect(() => {
    if (!token) {
      setError('This link is not valid. Please use the link from your gift email.')
      setLoading(false)
      return
    }
    axios.post('/api/v1/donate/recurring/manage', { token })
      .then((r) => setGift(r.data.gift))
      .catch((e) => setError(errText(e, 'We could not load your gift. Please try again.')))
      .finally(() => setLoading(false))
  }, [token])

  const cancel = async () => {
    setCancelling(true)
    setError('')
    try {
      const r = await axios.delete('/api/v1/donate/recurring/manage', { data: { token } })
      setGift(r.data.gift)
      setConfirming(false)
    } catch (e) {
      setError(errText(e, 'Cancel failed. Please try again.'))
    } finally {
      setCancelling(false)
    }
  }

  if (loading) return <p className="m-0 text-base text-[#2B3A55]">Loading your gift…</p>
  if (!gift) return <p className="m-0 text-base text-[#B42318]">{error}</p>

  const active = gift.status !== 'cancelled'
  return (
    <div>
      <div className="space-y-2 rounded-2xl border border-[#F4D08A] bg-gradient-to-b from-[#FFFBF1] to-white p-[1.25rem] text-base text-[#0B1C47]">
        <p className="m-0"><strong>Partnership Amount:</strong> {fmtMoney(gift.amount)} ({gift.frequency})</p>
        <p className="m-0"><strong>Started:</strong> {fmtDate(gift.startedAt)}</p>
        {active && gift.nextChargeDate && <p className="m-0"><strong>Next gift:</strong> {fmtDate(gift.nextChargeDate)}</p>}
        <p className="m-0">
          <strong>Status:</strong>{' '}
          {gift.status === 'active'
            ? 'Active'
            : gift.status === 'suspended'
              ? 'Paused by our payment processor'
              : `Cancelled${gift.cancelledAt ? ` on ${fmtDate(gift.cancelledAt)}` : ''}`}
        </p>
      </div>

      {error && <p className="m-0 mt-[1rem] text-base text-[#B42318]">{error}</p>}

      {active ? (
        confirming ? (
          <div className="mt-[1.5rem] rounded-2xl border border-[#E2EAF6] bg-[#F8FBFF] p-[1.25rem]">
            <p className="m-0 text-base text-[#0B1C47]">Cancel all future gifts? Gifts already made are not refunded.</p>
            <div className="mt-[1rem] flex flex-wrap gap-3">
              <button type="button" onClick={cancel} disabled={cancelling}
                className="rounded-full bg-[#B42318] px-[1.5rem] py-[0.75rem] text-base font-semibold text-white disabled:opacity-60">
                {cancelling ? 'Cancelling…' : 'Yes, cancel future gifts'}
              </button>
              <button type="button" onClick={() => setConfirming(false)} disabled={cancelling}
                className="rounded-full border border-[#D5E1F2] bg-white px-[1.5rem] py-[0.75rem] text-base font-semibold text-[#0B1C47]">
                Keep my gift
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirming(true)}
            className="mt-[1.5rem] rounded-full border border-[#D5E1F2] bg-white px-[1.5rem] py-[0.75rem] text-base font-semibold text-[#0B1C47] hover:border-[#B42318] hover:text-[#B42318]">
            Cancel future gifts
          </button>
        )
      ) : (
        <p className="m-0 mt-[1.25rem] text-base text-[#2B3A55]">No more gifts will be charged. Thank you for your support.</p>
      )}
    </div>
  )
}
