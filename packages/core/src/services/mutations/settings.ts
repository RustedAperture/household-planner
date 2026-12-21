import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { foodKey, formatMoney, longDate, Periods, WEEK } from '../../domain'
import { nextPosition, RuleError, type Change } from '../change'
import { cents, day, department, id, name, note, periodKey } from '../inputs'
import { departmentsOf, hiddenDepartments } from '../departments'
import { householdOf, loadPeriods } from '../periods'
import { mutation } from '../runner'
import { refuseIfPlanned, refuseNumber } from './budget'

const { budgetAmount, payPeriodStart, paymentCard, receipt, preferredItem, store } = schema

export const THEMES = ['Green', 'Teal', 'Blue', 'Purple', 'Pink', 'Grey'] as const
export const MODES = ['Match phone', 'Light', 'Dark'] as const
/** Where Home's 14 days start. Shopping day makes each page one trip. */
export const WEEK_STARTS = ['Shopping day', 'Sunday', 'Monday'] as const

export const householdServings = z.int().min(1).max(50)

export function setHouseholdServings(change: Change, servings: number) {
  const { db, householdId } = change
  const before = householdOf(db, householdId).usualServings
  const { pantryItem, plannedDinner } = schema
  for (const item of db.select({ id: pantryItem.id }).from(pantryItem).where(and(
    eq(pantryItem.householdId, householdId), isNull(pantryItem.mealSize), isNull(pantryItem.recipeId), isNull(pantryItem.removedAt),
  )).all()) change.update('pantryItem', item.id, { mealSize: before ?? servings })
  for (const meal of db.select({ id: plannedDinner.id }).from(plannedDinner).where(and(
    eq(plannedDinner.householdId, householdId), isNull(plannedDinner.mealSize), isNull(plannedDinner.cookedAt), isNull(plannedDinner.removedAt),
  )).all()) change.update('plannedDinner', meal.id, { mealSize: before ?? servings })
  change.update('household', householdId, { usualServings: servings })
}

/**
 * Checks new period dates against the receipts already entered. If any would move, the person sees
 * exactly which ones first, and their answer only counts for those.
 */
function moveReceipts(change: Change, periods: Periods, agreed: readonly string[]) {
  const { db, householdId } = change
  const moving = db
    .select()
    .from(receipt)
    .where(and(eq(receipt.householdId, householdId), isNull(receipt.removedAt), eq(receipt.isPeriodChosen, false)))
    .all()
    .map((r) => ({ row: r, to: periods.containing(r.boughtOn) }))
    .filter((m) => m.to !== m.row.period)
  const isAgreed = moving.length === agreed.length && moving.every((m) => agreed.includes(m.row.id))
  if (moving.length > 0 && !isAgreed) {
    throw new RuleError('receipts-move', 'Some receipts would move to another pay period.', {
      receipts: moving.map(({ row, to }) => ({
        id: row.id,
        title: `${change.need('store', row.storeId).name}, ${longDate(row.boughtOn)}`,
        total: formatMoney(row.totalCents),
        from: periods.get(row.period).label,
        to: periods.get(to).label,
      })),
    })
  }
  for (const { row, to } of moving) change.update('receipt', row.id, { period: to })
}

const storedStarts = (change: Change) => change.db.select().from(payPeriodStart).where(eq(payPeriodStart.householdId, change.householdId)).all()

export const settingsMutations = {
  setHouseholdName: mutation({
    area: 'settings',
    input: z.object({ name }),
    run: (change, input) => change.update('household', change.householdId, { name: input.name }),
  }),

  /** New amounts count from the chosen pay period, so past periods do not change. */
  setBudgets: mutation({
    area: 'budget',
    input: z.object({ fromPeriod: periodKey, amounts: z.array(z.object({ categoryId: id, cents: cents.nullable() })).max(40) }),
    run(change, { fromPeriod, amounts }) {
      const { db, householdId } = change
      for (const { categoryId, cents: value } of amounts) {
        change.need('budgetCategory', categoryId)
        const same = db.select().from(budgetAmount).where(and(eq(budgetAmount.householdId, householdId), eq(budgetAmount.categoryId, categoryId), eq(budgetAmount.fromPeriod, fromPeriod))).get()
        if (same) change.update('budgetAmount', same.id, { cents: value })
        else change.insert('budgetAmount', { id: randomUUID(), categoryId, fromPeriod, cents: value })
      }
    },
  }),

  addBudget: mutation({
    area: 'budget',
    input: z.object({ categoryId: id, name, cents: cents.nullable(), fromPeriod: periodKey }),
    run(change, input) {
      const { db, householdId } = change
      const same = db.select().from(schema.budgetCategory).where(and(eq(schema.budgetCategory.householdId, householdId), isNull(schema.budgetCategory.removedAt))).all().find((c) => foodKey(c.name) === foodKey(input.name))
      if (same) throw new RuleError('exists', `There is already a ${same.name} budget.`)
      change.insert('budgetCategory', { id: input.categoryId, name: input.name, position: nextPosition(db, householdId, 'budgetCategory') })
      if (input.cents !== null) change.insert('budgetAmount', { id: randomUUID(), categoryId: input.categoryId, fromPeriod: input.fromPeriod, cents: input.cents })
    },
  }),

  removeBudget: mutation({
    area: 'budget',
    input: z.object({ categoryId: id }),
    run(change, { categoryId }) {
      if (change.need('budgetCategory', categoryId).isFood) throw new RuleError('needed', 'The grocery budget is used by shopping trips, so it has to stay.')
      change.update('budgetCategory', categoryId, { removedAt: change.now })
    },
  }),

  /** When periods usually start. Periods that already have receipts or their own date keep it. */
  setUsualPeriods: mutation({
    area: 'budget',
    input: z.object({ firstDay: z.int().min(1).max(14), secondDay: z.int().min(2).max(28), moving: z.array(id).default([]) }),
    run(change, input) {
      if (input.secondDay <= input.firstDay) throw new RuleError('bad-dates', 'The second start has to be later in the month than the first.')
      change.update('household', change.householdId, { firstPeriodDay: input.firstDay, secondPeriodDay: input.secondDay })
      const next = loadPeriods(change.db, change.householdId)
      for (const start of storedStarts(change)) {
        if (!next.canStartOn(start.id, start.startsOn)) throw new RuleError('bad-dates', `${next.get(start.id).label} starts on ${longDate(start.startsOn)}, which does not fit those days. Change that date first.`)
      }
      moveReceipts(change, next, input.moving)
    },
  }),

  setPeriodStarts: mutation({
    area: 'budget',
    input: z.object({ starts: z.array(z.object({ period: periodKey, startsOn: day })).min(1).max(12), moving: z.array(id).default([]) }),
    run(change, { starts, moving }) {
      const { db, householdId } = change
      const before = loadPeriods(db, householdId)
      for (const { period, startsOn } of starts) {
        if (before.startOf(period) === startsOn) continue
        const row = storedStarts(change).find((s) => s.id === period)
        if (row) change.update('payPeriodStart', period, { startsOn })
        else change.insert('payPeriodStart', { id: period, startsOn })
      }
      const after = loadPeriods(db, householdId)
      for (const { period, startsOn } of starts) {
        if (!after.canStartOn(period, startsOn)) throw new RuleError('bad-dates', `${after.get(period).label} has to start after the one before it and before the next one.`)
      }
      moveReceipts(change, after, moving)
    },
  }),

  saveCard: mutation({
    area: 'budget',
    /** kind and lenderId left out keep what the method had. */
    input: z.object({ cardId: id, name, isUsual: z.boolean().default(false), kind: z.enum(['debit', 'credit']).nullable().optional(), lenderId: id.nullable().optional() }),
    run(change, input) {
      const { db, householdId } = change
      refuseNumber(input.name)
      const before = change.find('paymentCard', input.cardId)
      const kind = input.kind !== undefined ? input.kind : (before?.kind ?? null)
      const lenderId = kind === 'credit' ? (input.lenderId !== undefined ? input.lenderId : (before?.lenderId ?? null)) : null
      if (kind === 'credit' && !lenderId) throw new RuleError('needs-lender', 'Choose who a credit card is paid back to.')
      if (lenderId && change.need('lender', lenderId).removedAt !== null) throw new RuleError('not-found', 'That lender was removed.')
      if (before?.kind === 'credit' && kind !== 'credit') refuseIfPlanned(change, input.cardId)
      if (before) change.update('paymentCard', input.cardId, { name: input.name, kind, lenderId })
      else change.insert('paymentCard', { id: input.cardId, name: input.name, kind, lenderId, position: nextPosition(db, householdId, 'paymentCard') })
      const cards = db.select().from(paymentCard).where(and(eq(paymentCard.householdId, householdId), isNull(paymentCard.removedAt))).all()
      const isUsual = input.isUsual || cards.length === 1
      if (isUsual) for (const card of cards) change.update('paymentCard', card.id, { isUsual: card.id === input.cardId })
    },
  }),

  removeCard: mutation({
    area: 'budget',
    input: z.object({ cardId: id }),
    run(change, { cardId }) {
      refuseIfPlanned(change, cardId)
      change.update('paymentCard', cardId, { removedAt: change.now, isUsual: false })
    },
  }),

  savePreferredItem: mutation({
    area: 'settings',
    input: z.object({
      preferredItemId: id,
      name,
      prefer: z.array(name).max(30).default([]),
      avoid: z.array(name).max(30).default([]),
      isOnlyPreferred: z.boolean().default(false),
      keepOnHand: z.int().min(0).max(50).default(0),
    }),
    run(change, { preferredItemId, ...input }) {
      const row = change.find('preferredItem', preferredItemId)
      const same = change.db.select().from(preferredItem).where(and(eq(preferredItem.householdId, change.householdId), eq(preferredItem.foodKey, foodKey(input.name)), isNull(preferredItem.removedAt))).get()
      if (same && same.id !== preferredItemId) throw new RuleError('exists', `${same.name} is already in the list.`)
      if (row) change.update('preferredItem', preferredItemId, { ...input, foodKey: foodKey(input.name) })
      else change.insert('preferredItem', { id: preferredItemId, ...input, foodKey: foodKey(input.name) })
    },
  }),

  removePreferredItem: mutation({
    area: 'settings',
    input: z.object({ preferredItemId: id }),
    run(change, { preferredItemId }) {
      const recipe = change.db.select().from(schema.recipe).where(and(eq(schema.recipe.householdId, change.householdId), eq(schema.recipe.preferredItemId, preferredItemId), isNull(schema.recipe.removedAt))).get()
      if (recipe) throw new RuleError('needed', `${recipe.name} tracks this item. Turn off stock tracking on the recipe first.`)
      const isUsed = change.db.select().from(schema.dinner).where(and(eq(schema.dinner.householdId, change.householdId), eq(schema.dinner.preferredItemId, preferredItemId), isNull(schema.dinner.removedAt))).get()
      if (isUsed) throw new RuleError('needed', `The easy dinner ${isUsed.name} uses this. Remove the dinner first.`)
      change.update('preferredItem', preferredItemId, { removedAt: change.now })
    },
  }),

  saveStore: mutation({
    area: 'settings',
    input: z.object({ storeId: id, name, bestFor: z.string().trim().max(200).default(''), loyalty: z.string().trim().max(60).default('') }),
    run(change, { storeId, ...input }) {
      const { db, householdId } = change
      const same = db.select().from(store).where(eq(store.householdId, householdId)).all().find((s) => foodKey(s.name) === foodKey(input.name) && s.id !== storeId)
      if (same?.removedAt === null && same.isPreferred) throw new RuleError('exists', `${same.name} is already in the list.`)
      // A store first seen on a receipt becomes a preferred one, so its receipts stay with it.
      const target = same?.id ?? storeId
      if (change.find('store', target)) change.update('store', target, { ...input, isPreferred: true, removedAt: null })
      else change.insert('store', { id: target, ...input, position: nextPosition(db, householdId, 'store') })
    },
  }),

  removeStore: mutation({
    area: 'settings',
    input: z.object({ storeId: id }),
    run: (change, { storeId }) => change.update('store', storeId, { removedAt: change.now }),
  }),

  setHouseholdServings: mutation({
    area: 'settings',
    input: z.object({ servings: householdServings }),
    run: (change, { servings }) => setHouseholdServings(change, servings),
  }),

  setWeeklyPlan: mutation({
    area: 'settings',
    input: z.object({
      dinnersPerWeek: z.object({ Protein: z.int().min(0).max(7), 'Vegetarian protein': z.int().min(0).max(7), Vegetarian: z.int().min(0).max(7), Carb: z.int().min(0).max(7) }),
      gymDays: z.array(z.enum(WEEK as unknown as [string, ...string[]])).max(7),
      favouriteSources: z.array(name).max(100),
      dinnerTime: z.int().min(0).max(1439).optional(),
      usualServings: householdServings.optional(),
    }),
    run(change, { usualServings, ...input }) {
      if (Object.values(input.dinnersPerWeek).reduce((a, b) => a + b, 0) > 7) throw new RuleError('too-many', 'A week has seven dinners.')
      change.update('household', change.householdId, input)
      if (usualServings !== undefined) setHouseholdServings(change, usualServings)
    },
  }),

  /** The whole list in order. One that is left out is hidden, and its items show under Other. isFood is only for one being added. */
  setDepartments: mutation({
    area: 'settings',
    input: z.object({ departments: z.array(z.object({ name: department, isFood: z.boolean().optional() })).max(40) }),
    run(change, input) {
      const { db, householdId } = change
      // "frozen" typed again is the Frozen that was taken out, with its items.
      const known = [...departmentsOf(db, householdId), ...hiddenDepartments(db, householdId)]
      const all = input.departments.map((d) => ({ ...d, name: known.find((k) => k.toLowerCase() === d.name.toLowerCase()) ?? d.name }))
      const names = all.map((d) => d.name)
      if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) throw new RuleError('bad-input', 'Name each department once.')
      if (!names.includes('Other')) throw new RuleError('bad-input', 'Other has to stay, for what fits nowhere else.')
      const asked = new Map(all.map((d) => [d.name, d.isFood]))
      const before = householdOf(db, householdId).nonFoodDepartments
      const nonFoodDepartments = [...before.filter((n) => asked.get(n) !== true), ...names.filter((n) => asked.get(n) === false && !before.includes(n))]
      change.update('household', householdId, { departmentOrder: names, nonFoodDepartments })
    },
  }),

  setAgentNote: mutation({
    area: 'settings',
    input: z.object({ note }),
    run: (change, input) => change.update('household', change.householdId, { agentNote: input.note }),
  }),

  setAgentAccess: mutation({
    area: 'permissions',
    input: z.object({ access: z.object({ dinners: z.boolean(), shopping: z.boolean(), receipts: z.boolean(), pantry: z.boolean(), settings: z.boolean() }) }),
    run: (change, input) => change.update('household', change.householdId, { agentAccess: input.access }),
  }),

  setAppearance: mutation({
    area: 'personal',
    input: z.object({ theme: z.union([z.enum(THEMES), z.string().regex(/^#[0-9a-f]{6}$/)]), mode: z.enum(MODES) }),
    run: (change, input) => change.update('member', change.actor.memberId, input),
  }),

  setWeekStart: mutation({
    area: 'personal',
    input: z.object({ weekStart: z.enum(WEEK_STARTS) }),
    run: (change, input) => change.update('member', change.actor.memberId, input),
  }),
}
