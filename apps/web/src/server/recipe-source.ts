import { randomUUID } from 'node:crypto'
import type { Actor } from '@planner/core'
import { and, eq, schema } from '@planner/database'
import { db } from './db'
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

export function savedRecipe(actor: Actor, url: string) {
  return db()
    .select({ id: schema.recipe.id, name: schema.recipe.name, removedAt: schema.recipe.removedAt })
    .from(schema.recipe)
    .where(and(eq(schema.recipe.householdId, actor.householdId), eq(schema.recipe.sourceUrl, url)))
    .all()
    .find((d) => d.removedAt === null)
}
