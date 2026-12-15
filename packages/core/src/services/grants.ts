import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { RuleError, type Actor, type Reader } from './change'
import { isAgentConnected } from './people'
import { mutation } from './runner'

const { agentBudgetGrant, member } = schema

const liveGrant = (db: Reader, householdId: string, userId: string, clientId: string) =>
  db.select().from(agentBudgetGrant).where(and(eq(agentBudgetGrant.householdId, householdId), eq(agentBudgetGrant.userId, userId), eq(agentBudgetGrant.clientId, clientId), isNull(agentBudgetGrant.removedAt))).get()

/** Checked on every money read and preview, so taking it away or disconnecting works at once. */
export function hasBudgetGrant(db: Reader, actor: Actor): boolean {
  if (!actor.agentId || !isAgentConnected(db, actor.userId, actor.agentId)) return false
  return liveGrant(db, actor.householdId, actor.userId, actor.agentId) !== undefined
}

/** Income, balances and debt stay hidden from a chat unless the person who connected it turned on Full budget access. */
export function needBudgetAccess(db: Reader, actor: Actor) {
  if (actor.agentId && !hasBudgetGrant(db, actor)) throw new RuleError('no-budget-access', 'This chat cannot see the money plan. The person who connected it can turn on Full budget access in Settings, Agent.')
}

export const grantMutations = {
  /** Only the person who connected a chat can let it see income, balances and debt. Either adult can take it away. */
  setAgentBudgetAccess: mutation({
    area: 'permissions',
    input: z.object({ userId: z.string().max(200), clientId: z.string().max(2000), isGranted: z.boolean() }),
    run(change, input) {
      const { db, householdId } = change
      const isMember = db.select().from(member).where(and(eq(member.householdId, householdId), eq(member.userId, input.userId), isNull(member.removedAt))).get()
      if (!isMember || !isAgentConnected(db, input.userId, input.clientId)) throw new RuleError('not-found', 'That agent is not connected.')
      const grant = liveGrant(db, householdId, input.userId, input.clientId)
      if (!input.isGranted) {
        if (grant) change.update('agentBudgetGrant', grant.id, { removedAt: change.now })
        return
      }
      if (input.userId !== change.actor.userId) throw new RuleError('not-yours', 'Only the person who connected this agent can give it the budget.')
      if (!grant) change.insert('agentBudgetGrant', { id: randomUUID(), userId: input.userId, clientId: input.clientId, grantedBy: change.actor.userId, grantedAt: change.now })
    },
  }),
}
