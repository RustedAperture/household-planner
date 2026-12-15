import { schema } from '@planner/database'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { nextPosition, RuleError } from '../change'
import { id, name } from '../inputs'
import { mutation } from '../runner'

const { budgetCategory, paymentCard, store } = schema

/** Card and account numbers must never be stored, even by accident. */
export function refuseNumber(text: string) {
  if (/(?:\d[ -]?){12,}/.test(text)) throw new RuleError('card-number', 'Use a name, not a card or account number.')
}

export const ROLES = ['grocery', 'leisure', 'pet', 'charging'] as const

export const budgetMutations = {
  saveLender: mutation({
    area: 'budget',
    input: z.object({ lenderId: id, name }),
    run(change, input) {
      refuseNumber(input.name)
      if (change.find('lender', input.lenderId)) change.update('lender', input.lenderId, { name: input.name })
      else change.insert('lender', { id: input.lenderId, name: input.name, position: nextPosition(change.db, change.householdId, 'lender') })
    },
  }),

  removeLender: mutation({
    area: 'budget',
    input: z.object({ lenderId: id }),
    run(change, { lenderId }) {
      const card = change.db.select().from(paymentCard).where(and(eq(paymentCard.householdId, change.householdId), eq(paymentCard.lenderId, lenderId), isNull(paymentCard.removedAt))).get()
      if (card) throw new RuleError('needed', `${card.name} is paid back to this lender. Change that first.`)
      change.update('lender', lenderId, { removedAt: change.now })
    },
  }),

  /** Tags budgets the household already has. Amounts stay where they are. */
  setBudgetRoles: mutation({
    area: 'budget',
    input: z.object({ grocery: id.nullable(), leisure: id.nullable(), pet: id.nullable(), charging: id.nullable(), homeChargerStoreId: id.nullable() }),
    run(change, input) {
      const { db, householdId } = change
      const chosen = ROLES.flatMap((role) => input[role] ?? [])
      if (new Set(chosen).size !== chosen.length) throw new RuleError('bad-input', 'Give each budget one role at most.')
      for (const categoryId of chosen) change.need('budgetCategory', categoryId)
      for (const c of db.select().from(budgetCategory).where(eq(budgetCategory.householdId, householdId)).all()) {
        change.update('budgetCategory', c.id, { role: ROLES.find((role) => input[role] === c.id) ?? null })
      }
      if (input.homeChargerStoreId) change.need('store', input.homeChargerStoreId)
      for (const s of db.select().from(store).where(eq(store.householdId, householdId)).all()) {
        change.update('store', s.id, { isHomeCharger: s.id === input.homeChargerStoreId })
      }
    },
  }),
}
