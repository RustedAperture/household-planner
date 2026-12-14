import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Household planner',
    short_name: 'Planner',
    id: '/',
    start_url: '/',
    display: 'standalone',
    // No colours on purpose. Firefox on Android paints the phone's own bars with them, in dark mode too, and
    // cannot be told otherwise by the page. Without them it follows light and dark by itself.
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
