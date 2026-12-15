import { schema } from '@planner/database'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { daysInMonth } from '../../domain'
import { nextPosition, RuleError, type Change } from '../change'
import { forecastFor, monthOf, rowsOf } from '../forecast'
import { cents, id, month, name, signedCents } from '../inputs'
import { budgetFor } from '../periods'
import { mutation } from '../runner'

const { budgetAmount, budgetCategory, budgetMonth, paymentCard, store } = schema

/** Card and account numbers must never be stored, even by accident. */
export function refuseNumber(text: string) {
  if (/(?:\d[ -]?){12,}/.test(text)) throw new RuleError('card-number', 'Use a name, not a card or account number.')
}

export const ROLES = ['grocery', 'leisure', 'pet', 'charging'] as const

const seen = { month, version: z.int() }
const half = z.union([z.literal(1), z.literal(2)])
/** Hundredths of a percent. */
const percent = z.int().min(0).max(10000)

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

  saveBudgetRow: mutation({
    area: 'budget',
    input: z.object({
      ...seen,
      rowId: id,
      half,
      kind: z.enum(['income', 'reimbursement', 'bill', 'saving', 'correction']),
      name,
      day: z.int().min(1).max(31),
      cents: signedCents,
      increaseCents: cents.default(0),
      isReviewedMonthly: z.boolean().optional(),
    }),
    run(change, { month, version, rowId, ...row }) {
      planToEdit(change, month, version)
      if (row.cents < 0 && row.kind !== 'correction') throw new RuleError('bad-input', 'Only a bank correction can be below zero.')
      const before = change.find('budgetRow', rowId)
      const values = { ...row, increaseCents: row.kind === 'income' ? row.increaseCents : 0, isToReview: false }
      if (before) {
        if (before.month !== month || before.removedAt !== null) throw new RuleError('not-found', 'That line is no longer here.')
        change.update('budgetRow', rowId, values)
      } else change.insert('budgetRow', { id: rowId, month, position: rowsOf(change.db, change.householdId, month).length, ...values, isReviewedMonthly: row.isReviewedMonthly ?? false })
    },
  }),

  removeBudgetRow: mutation({
    area: 'budget',
    input: z.object({ ...seen, rowId: id }),
    run(change, { month, version, rowId }) {
      planToEdit(change, month, version)
      rowToEdit(change, month, rowId)
      change.update('budgetRow', rowId, { removedAt: change.now })
    },
  }),

  /** The copied amount is still right this month. */
  confirmBudgetRow: mutation({
    area: 'budget',
    input: z.object({ ...seen, rowId: id }),
    run(change, { month, version, rowId }) {
      planToEdit(change, month, version)
      rowToEdit(change, month, rowId)
      change.update('budgetRow', rowId, { isToReview: false })
    },
  }),

  /** Money a person really moved from savings back to chequing. A suggested amount alone changes nothing. */
  returnFromSavings: mutation({
    area: 'budget',
    input: z.object({ ...seen, rowId: id, half, day: z.int().min(1).max(31), cents: cents.min(1) }),
    run(change, { month, version, rowId, ...row }) {
      planToEdit(change, month, version)
      change.insert('budgetRow', { id: rowId, month, kind: 'return', name: 'Back from savings', position: rowsOf(change.db, change.householdId, month).length, ...row })
    },
  }),

  /** Anything left out stays as it is. */
  saveMonthPlan: mutation({
    area: 'budget',
    input: z.object({
      ...seen,
      split: z.object({ savings: percent, travel: percent, debt: percent }).optional(),
      debtSplit: z.array(z.object({ lenderId: id, weight: percent })).max(20).optional(),
      overageReductionCents: cents.optional(),
      investmentCents: cents.optional(),
      goalCents: cents.nullable().optional(),
      lowCents: cents.nullable().optional(),
      advanceCardId: id.nullable().optional(),
      chargingCardId: id.nullable().optional(),
      openings: z.object({ general: cents.nullable(), investment: cents.nullable(), travel: cents.nullable() }).optional(),
    }),
    run(change, { month, version, ...patch }) {
      const plan = planToEdit(change, month, version)
      const split = patch.split ?? plan.split
      const debtSplit = patch.debtSplit ?? plan.debtSplit
      const total = (values: number[]) => values.reduce((a, b) => a + b, 0)
      if (total([split.savings, split.travel, split.debt]) !== 10000) throw new RuleError('bad-split', 'Savings, travel and debt have to add up to 100%.')
      if (split.debt > 0 && total(debtSplit.map((d) => d.weight)) !== 10000) throw new RuleError('bad-split', 'The lenders have to add up to 100%.')
      if (new Set(debtSplit.map((d) => d.lenderId)).size !== debtSplit.length) throw new RuleError('bad-split', 'Give each lender one share.')
      for (const { lenderId } of debtSplit) change.need('lender', lenderId)
      for (const cardId of [patch.advanceCardId, patch.chargingCardId]) if (cardId) needCredit(change, cardId)
      change.update('budgetMonth', month, patch)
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

/** Both adults can edit a month, so a save made from an older look at it is refused and the screen loads it again. */
function planToEdit(change: Change, month: string, version: number) {
  const plan = monthOf(change.db, change.householdId, month)
  if (!plan) throw new RuleError('not-started', 'Start this month first.')
  if (plan.version !== version) throw new RuleError('changed-since', 'This month changed after you opened it. Look again.')
  bumpMonth(change, month)
  return plan
}

/** Kept out of the change history, so undo never sets it back to a number an old screen still holds. */
export function bumpMonth(change: Change, month: string) {
  const { budgetMonth: t } = schema
  change.db.update(t).set({ version: sql`${t.version} + 1` }).where(and(eq(t.householdId, change.householdId), eq(t.id, month))).run()
}

function rowToEdit(change: Change, month: string, rowId: string) {
  const row = change.need('budgetRow', rowId)
  if (row.month !== month || row.removedAt !== null) throw new RuleError('not-found', 'That line is no longer here.')
  return row
}

function needCredit(change: Change, cardId: string) {
  const card = change.need('paymentCard', cardId)
  if (card.kind !== 'credit') throw new RuleError('needs-credit', `Advances and charging payments go to a credit card. Say ${card.name} is credit in Settings, Paid with, or choose another.`)
}
