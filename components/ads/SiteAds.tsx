'use client'

import React, { useEffect, useRef, useState } from 'react'

/*
  Ads on the public pages and the dashboard. They are made, paid for, approved
  and counted in Ads Manager, a separate project; this site only shows them.
  Never put one in a meeting, or on a checkout or donation page.
  Placement names must match backend/utils/constants.js in Ads Manager.
*/

type Placement = 'sa_home' | 'sa_strip' | 'sa_dashboard'
interface ServedAd {
  id: string
  template: 'banner' | 'video'
  mediaUrl: string
  headline: string
  buttonLabel: string
  link: string
  sponsored: boolean
}

// Not set: no ads, and no space left for them
const SERVER = process.env.NEXT_PUBLIC_ADS_API_URL || ''

const report = (adId: string, placement: Placement, type: 'view' | 'click') => {
  fetch(`${SERVER}/api/ads/events`, {
    method: 'POST',
    // text/plain needs no preflight, so it still goes out as the page closes
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ events: [{ adId, placement, type }] }),
    keepalive: true,
  }).catch(() => {})
}

const Ad = ({ ad, placement }: { ad: ServedAd; placement: Placement }) => {
  const ref = useRef<HTMLAnchorElement>(null)
  const video = useRef<HTMLVideoElement>(null)

  // A view: at least half the ad on screen, in a visible tab, for 1 second without a break
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    let timer: ReturnType<typeof setTimeout> | undefined
    let onScreen = false
    const check = () => {
      clearTimeout(timer)
      if (!onScreen || document.visibilityState !== 'visible') return
      timer = setTimeout(() => {
        report(ad.id, placement, 'view')
        stop()
      }, 1000)
    }
    const io = new IntersectionObserver(
      (entries) => {
        const now = entries[entries.length - 1].intersectionRatio >= 0.49
        if (now === onScreen) return
        onScreen = now
        check()
      },
      { threshold: [0, 0.49, 0.5, 1] },
    )
    const stop = () => {
      clearTimeout(timer)
      io.disconnect()
      document.removeEventListener('visibilitychange', check)
    }
    io.observe(el)
    document.addEventListener('visibilitychange', check)
    return stop
  }, [ad.id, placement])

  // Visitors who asked their system for less motion get the first frame
  useEffect(() => {
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) video.current?.play().catch(() => {})
  }, [])

  const click = () => report(ad.id, placement, 'click')
  return (
    <a
      ref={ref}
      href={ad.link || undefined}
      target="_blank"
      rel="noopener noreferrer sponsored"
      onClick={ad.link ? click : undefined}
      onAuxClick={(e) => ad.link && e.button === 1 && click()}
      className="relative block aspect-video min-w-0 max-w-[640px] flex-1 overflow-hidden rounded-[20px] bg-[#0B1C47] !no-underline"
    >
      {ad.template === 'video' ? (
        <video ref={video} src={ad.mediaUrl} muted loop playsInline preload="metadata" className="h-full w-full object-cover" />
      ) : (
        <img src={ad.mediaUrl} alt="" className="h-full w-full object-cover" />
      )}
      {ad.sponsored && <span className="absolute left-2 top-2 rounded bg-black/75 px-2 py-0.5 text-xs text-white">Sponsored</span>}
      {(ad.headline || ad.buttonLabel) && (
        <span className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 bg-gradient-to-t from-black/90 via-black/60 to-transparent p-3 md:p-4">
          <span className="line-clamp-2 text-sm font-semibold leading-snug text-white md:text-lg">{ad.headline}</span>
          {ad.buttonLabel && <span className="shrink-0 rounded-full bg-[#F2B035] px-3 py-1.5 text-sm font-semibold text-[#0B1C47]">{ad.buttonLabel}</span>}
        </span>
      )}
      {ad.link && <span className="sr-only"> Advertisement, opens in a new tab</span>}
    </a>
  )
}

export default function SiteAds({ placement, count = 1, className = '' }: { placement: Placement; count?: number; className?: string }) {
  const [ads, setAds] = useState<ServedAd[]>([])

  useEffect(() => {
    if (!SERVER) return
    const ctrl = new AbortController()
    fetch(`${SERVER}/api/ads/serve?placement=${placement}&count=${count}`, { cache: 'no-store', signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => Array.isArray(d?.ads) && setAds(d.ads))
      .catch(() => {}) // the ad server is down: the page carries on without ads
    return () => ctrl.abort()
  }, [placement, count])

  if (!ads.length) return null
  return (
    <aside aria-label="Advertisements" className={className}>
      <div className="mx-auto flex max-w-[1300px] flex-col items-stretch justify-center gap-[1.25rem] md:flex-row">
        {ads.map((ad) => (
          <Ad key={ad.id} ad={ad} placement={placement} />
        ))}
      </div>
    </aside>
  )
}
