import { schema } from '@planner/database'
import { and, eq, isNull } from 'drizzle-orm'
import { dayIn, Periods, type Day, type PeriodKey } from '../domain'
import type { Reader } from './change'

export function householdOf(db: Reader, householdId: string) {
  return db.select().from(schema.household).where(eq(schema.household.id, householdId)).get()!
}

export const today = (db: Reader, householdId: string, now = Date.now()): Day => dayIn(householdOf(db, householdId).timeZone, now)

export function loadPeriods(db: Reader, householdId: string): Periods {
  const home = householdOf(db, householdId)
  const { payPeriodStart } = schema
  const starts = db.select().from(payPeriodStart).where(eq(payPeriodStart.householdId, householdId)).all()
  return new Periods(
    { firstDay: home.firstPeriodDay, secondDay: home.secondPeriodDay },
    starts.map((s) => ({ key: s.id, startsOn: s.startsOn, source: s.source === 'usual' ? 'manual' : s.source })),
  )
}

/** The amount set for this period, or the latest one before it. Null means the category has no budget. */
export function budgetFor(db: Reader, householdId: string, categoryId: string, period: PeriodKey): number | null {
  const { budgetAmount } = schema
  const amounts = db
    .select()
    .from(budgetAmount)
    .where(and(eq(budgetAmount.householdId, householdId), eq(budgetAmount.categoryId, categoryId)))
    .all()
  return amounts.filter((a) => a.fromPeriod <= period).sort((a, b) => b.fromPeriod.localeCompare(a.fromPeriod))[0]?.cents ?? null
}

export function foodCategory(db: Reader, householdId: string) {
  const { budgetCategory } = schema
  return db
    .select()
    .from(budgetCategory)
    .where(and(eq(budgetCategory.householdId, householdId), eq(budgetCategory.isFood, true), isNull(budgetCategory.removedAt)))
    .orderBy(budgetCategory.position)
    .get()
}
