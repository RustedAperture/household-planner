import { actorFor, change, isMembershipRemoved, RemovedError, RuleError, type Actor, type MutationRequest, type MutationResult } from '@planner/core'
import { auth } from './auth'
import { db } from './db'
import { env } from './env'
import { announce } from './live'

export const problem = (status: number, code: string, message: string) => Response.json({ code, message }, { status, headers: { 'cache-control': 'no-store' } })

export const answer = (value: unknown) => Response.json(value, { headers: { 'cache-control': 'no-store' } })

export interface SignedIn extends Actor {
  sessionId: string
}

/** 410 tells a phone to clear what it saved. 401 only means signing in again, so the phone keeps everything. */
export async function whoIs(request: Request): Promise<SignedIn | Response> {
  const session = await auth().api.getSession({ headers: request.headers })
  const actor = session && actorFor(db(), session.user.id)
  if (actor) return { ...actor, sessionId: session.session.id }
  const memberId = request.headers.get('x-member') ?? new URL(request.url).searchParams.get('member')
  if (memberId && isMembershipRemoved(db(), memberId)) return problem(410, 'removed', 'You are not in this household any more.')
  return problem(401, 'signed-out', 'Sign in to continue.')
}

/** Another website can make a browser send a request, but not one with this app's own origin. */
export function isFromApp(request: Request): boolean {
  return request.headers.get('origin') === env.appUrl
}

export const notFromApp = () => problem(403, 'bad-origin', 'This request did not come from the app.')

export function apply(actor: Actor, request: MutationRequest): MutationResult {
  const result = change(db(), actor, request)
  if (result.ok) announce(actor.householdId, result.rev)
  return result
}

/** Turns what can go wrong into an answer the screens understand. */
export async function respond(run: () => Response | Promise<Response>): Promise<Response> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof RemovedError) return problem(410, 'removed', 'You are not in this household any more.')
    if (error instanceof RuleError) return problem(error.code === 'not-found' ? 404 : 400, error.code, error.message)
    console.error(error)
    return problem(500, 'fault', 'Something went wrong. Try again.')
  }
}

export async function readJson(request: Request, mostBytes = 2_000_000): Promise<unknown> {
  const text = await request.text()
  if (text.length > mostBytes) throw new RuleError('too-big', 'That is too big to save.')
  try {
    return JSON.parse(text)
  } catch {
    throw new RuleError('bad-input', 'That request is not valid.')
  }
}
