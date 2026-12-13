import { isCountable, parseAmount } from './amounts'
import { foodKey, foodWords, isSameShelf } from './food'
import { allocate, splitEqually, type Cents } from './money'
import { shiftPeriod, type PeriodKey } from './periods'

export type LineKind = 'planned' | 'substitution' | 'stock-up' | 'unplanned'

export interface LineMoney {
  cents: Cents
  isTaxed: boolean
}

export interface LineCost {
  /** After its share of a discount on the whole receipt. */
  cents: Cents
  taxCents: Cents
  totalCents: Cents
}

/** Shares receipt-wide tax and discount over the lines, so they add up to the receipt to the cent. */
export function lineCosts(lines: readonly LineMoney[], receipt: { taxCents: Cents; discountCents: Cents }): LineCost[] {
  const discounts = allocate(receipt.discountCents, lines.map((l) => Math.max(0, l.cents)))
  const cents = lines.map((l, i) => l.cents - discounts[i]!)
  const isAnyTaxed = lines.some((l) => l.isTaxed)
  const taxes = allocate(receipt.taxCents, lines.map((l, i) => (l.isTaxed || !isAnyTaxed ? Math.max(0, cents[i]!) : 0)))
  return lines.map((_, i) => ({ cents: cents[i]!, taxCents: taxes[i]!, totalCents: cents[i]! + taxes[i]! }))
}

/** How far the lines are from the receipt's own total. Zero means the receipt adds up. */
export function receiptDifference(lines: readonly LineMoney[], receipt: { totalCents: Cents; taxCents: Cents; discountCents: Cents }): Cents {
  return receipt.totalCents - (lines.reduce((sum, l) => sum + l.cents, 0) - receipt.discountCents + receipt.taxCents)
}

/** A split changes which pay periods a cost counts in. The receipt and the trip keep the full cost. */
export function budgetShares(totalCents: Cents, period: PeriodKey, splitPeriods: number): { period: PeriodKey; cents: Cents; share: number }[] {
  return splitEqually(totalCents, splitPeriods).map((cents, i) => ({ period: shiftPeriod(period, i), cents, share: i + 1 }))
}

export interface PlannedItem {
  id: string
  name: string
  amount: number | null
  unit: string
  storeId: string | null
}

export interface BoughtLine {
  name: string
  count: number
  amount: number | null
  unit: string
}

/** The list item a line most likely bought. Anything less than a clear match is left for a person. */
export function suggestMatch(line: BoughtLine, storeId: string, items: readonly PlannedItem[]): PlannedItem | null {
  const food = foodKey(line.name)
  const atStore = (found: PlannedItem[]) => found.find((i) => i.storeId === storeId) ?? (found.length === 1 ? found[0]! : null)
  const exact = items.filter((i) => foodKey(i.name) === food)
  if (exact.length > 0) return atStore(exact) ?? exact[0]!
  const words = foodWords(line.name)
  const contains = (all: string[], some: string[]) => some.length > 0 && some.every((w) => all.includes(w))
  return atStore(
    items.filter((i) => {
      const other = foodWords(i.name)
      return (contains(words, other) || contains(other, words)) && isSameShelf(line.name, i.name)
    }),
  )
}

const BASE_UNITS: Record<string, [string, number]> = { g: ['g', 1], kg: ['g', 1000], mL: ['mL', 1], L: ['mL', 1000] }

/** 3 L instead of 500 mL is a stock-up: a bigger size of one planned thing, not extra things. */
export function suggestKind(line: BoughtLine, item: PlannedItem | null): LineKind {
  if (!item) return 'unplanned'
  const [bought, planned] = [BASE_UNITS[line.unit], BASE_UNITS[item.unit]]
  if (bought && planned && bought[0] === planned[0] && line.amount && item.amount) {
    if (line.amount * bought[1] * line.count >= 2 * item.amount * planned[1]) return 'stock-up'
  }
  return 'planned'
}

/** How much more one size is than another, such as 2 for "1 kg" and "500 g". Null when they cannot be compared. */
export function timesLarger(size: string, than: string): number | null {
  if (size === than) return 1
  const [a, b] = [parseAmount(size), parseAmount(than)]
  const [x, y] = [BASE_UNITS[a.unit], BASE_UNITS[b.unit]]
  return x && y && x[0] === y[0] && a.amount && b.amount ? (a.amount * x[1]) / (b.amount * y[1]) : null
}

export const countOf = (item: Pick<PlannedItem, 'amount' | 'unit'>): number | null => (isCountable(item.unit) ? (item.amount ?? 1) : null)
