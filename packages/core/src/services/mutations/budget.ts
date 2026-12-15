import { schema } from '@planner/database'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { daysInMonth } from '../../domain'
import { nextPosition, RuleError, type Change } from '../change'
import { forecastFor, monthOf, rowsOf } from '../forecast'
import { id, month, name } from '../inputs'
import { budgetFor } from '../periods'
import { mutation } from '../runner'

const { budgetAmount, budgetCategory, budgetMonth, paymentCard, store } = schema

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

  /** Copies the last started month. Starting a month that is already started changes nothing. */
  startMonth: mutation({
    area: 'budget',
    input: z.object({ month }),
    run(change, input) {
      startMonth(change, input.month)
      return { month: input.month }
    },
  }),
}

const COPIED = new Set(['income', 'reimbursement', 'bill', 'saving'])

function startMonth(change: Change, month: string) {
  const { db, householdId } = change
  if (monthOf(db, householdId, month)) return
  const earlier = db.select().from(budgetMonth).where(eq(budgetMonth.householdId, householdId)).all().filter((m) => m.id < month).sort((a, b) => a.id.localeCompare(b.id)).at(-1)
  // Worked out now and stored, so later edits to the earlier month never reach this one.
  const closes = earlier ? forecastFor(db, householdId, earlier.id)!.forecast.savings.closes : { general: null, investment: null, travel: null }
  change.insert('budgetMonth', {
    id: month,
    advanceCardId: earlier?.advanceCardId ?? null,
    chargingCardId: earlier?.chargingCardId ?? null,
    split: earlier?.split ?? { savings: 10000, travel: 0, debt: 0 },
    debtSplit: earlier?.debtSplit ?? [],
    investmentCents: earlier?.investmentCents ?? 0,
    goalCents: earlier?.goalCents ?? null,
    lowCents: earlier?.lowCents ?? null,
    openings: closes,
    startedAt: change.now,
    startedBy: change.actor.userId,
  })
  const isJanuary = month.endsWith('-01')
  for (const row of earlier ? rowsOf(db, householdId, earlier.id) : []) {
    if (!COPIED.has(row.kind)) continue
    change.insert('budgetRow', {
      id: randomUUID(),
      month,
      half: row.half,
      kind: row.kind,
      name: row.name,
      day: Math.min(row.day, daysInMonth(month)),
      cents: row.cents,
      increaseCents: isJanuary ? 0 : row.increaseCents,
      isReviewedMonthly: row.isReviewedMonthly,
      isToReview: row.isReviewedMonthly,
      position: row.position,
    })
  }
  // An edit "from" an earlier period stops here, so a started plan cannot change under the household.
  for (const category of db.select().from(budgetCategory).where(and(eq(budgetCategory.householdId, householdId), isNull(budgetCategory.removedAt))).all()) {
    for (const period of [`${month}-1`, `${month}-2`]) {
      const isSet = db.select().from(budgetAmount).where(and(eq(budgetAmount.householdId, householdId), eq(budgetAmount.categoryId, category.id), eq(budgetAmount.fromPeriod, period))).get()
      if (!isSet) change.insert('budgetAmount', { id: randomUUID(), categoryId: category.id, fromPeriod: period, cents: budgetFor(db, householdId, category.id, period) })
    }
  }
}
