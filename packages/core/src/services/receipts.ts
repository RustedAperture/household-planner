import { schema } from '@planner/database'
import { and, asc, eq, isNull, ne } from 'drizzle-orm'
import { foodKey, lineCosts, receiptDifference, type LineCost } from '../domain'
import type { Reader, Row } from './change'

const { receipt, receiptLine, productAlias, store } = schema

export type ReceiptRow = Row<'receipt'>
export type LineRow = Row<'receiptLine'>

export function linesOf(db: Reader, householdId: string, receiptId: string): LineRow[] {
  return db
    .select()
    .from(receiptLine)
    .where(and(eq(receiptLine.householdId, householdId), eq(receiptLine.receiptId, receiptId), isNull(receiptLine.removedAt)))
    .orderBy(asc(receiptLine.position))
    .all()
}

export function costedLines(db: Reader, row: ReceiptRow): (LineRow & { cost: LineCost })[] {
  const lines = linesOf(db, row.householdId, row.id)
  const costs = lineCosts(lines, row)
  return lines.map((line, i) => ({ ...line, cost: costs[i]! }))
}

export const differenceOf = (db: Reader, row: ReceiptRow): number => receiptDifference(linesOf(db, row.householdId, row.id), row)

/** Other receipts from the same store, day and total that nobody has said are separate. */
export function duplicatesOf(db: Reader, row: ReceiptRow): ReceiptRow[] {
  return db
    .select()
    .from(receipt)
    .where(
      and(
        eq(receipt.householdId, row.householdId),
        eq(receipt.storeId, row.storeId),
        eq(receipt.boughtOn, row.boughtOn),
        eq(receipt.totalCents, row.totalCents),
        ne(receipt.id, row.id),
        isNull(receipt.removedAt),
      ),
    )
    .all()
    .filter((other) => !row.notDuplicateOf.includes(other.id) && !other.notDuplicateOf.includes(row.id))
}

/** Receipt text with spacing and case evened out, so the same product matches next time. */
export const rawKey = (text: string): string => text.trim().replace(/\s+/g, ' ').toUpperCase()

export function aliasesFor(db: Reader, householdId: string, storeId: string): Map<string, string> {
  return new Map(
    db
      .select()
      .from(productAlias)
      .where(and(eq(productAlias.householdId, householdId), eq(productAlias.storeId, storeId), isNull(productAlias.removedAt)))
      .all()
      .map((a) => [a.rawText, a.name]),
  )
}

export function storeNamed(db: Reader, householdId: string, name: string) {
  const key = foodKey(name)
  return db.select().from(store).where(eq(store.householdId, householdId)).all().find((s) => foodKey(s.name) === key)
}
