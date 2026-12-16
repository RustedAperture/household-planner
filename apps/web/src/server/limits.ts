import { env } from './env'

const counts = new Map<string, { count: number; endsAt: number }>()

/** Counts tries in memory. One server runs this app, and starting again only resets the count. */
export function isAllowed(name: string, most: number, windowMs: number, now = Date.now()): boolean {
  for (const [key, value] of counts) if (value.endsAt <= now) counts.delete(key)
  const entry = counts.get(name) ?? { count: 0, endsAt: now + windowMs }
  entry.count += 1
  counts.set(name, entry)
  return entry.count <= most
}

/** The last address is the one the proxy added. A visitor can make up any before it. */
export const visitorAddress = (headers: Headers) => headers.get(env.ipHeader)?.split(',').at(-1)?.trim() || 'unknown'

/** Codes last ten minutes and have 31^8 forms, so these limits leave no real chance of guessing one. */
export const canTryCode = (headers: Headers) => isAllowed(`code:${visitorAddress(headers)}`, 20, 10 * 60_000) && isAllowed('code', 400, 10 * 60_000)
