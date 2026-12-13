import { isQuery, read } from '@planner/core'
import { db } from '@/server/db'
import { answer, problem, respond, whoIs } from '@/server/http'

export const GET = (request: Request, { params }: { params: Promise<{ name: string }> }) =>
  respond(async () => {
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    const { name } = await params
    if (!isQuery(name)) return problem(404, 'not-found', 'There is nothing here.')
    const { member: _, ...input } = Object.fromEntries(new URL(request.url).searchParams)
    return answer(read(db(), actor, name, input))
  })
