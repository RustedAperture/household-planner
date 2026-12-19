import { readRecipePage } from '@planner/core/domain'
import { and, eq, schema } from '@planner/database'
import { db } from '@/server/db'
import { answer, isFromApp, notFromApp, problem, readJson, respond, whoIs } from '@/server/http'
import { PublicFetchError, type FetchProblem } from '@/server/public-fetch'
import { fetchFor, photoFrom } from '@/server/recipe-source'

const MESSAGES: Record<FetchProblem | 'no-recipe', string> = {
  refused: 'That site turned the app away.',
  'no-recipe': 'There’s no recipe on that page the app can read.',
  unreachable: 'That page couldn’t be reached.',
  'not-allowed': 'The app can’t open that address.',
  'too-big': 'That page is too big to read.',
}

const cannot = (code: FetchProblem | 'no-recipe') => problem(422, code, MESSAGES[code])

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
      .select({ id: schema.recipe.id, name: schema.recipe.name, removedAt: schema.recipe.removedAt })
      .from(schema.recipe)
      .where(and(eq(schema.recipe.householdId, actor.householdId), eq(schema.recipe.sourceUrl, url)))
      .all()
      .find((d) => d.removedAt === null)
    return answer({ recipe: filled, photoId: await photoFrom(actor, imageUrl), saved: saved ? { id: saved.id, name: saved.name } : null })
  })
