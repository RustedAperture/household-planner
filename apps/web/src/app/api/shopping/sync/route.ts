import { read, RuleError, type Actor } from '@planner/core'
import { z } from 'zod'
import { db } from '@/server/db'
import { answer, apply, isFromApp, notFromApp, problem, readJson, respond, whoIs } from '@/server/http'

const body = z.object({
  tripId: z.uuid(),
  /** The server time of the last list this phone had. */
  seenAt: z.number().optional(),
  changes: z.array(z.object({ id: z.uuid(), at: z.number(), name: z.enum(['tickItem', 'clearItem', 'skipItem', 'addItem', 'undo']), input: z.unknown() })).max(500),
})

/** Null when the trip was deleted. The results still go back, so nothing stays waiting on the phone for ever. */
function listNow(actor: Actor, tripId: string) {
  try {
    return read(db(), actor, 'shopping', { tripId })
  } catch (error) {
    if (error instanceof RuleError && error.code === 'not-found') return null
    throw error
  }
}

/** Takes everything a phone did with no signal, in order, and answers with the list as it is now. */
export const POST = (request: Request) =>
  respond(async () => {
    if (!isFromApp(request)) return notFromApp()
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    const parsed = body.safeParse(await readJson(request))
    if (!parsed.success) return problem(400, 'bad-input', 'That request is not valid.')
    const { tripId, seenAt, changes } = parsed.data
    const results = changes.map((c) => ({ id: c.id, result: apply(actor, { ...c, input: c.input, seenAt }) }))
    return answer({ results, snapshot: listNow(actor, tripId) })
  })
