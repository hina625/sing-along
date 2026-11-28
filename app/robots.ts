import type { MetadataRoute } from 'next'

const SITE_URL = (process.env.NEXT_PUBLIC_BASE_URL || 'https://hgsingalong.com').replace(/\/$/, '')

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/', '/dashboard', '/meeting/', '/whiteboard-embed/', '/workspace/', '/checkout', '/success', '/welcome', '/sign-in', '/sign-up'],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  }
}
