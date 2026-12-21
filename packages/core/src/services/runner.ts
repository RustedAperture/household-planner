import { createHash } from 'node:crypto'
import { schema, type AgentAccess, type Database } from '@planner/database'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { Change, RuleError, type Actor, type Reader } from './change'
import { afterRecipeChanges } from './trips'

/** "people", "permissions" and "budget" are never open to an agent, whatever the household allows. A chat can only preview money changes. */
export type Area = keyof AgentAccess | 'people' | 'permissions' | 'personal' | 'undo' | 'budget'

export interface Mutation<S extends z.ZodType = z.ZodType, R = unknown> {
  area: Area
  input: S
  /** Works with no signal, so the phone says when it happened. Every other change uses the server's clock. */
  isOffline?: boolean
  /** The result holds a secret that is shown once, so it is never saved. */
  isSecret?: boolean
  run(change: Change, input: z.output<S>): R
}

export const mutation = <S extends z.ZodType, R>(definition: Mutation<S, R>): Mutation<S, R> => definition

export interface MutationRequest {
  id: string
  name: string
  input: unknown
  /** When the person acted, corrected to the server's clock. Only used by changes that work offline. */
  at?: number
  /** The server time of what the phone was showing. Nobody can act on a list before they have seen it. */
  seenAt?: number
}

export type MutationResult =
  | { ok: true; value: unknown; rev: number }
  | { ok: false; code: string; message: string; details?: unknown }

/** The person is not in a household any more, so nothing about it may be read or changed. */
export class RemovedError extends Error {}

export function requireMember(db: Reader, actor: Actor) {
  const { member } = schema
  const found = db
    .select()
    .from(member)
    .where(and(eq(member.householdId, actor.householdId), eq(member.id, actor.memberId), eq(member.userId, actor.userId), isNull(member.removedAt)))
    .get()
  if (!found) throw new RemovedError()
  return found
}

const uuid = z.uuid()

function canAgent(db: Reader, householdId: string, area: Area): boolean {
  if (area === 'people' || area === 'permissions' || area === 'personal' || area === 'undo' || area === 'budget') return false
  const access = db.select({ access: schema.household.agentAccess }).from(schema.household).where(eq(schema.household.id, householdId)).get()
  return access?.access[area] === true
}

/** Object keys are sorted so the same input always has the same hash. */
function hashInput(input: unknown): string {
  const sorted = JSON.stringify(input ?? null, (_, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value,
  )
  return createHash('sha256').update(sorted).digest('hex')
}

/**
 * A broken rule is final. So is a link to something that is not in this household, which the database
 * itself refuses. Anything else is a fault, and the phone should try again.
 */
function asRefusal(error: unknown): RuleError | null {
  if (error instanceof RuleError) return error
  for (let e = error; e instanceof Error; e = e.cause) {
    if ('code' in e && String(e.code).startsWith('SQLITE_CONSTRAINT')) return new RuleError('not-found', 'Something this refers to is no longer here.')
  }
  return null
}

export function runMutation(
  db: Database,
  mutations: Record<string, Mutation<any, unknown>>,
  actor: Actor,
  request: MutationRequest,
  now = Date.now(),
): MutationResult {
  const definition = Object.hasOwn(mutations, request.name) ? mutations[request.name]! : undefined
  if (!definition) return { ok: false, code: 'unknown-change', message: 'This version of the app does not know that change.' }
  if (!uuid.safeParse(request.id).success) return { ok: false, code: 'bad-id', message: 'A change needs a unique id.' }

  return db.transaction(
    (tx): MutationResult => {
      requireMember(tx, actor)
      const { mutationLog, household } = schema
      const inputHash = hashInput([request.name, request.input])

      const earlier = tx
        .select()
        .from(mutationLog)
        .where(and(eq(mutationLog.householdId, actor.householdId), eq(mutationLog.id, request.id)))
        .get()
      if (earlier) {
        if (earlier.userId !== actor.userId || earlier.inputHash !== inputHash) {
          return { ok: false, code: 'id-reused', message: 'That change id was already used for something else.' }
        }
        return earlier.result as MutationResult
      }

      if (actor.agentId && !canAgent(tx, actor.householdId, definition.area)) {
        return { ok: false, code: 'not-allowed', message: 'The household has not allowed agents to change this. A person can turn it on in Settings, Agent.' }
      }

      const parsed = definition.input.safeParse(request.input)
      if (!parsed.success) {
        return { ok: false, code: 'bad-input', message: z.prettifyError(parsed.error) }
      }

      const rev = tx.select({ rev: household.rev }).from(household).where(eq(household.id, actor.householdId)).get()!.rev + 1
      const at = definition.isOffline && request.at !== undefined ? Math.min(Math.max(request.at, request.seenAt ?? 0), now) : now

      let result: MutationResult
      try {
        const value = tx.transaction((inner) => {
          const change = new Change(inner as unknown as Reader, actor, request.id, at, now, rev)
          const reconcile = !actor.agentId || canAgent(inner as unknown as Reader, actor.householdId, 'shopping')
            ? afterRecipeChanges(change, request.name) : () => {}
          const value = definition.run(change, parsed.data)
          reconcile()
          return value
        })
        result = { ok: true, value: value ?? null, rev }
        tx.update(household).set({ rev: sql`${household.rev} + 1` }).where(eq(household.id, actor.householdId)).run()
      } catch (error) {
        const refusal = asRefusal(error)
        if (!refusal) throw error
        result = { ok: false, code: refusal.code, message: refusal.message, details: refusal.details }
      }
      tx.insert(mutationLog)
        .values({
          householdId: actor.householdId,
          id: request.id,
          userId: actor.userId,
          agentId: actor.agentId ?? null,
          name: request.name,
          inputHash,
          result: result.ok && definition.isSecret ? { ...result, value: null } : result,
          isOk: result.ok,
          rev,
          at,
          receivedAt: now,
        })
        .run()
      return result
    },
    { behavior: 'immediate' },
  )
}
