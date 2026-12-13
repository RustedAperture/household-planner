import { cp } from 'node:fs/promises'

// Next.js leaves these two folders out of the standalone server, so it can run from a CDN instead.
const to = '.next/standalone/apps/web'
await cp('.next/static', `${to}/.next/static`, { recursive: true, force: true })
await cp('public', `${to}/public`, { recursive: true, force: true })
