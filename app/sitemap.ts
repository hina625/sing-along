import type { MetadataRoute } from 'next'

const SITE_URL = (process.env.NEXT_PUBLIC_BASE_URL || 'https://hgsingalong.com').replace(/\/$/, '')

// Public marketing routes only (everything else is behind sign-in or per-meeting).
const ROUTES: Array<{ path: string; priority: number; changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'] }> = [
  { path: '/', priority: 1, changeFrequency: 'weekly' },
  { path: '/features', priority: 0.9, changeFrequency: 'monthly' },
  { path: '/plans', priority: 0.9, changeFrequency: 'monthly' },
  { path: '/about', priority: 0.7, changeFrequency: 'monthly' },
  { path: '/services', priority: 0.7, changeFrequency: 'monthly' },
  { path: '/how-to-use', priority: 0.7, changeFrequency: 'monthly' },
  { path: '/feature', priority: 0.6, changeFrequency: 'monthly' },
  { path: '/meetings', priority: 0.6, changeFrequency: 'daily' },
  { path: '/donate', priority: 0.6, changeFrequency: 'monthly' },
  { path: '/contact-us', priority: 0.5, changeFrequency: 'yearly' },
  { path: '/policy', priority: 0.3, changeFrequency: 'yearly' },
  { path: '/terms', priority: 0.3, changeFrequency: 'yearly' },
]

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date()
  return ROUTES.map(({ path, priority, changeFrequency }) => ({
    url: `${SITE_URL}${path}`,
    lastModified,
    changeFrequency,
    priority,
  }))
}
