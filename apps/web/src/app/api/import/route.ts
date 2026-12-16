import { randomUUID } from 'node:crypto'
import { readRecipePage } from '@planner/core/domain'
import { and, eq, schema } from '@planner/database'
import { db } from '@/server/db'
import { env } from '@/server/env'
import { answer, isFromApp, notFromApp, problem, readJson, respond, whoIs, type SignedIn } from '@/server/http'
import { savePhoto } from '@/server/photos'
import { fetchPublic, PublicFetchError, type FetchProblem } from '@/server/public-fetch'

const MOST_BYTES = 5_000_000

const MESSAGES: Record<FetchProblem | 'no-recipe', string> = {
  refused: 'That site turned the app away.',
  'no-recipe': 'There’s no recipe on that page the app can read.',
  unreachable: 'That page couldn’t be reached.',
  'not-allowed': 'The app can’t open that address.',
  'too-big': 'That page is too big to read.',
}

const cannot = (code: FetchProblem | 'no-recipe') => problem(422, code, MESSAGES[code])

const fetchFor = (url: string) => fetchPublic(url, { mostBytes: MOST_BYTES, ownHost: env.host, extraHosts: env.importPrivateHosts })

/** A missing photo never stops an import. */
async function photoFrom(actor: SignedIn, url: string | null): Promise<string | null> {
  if (!url) return null
  try {
    return await savePhoto(actor, randomUUID(), 'dinner', (await fetchFor(url)).body)
  } catch {
    return null
  }
}

/** Reads the recipe on a page so the new-recipe form can be filled in. Nothing is saved but the photo. */
export const POST = (request: Request) =>
  respond(async () => {
    if (!isFromApp(request)) return notFromApp()
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    const { url } = (await readJson(request, 10_000)) as { url?: unknown }
    if (typeof url !== 'string') return cannot('not-allowed')

    let page: Awaited<ReturnType<typeof fetchFor>>
    try {
      page = await fetchFor(url)
    } catch (error) {
      if (error instanceof PublicFetchError) return cannot(error.problem)
      throw error
    }
    const recipe = readRecipePage(page.body.toString('utf8'), page.url)
    if (!recipe) return cannot('no-recipe')

    const { imageUrl, ...filled } = recipe
    const saved = db()
      .select({ id: schema.dinner.id, name: schema.dinner.name, removedAt: schema.dinner.removedAt })
      .from(schema.dinner)
      .where(and(eq(schema.dinner.householdId, actor.householdId), eq(schema.dinner.sourceUrl, url)))
      .all()
      .find((d) => d.removedAt === null)
    return answer({ recipe: filled, photoId: await photoFrom(actor, imageUrl), saved: saved ? { id: saved.id, name: saved.name } : null })
  })
