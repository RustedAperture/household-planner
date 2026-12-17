import { pushPhoneOf } from '@planner/core'
import { z } from 'zod'
import { db } from '@/server/db'
import { answer, isFromApp, notFromApp, problem, readJson, respond, whoIs } from '@/server/http'
import { pushTo } from '@/server/push'

const body = z.object({ endpoint: z.string().max(2000) })

const TEST_MESSAGE = JSON.stringify({ title: 'Prep ahead', body: 'Notifications work on this phone.', url: '/settings/notifications' })

/** Sends a test notification to one of the caller's own phones. */
export const POST = (request: Request) =>
  respond(async () => {
    if (!isFromApp(request)) return notFromApp()
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    const parsed = body.safeParse(await readJson(request, 10_000))
    const phone = parsed.success ? pushPhoneOf(db(), actor, parsed.data.endpoint) : null
    if (!phone) return problem(404, 'not-found', 'This phone is not signed up for notifications.')
    return answer({ result: await pushTo(phone, TEST_MESSAGE) })
  })
