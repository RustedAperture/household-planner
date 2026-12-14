import { schema } from '@planner/database'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { budgetShares, shiftPeriod, type PeriodKey } from '../domain'
import type { Reader } from './change'
import { budgetFor } from './periods'
import { costedLines } from './receipts'

const { receipt, store } = schema

export const receiptsWhere = (db: Reader, householdId: string, status: 'draft' | 'confirmed') =>
  db.select().from(receipt).where(and(eq(receipt.householdId, householdId), eq(receipt.status, status), isNull(receipt.removedAt))).orderBy(desc(receipt.boughtOn), desc(receipt.createdAt)).all()

/** Confirmed spending that counts in one pay period, including later shares of split costs. */
export function spending(db: Reader, householdId: string, period: PeriodKey) {
  const stores = new Map(db.select().from(store).where(eq(store.householdId, householdId)).all().map((s) => [s.id, s.name]))
  const shares: { categoryId: string; store: string; receiptId: string; cents: number; note: string; split: { name: string; share: number; of: number } | null }[] = []
  for (const row of receiptsWhere(db, householdId, 'confirmed')) {
    if (row.period > period) continue
    for (const line of costedLines(db, row)) {
      for (const share of budgetShares(line.cost.totalCents, row.period, line.splitPeriods)) {
        if (share.period !== period) continue
        shares.push({
          categoryId: line.categoryId ?? row.categoryId,
          store: stores.get(row.storeId)!,
          receiptId: row.id,
          cents: share.cents,
          note: line.budgetNote,
          split: line.splitPeriods > 1 ? { name: line.name, share: share.share, of: line.splitPeriods } : null,
        })
      }
    }
  }
  return shares
}

export interface Allowance {
  /** What can be spent in this pay period. Null means the category has no budget then. */
  limitCents: number | null
  /** The part of the limit that comes from the month's first half. Below zero when that half went over. */
  carriedCents: number
  /** Both halves of the month together. Null while a half was spent in without a budget, as there is nothing to compare that with. */
  monthLimitCents: number | null
  monthLeftCents: number | null
}

const spentOn = (shares: ReturnType<typeof spending>, categoryId: string) => shares.reduce((sum, s) => sum + (s.categoryId === categoryId ? s.cents : 0), 0)

/** What the first half of a month leaves is there for the second half. A new month starts fresh. */
export function allowances(db: Reader, householdId: string, period: PeriodKey): (categoryId: string) => Allowance {
  const isSecondHalf = period.endsWith('-2')
  const first = isSecondHalf ? shiftPeriod(period, -1) : period
  const second = shiftPeriod(first, 1)
  const [inFirst, inSecond] = [spending(db, householdId, first), spending(db, householdId, second)]
  return (categoryId) => {
    const [firstCents, secondCents] = [budgetFor(db, householdId, categoryId, first), budgetFor(db, householdId, categoryId, second)]
    const [firstSpent, secondSpent] = [spentOn(inFirst, categoryId), spentOn(inSecond, categoryId)]
    const isComparable = (firstCents !== null || firstSpent === 0) && (secondCents !== null || secondSpent === 0) && (firstCents !== null || secondCents !== null)
    const monthLimitCents = isComparable ? (firstCents ?? 0) + (secondCents ?? 0) : null
    const month = { monthLimitCents, monthLeftCents: monthLimitCents === null ? null : monthLimitCents - firstSpent - secondSpent }
    if (!isSecondHalf || secondCents === null) return { limitCents: isSecondHalf ? null : firstCents, carriedCents: 0, ...month }
    const carriedCents = firstCents === null ? 0 : firstCents - firstSpent
    return { limitCents: secondCents + carriedCents, carriedCents, ...month }
  }
}

/** The most a shopping trip can cost. Nothing is left when the first half used up the whole month. */
export function tripBudget(db: Reader, householdId: string, categoryId: string, period: PeriodKey): number | null {
  const { limitCents } = allowances(db, householdId, period)(categoryId)
  return limitCents === null ? null : Math.max(0, limitCents)
}
