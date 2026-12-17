import { removePushPhone, savePushPhone } from '@planner/core'
import { z } from 'zod'
import { db } from '@/server/db'
import { env } from '@/server/env'
import { answer, isFromApp, notFromApp, problem, readJson, respond, whoIs } from '@/server/http'
import { pushKeys } from '@/server/push'

const endpoint = z.string().max(2000).url().startsWith('https://')
const subscription = z.object({ endpoint, keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(200) }) })
const removal = z.object({ endpoint })

const invalid = () => problem(400, 'bad-request', 'That is not a phone the app can send to.')

export const GET = (request: Request) =>
  respond(async () => {
    if (!isFromApp(request)) return notFromApp()
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    return answer({ publicKey: pushKeys(env.dataDir).publicKey })
  })

export const POST = (request: Request) =>
  respond(async () => {
    if (!isFromApp(request)) return notFromApp()
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    const body = subscription.safeParse(await readJson(request, 10_000))
    if (!body.success) return invalid()
    savePushPhone(db(), actor, { endpoint: body.data.endpoint, ...body.data.keys }, Date.now())
    return answer({ ok: true })
  })

export const DELETE = (request: Request) =>
  respond(async () => {
    if (!isFromApp(request)) return notFromApp()
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    const body = removal.safeParse(await readJson(request, 10_000))
    if (!body.success) return invalid()
    removePushPhone(db(), actor, body.data.endpoint)
    return answer({ ok: true })
  })
