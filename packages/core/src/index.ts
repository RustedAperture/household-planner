import type { Database } from '@planner/database'
import { shoppingMutations } from './services/mutations/shopping'
import { undoMutations } from './services/mutations/undo'
import { dinnerMutations } from './services/mutations/dinners'
import { recipeMutations } from './services/mutations/recipes'
import { pantryMutations } from './services/mutations/pantry'
import { readingMutations } from './services/mutations/reading'
import { importMutations, receiptMutations } from './services/mutations/receipts'
import { settingsMutations } from './services/mutations/settings'
import { budgetMutations } from './services/mutations/budget'
import { peopleMutations } from './services/people'
import { grantMutations } from './services/grants'
import { RuleError, type Actor } from './services/change'
import { queries, type QueryName, type QueryResult } from './services/queries'
import { requireMember, runMutation, type Mutation, type MutationRequest, type MutationResult } from './services/runner'

export const mutations = {
  ...shoppingMutations,
  ...undoMutations,
  ...dinnerMutations,
  ...recipeMutations,
  ...pantryMutations,
  ...receiptMutations,
  ...readingMutations,
  ...settingsMutations,
  ...budgetMutations,
  ...peopleMutations,
  ...grantMutations,
} as const

type InputOf<M> = M extends Mutation<infer S, unknown> ? import('zod').input<S> : never
export type MutationName = keyof typeof mutations
export type MutationInputs = { [N in MutationName]: InputOf<(typeof mutations)[N]> }

/** The only way anything in a household changes, from any screen or agent. */
export function change(db: Database, actor: Actor, request: MutationRequest, now?: number): MutationResult {
  return runMutation(db, mutations as unknown as Record<string, Mutation<any, unknown>>, actor, request, now)
}

/** The Notion import's own changes, which neither the app nor an agent can send. */
export function changeForImport(db: Database, actor: Actor, request: MutationRequest, now?: number): MutationResult {
  return runMutation(db, { ...mutations, ...importMutations } as unknown as Record<string, Mutation<any, unknown>>, actor, request, now)
}

/** The only way anything in a household is read. */
export function read<N extends QueryName>(db: Database, actor: Actor, name: N, input: unknown, now = Date.now()): QueryResult<N> {
  const definition = queries[name]
  return db.transaction((tx) => {
    requireMember(tx as never, actor)
    const parsed = definition.input.safeParse(input)
    if (!parsed.success) throw new RuleError('bad-input', 'That request is not valid.')
    return definition.run(tx as never, actor, parsed.data as never, now) as QueryResult<N>
  })
}

export const isQuery = (name: string): name is QueryName => Object.hasOwn(queries, name)

export { RuleError, type Actor } from './services/change'
export { RemovedError, type MutationRequest, type MutationResult } from './services/runner'
export { actorFor, cleanCode, createHousehold, findInvite, isAgentConnected, isMembershipRemoved, makePhoneCode, redeemInvite } from './services/people'
export { nextReading } from './services/reading'
export { checkPrepOnce } from './services/prep-check'
export { dueAlerts, pushPhoneOf, removePushPhone, savePushPhone, sendPrepAlerts, type PrepAlert, type PushPhone } from './services/prep-alerts'
export { hasBudgetGrant } from './services/grants'
export { previewInput } from './services/preview'
export { MODES, THEMES } from './services/mutations/settings'
export type { QueryName, QueryResult } from './services/queries'
