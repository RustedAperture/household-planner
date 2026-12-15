import { schema } from '@planner/database'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { monthName } from '../../domain'
import { nextPosition, RuleError, type Change } from '../change'
import { forecastFor, liveLender, monthOf, openPlans, payableCard, planLine, rowsOf, splitProblem } from '../forecast'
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
      const lender = change.need('lender', lenderId)
      const card = change.db.select().from(paymentCard).where(and(eq(paymentCard.householdId, change.householdId), eq(paymentCard.lenderId, lenderId), isNull(paymentCard.removedAt))).get()
      if (card) throw new RuleError('needed', `${card.name} is paid back to this lender. Change that first.`)
      // Months that are over keep the share they had, so their history still adds up.
      const plan = openPlans(change.db, change.householdId, change.now).find((m) => m.debtSplit.some((d) => d.lenderId === lenderId && d.weight > 0))
      if (plan) throw new RuleError('needed', `${lender.name} has a share of extra debt payments in ${monthName(`${plan.id}-01`)}. Give it to another lender in Settle up first.`)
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
      kind: z.enum(['income', 'reimbursement', 'bill', 'saving', 'aside', 'fromPool', 'correction']),
      name,
      day: z.int().min(1).max(31),
      cents: signedCents,
      increaseCents: cents.default(0),
      isReviewedMonthly: z.boolean().optional(),
    }),
    run(change, { month, version, rowId, ...row }) {
      planToEdit(change, month, version)
      const before = change.find('budgetRow', rowId)
      if (before && (before.month !== month || before.removedAt !== null)) throw new RuleError('not-found', 'That line is no longer here.')
      const values = { ...planLine(row, before), isToReview: false }
      if (before) {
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
      redemptions: z.array(z.object({ lenderId: id, cents: cents.min(1) })).max(20).optional(),
      investmentCents: cents.optional(),
      goalCents: cents.nullable().optional(),
      lowCents: cents.nullable().optional(),
      advanceCardId: id.nullable().optional(),
      chargingCardId: id.nullable().optional(),
      openings: z.object({ general: cents.nullable(), investment: cents.nullable(), travel: cents.nullable(), pool: cents.nullable().optional() }).optional(),
    }),
    run(change, { month, version, ...patch }) {
      const plan = planToEdit(change, month, version)
      if (patch.split || patch.debtSplit) {
        const problem = splitProblem(change.db, change.householdId, patch.split ?? plan.split, patch.debtSplit ?? plan.debtSplit)
        if (problem) throw new RuleError('bad-split', problem)
      }
      // A card that stopped being usable stays until a person picks another, so it never blocks saving something else.
      if (patch.advanceCardId && patch.advanceCardId !== plan.advanceCardId) needPayable(change, patch.advanceCardId)
      if (patch.chargingCardId && patch.chargingCardId !== plan.chargingCardId) needPayable(change, patch.chargingCardId)
      if (patch.redemptions?.some((r) => !liveLender(change.db, change.householdId, r.lenderId))) throw new RuleError('not-found', 'That lender is no longer here.')
      const { openings, ...rest } = patch
      change.update('budgetMonth', month, { ...rest, ...(openings && { openings: { ...openings, pool: openings.pool !== undefined ? openings.pool : (plan.openings.pool ?? null) } }) })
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

const COPIED = new Set(['income', 'reimbursement', 'bill', 'saving', 'aside'])

function startMonth(change: Change, month: string) {
  const { db, householdId } = change
  if (monthOf(db, householdId, month)) return
  const earlier = db.select().from(budgetMonth).where(eq(budgetMonth.householdId, householdId)).all().filter((m) => m.id < month).sort((a, b) => a.id.localeCompare(b.id)).at(-1)
  // Worked out now and stored, so later edits to the earlier month never reach this one.
  const closes = earlier ? forecastFor(db, householdId, earlier.id)!.forecast.savings.closes : { general: null, investment: null, travel: null, pool: null }
  // A card or lender removed since is left for a person to replace, never carried into a new month.
  const usable = (cardId: string | null | undefined) => (cardId && payableCard(db, householdId, cardId) ? cardId : null)
  change.insert('budgetMonth', {
    id: month,
    advanceCardId: usable(earlier?.advanceCardId),
    chargingCardId: usable(earlier?.chargingCardId),
    split: earlier?.split ?? { savings: 10000, travel: 0, debt: 0 },
    debtSplit: (earlier?.debtSplit ?? []).filter((d) => d.weight > 0 && liveLender(db, householdId, d.lenderId)),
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
      day: row.day,
      cents: row.cents,
      increaseCents: isJanuary ? 0 : row.increaseCents,
      isReviewedMonthly: row.isReviewedMonthly,
      isToReview: row.isReviewedMonthly,
      position: row.position,
    })
  }
  // Each half gets its own saved amount, so an edit "from" an earlier period stops here and a started plan cannot change under the household.
  const saved = db.select().from(budgetAmount).where(eq(budgetAmount.householdId, householdId)).all()
  for (const category of db.select().from(budgetCategory).where(and(eq(budgetCategory.householdId, householdId), isNull(budgetCategory.removedAt))).all()) {
    const amounts = saved.filter((a) => a.categoryId === category.id)
    for (const half of [1, 2]) {
      const period = `${month}-${half}`
      if (amounts.some((a) => a.fromPeriod === period)) continue
      // An amount someone set to start after the copied month is their plan for this one. Otherwise each half copies the same half of that month.
      const isScheduled = amounts.some((a) => earlier && a.fromPeriod > `${earlier.id}-2` && a.fromPeriod <= period)
      const copyFrom = earlier && !isScheduled ? `${earlier.id}-${half}` : period
      change.insert('budgetAmount', { id: randomUUID(), categoryId: category.id, fromPeriod: period, cents: budgetFor(db, householdId, category.id, copyFrom) })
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

function needPayable(change: Change, cardId: string) {
  const card = change.need('paymentCard', cardId)
  if (payableCard(change.db, change.householdId, cardId)) return
  if (card.removedAt !== null) throw new RuleError('not-found', `${card.name} was removed. Choose another card.`)
  if (card.kind !== 'credit') throw new RuleError('needs-credit', `Advances and charging payments go to a credit card. Say ${card.name} is credit in Settings, Paid with, or choose another.`)
  throw new RuleError('needs-lender', `${card.name} is paid back to a lender that was removed. Choose its lender in Settings, Paid with.`)
}

/** A card that takes this or a later month's advances or charging payments has to stay a credit card until a person picks another. */
export function refuseIfPlanned(change: Change, cardId: string) {
  const plan = openPlans(change.db, change.householdId, change.now).find((m) => m.advanceCardId === cardId || m.chargingCardId === cardId)
  if (!plan) return
  const card = change.need('paymentCard', cardId)
  throw new RuleError('needed', `${card.name} takes the ${plan.advanceCardId === cardId ? 'advances' : 'charging payments'} in ${monthName(`${plan.id}-01`)}. Choose another card in that month’s set-up first.`)
}
