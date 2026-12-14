import { withSerwist } from '@serwist/turbopack'
import type { NextConfig } from 'next'

const isDevelopment = process.env.NODE_ENV === 'development'

const policy = [
  "default-src 'self'",
  // Next.js starts every saved page with inline scripts, so they cannot be blocked here.
  `script-src 'self' 'unsafe-inline'${isDevelopment ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

export default withSerwist({
  output: 'standalone',
  outputFileTracingRoot: new URL('../..', import.meta.url).pathname,
  turbopack: { root: new URL('../..', import.meta.url).pathname },
  transpilePackages: ['@planner/core', '@planner/database'],
  serverExternalPackages: ['better-sqlite3', 'sharp', 'heic-decode'],
  poweredByHeader: false,
  reactStrictMode: true,
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: policy },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=()' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ...(isDevelopment ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }]),
      ],
    },
    {
      // Next.js lets it be kept for a year, and Cloudflare does. Then phones never hear of a new version.
      source: '/serwist/:path*',
      headers: [{ key: 'Cache-Control', value: 'no-store' }],
    },
  ],
} satisfies NextConfig)
