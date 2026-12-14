import { schema } from '@planner/database'
import { and, desc, eq, isNull, ne, or } from 'drizzle-orm'
import { countOf, monthDay, timesLarger, type Day } from '../domain'
import type { Reader, Row } from './change'

const { receipt, receiptLine, pricePoint, store } = schema

export interface PastPrice {
  name: string
  boughtOn: Day
  store: string | null
  storeId: string | null
  /** For one of them, or the whole line when it was sold by weight. */
  cents: number
  quantity: string
  weightGrams: number | null
  unitPriceCents: number | null
}

/** On a receipt the app read, a guess or printed text does not say what was bought. */
const hasAgreedName = or(eq(receipt.isRead, false), and(eq(receiptLine.isNameUnsure, false), ne(receiptLine.nameFrom, 'none')))

/** Real prices the household has paid, newest first. Nothing here is an estimate. */
export function pricesFor(db: Reader, householdId: string, food: string, limit = 20): PastPrice[] {
  const fromReceipts = db
    .select({ line: receiptLine, boughtOn: receipt.boughtOn, storeId: receipt.storeId, store: store.name })
    .from(receiptLine)
    .innerJoin(receipt, and(eq(receipt.householdId, receiptLine.householdId), eq(receipt.id, receiptLine.receiptId)))
    .innerJoin(store, and(eq(store.householdId, receipt.householdId), eq(store.id, receipt.storeId)))
    .where(and(eq(receiptLine.householdId, householdId), eq(receiptLine.foodKey, food), eq(receipt.status, 'confirmed'), isNull(receipt.removedAt), isNull(receiptLine.removedAt), hasAgreedName))
    .orderBy(desc(receipt.boughtOn))
    .limit(limit)
    .all()
    .map(({ line, ...r }): PastPrice => ({
      ...r,
      name: line.name,
      cents: line.weightGrams === null ? Math.round(line.cents / Math.max(1, line.count)) : line.cents,
      quantity: [line.amount, line.unit].filter(Boolean).join(' '),
      weightGrams: line.weightGrams,
      unitPriceCents: line.unitPriceCents,
    }))
  const imported = db
    .select({ point: pricePoint, store: store.name })
    .from(pricePoint)
    .leftJoin(store, and(eq(store.householdId, pricePoint.householdId), eq(store.id, pricePoint.storeId)))
    .where(and(eq(pricePoint.householdId, householdId), eq(pricePoint.foodKey, food)))
    .orderBy(desc(pricePoint.boughtOn))
    .limit(limit)
    .all()
    .map(({ point, store }): PastPrice => ({ ...point, store }))
  return [...fromReceipts, ...imported].sort((a, b) => b.boughtOn.localeCompare(a.boughtOn)).slice(0, limit)
}

/** The lowest of each other store's latest price, if one of them costs less than this item does now. Sizes that cannot be compared are left out. */
export function cheaperElsewhere(db: Reader, householdId: string, item: Pick<Row<'tripItem'>, 'foodKey' | 'storeId' | 'quotedCents' | 'priceSource' | 'amount' | 'unit'>) {
  if (item.quotedCents === null || item.storeId === null) return null
  const each = item.quotedCents / (countOf(item) ?? 1)
  const latest = new Map<string, PastPrice>()
  const prices = pricesFor(db, householdId, item.foodKey)
  for (const price of prices) {
    if (price.storeId && price.weightGrams === null && !latest.has(price.storeId)) latest.set(price.storeId, price)
  }
  // A price from a receipt is for what was bought then. A typed one is for the size on the list, or for what this store sold last.
  const isSizeOnList = item.amount !== null && countOf(item) === null
  const source = prices.find((p) => priceSource(p) === item.priceSource)
  // A source we cannot find, such as a flyer or a removed receipt, does not say what size it was for.
  if (item.priceSource !== '' && !source) return null
  const past = source ?? (isSizeOnList ? undefined : prices.find((p) => p.storeId === item.storeId))
  if (past && past.weightGrams !== null) return null
  const size = past?.quantity ?? (isSizeOnList ? `${item.amount} ${item.unit}` : '')
  const costFor = (price: PastPrice) => price.cents * (timesLarger(size, price.quantity) ?? Infinity)
  latest.delete(item.storeId)
  const best = [...latest.values()].sort((a, b) => costFor(a) - costFor(b))[0]
  return best && costFor(best) < each ? { store: best.store!, cents: best.cents, quantity: best.quantity, boughtOn: best.boughtOn } : null
}

export const priceSource = (price: PastPrice): string => `Paid ${monthDay(price.boughtOn)}${price.store ? ` at ${price.store}` : ''}`
