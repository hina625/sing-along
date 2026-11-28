import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'SingAlong Connect',
    short_name: 'SingAlong',
    description: 'Meetings, collaboration, live streaming and audio broadcasting for teams, organizations, creators and communities.',
    start_url: '/',
    display: 'standalone',
    background_color: '#F5F8FD',
    theme_color: '#0B1C47',
    icons: [
      { src: '/icon.png', sizes: '32x32', type: 'image/png' },
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  }
}
