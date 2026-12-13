import { findInvite } from '@planner/core'
import { z } from 'zod'
import { db } from '@/server/db'
import { answer, isFromApp, notFromApp, problem, readJson, respond } from '@/server/http'
import { canTryCode } from '@/server/limits'

/** Says what a code is for, so the page knows whether to ask for a name and email. */
export const POST = (request: Request) =>
  respond(async () => {
    if (!isFromApp(request)) return notFromApp()
    if (!canTryCode(request.headers)) return problem(429, 'too-many', 'Too many tries. Wait ten minutes.')
    const parsed = z.object({ code: z.string().min(1).max(40) }).safeParse(await readJson(request, 1000))
    const invite = parsed.success ? findInvite(db(), parsed.data.code) : null
    if (!invite) return problem(400, 'bad-code', 'That code has expired or was already used.')
    return answer({ kind: invite.kind, name: invite.personName })
  })
