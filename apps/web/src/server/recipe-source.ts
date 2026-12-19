import { randomUUID } from 'node:crypto'
import type { Actor } from '@planner/core'
import { env } from './env'
import { savePhoto } from './photos'
import { fetchPublic } from './public-fetch'

export const fetchFor = (url: string) => fetchPublic(url, { mostBytes: 5_000_000, ownHost: env.host, extraHosts: env.importPrivateHosts })

/** A missing photo never stops an import. */
export async function photoFrom(actor: Actor, url: string | null): Promise<string | null> {
  if (!url) return null
  try {
    return await savePhoto(actor, randomUUID(), 'dinner', (await fetchFor(url)).body)
  } catch {
    return null
  }
}
