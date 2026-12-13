import { z } from 'zod'
import { answer, apply, isFromApp, notFromApp, problem, readJson, respond, whoIs } from '@/server/http'

const body = z.object({ id: z.uuid(), name: z.string(), input: z.unknown() })

export const POST = (request: Request) =>
  respond(async () => {
    if (!isFromApp(request)) return notFromApp()
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    const parsed = body.safeParse(await readJson(request))
    if (!parsed.success) return problem(400, 'bad-input', 'That request is not valid.')
    return answer(apply(actor, { ...parsed.data, input: parsed.data.input }))
  })
