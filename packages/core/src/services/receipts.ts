import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, asc, eq, isNull, ne } from 'drizzle-orm'
import { foodKey, isSubtotalOff, lineCosts, receiptDifference, type LineCost } from '../domain'
import { findRow, RuleError, type Change, type Reader, type Row } from './change'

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

/** The items of a receipt the app read make the total, but not the printed subtotal. A person has to look once. */
export const isTaxToCheck = (db: Reader, row: ReceiptRow): boolean =>
  row.isRead && row.status === 'draft' && !row.isTaxAccepted && differenceOf(db, row) === 0 && isSubtotalOff(linesOf(db, row.householdId, row.id), { subtotalCents: row.printedSubtotalCents, discountCents: row.discountCents })

/** "name" has only its printed text, and "check" has a name that a person has not agreed with yet. */
export type Ask = 'name' | 'check' | null

/** What a line still needs from a person. Only groceries ask on receipts the app read. `food` holds the ids of the grocery budgets. */
export function askOf(line: LineRow, row: ReceiptRow, food: ReadonlySet<string>): Ask {
  if (row.isRead && !food.has(line.categoryId ?? row.categoryId)) return null
  if (row.isRead && line.nameFrom === 'none') return 'name'
  return line.isNameUnsure ? 'check' : null
}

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

/** A person said what a store's printed text means, so the next receipt knows it. */
export function rememberName(change: Change, storeId: string, printed: string, name: string) {
  const { db, householdId } = change
  const rawText = rawKey(printed)
  if (!rawText) return
  const alias = db.select().from(productAlias).where(and(eq(productAlias.householdId, householdId), eq(productAlias.storeId, storeId), eq(productAlias.rawText, rawText), isNull(productAlias.removedAt))).get()
  if (alias) change.update('productAlias', alias.id, { name })
  else change.insert('productAlias', { id: randomUUID(), storeId, rawText, name })
}

export function storeNamed(db: Reader, householdId: string, name: string) {
  const key = foodKey(name)
  return db.select().from(store).where(eq(store.householdId, householdId)).all().find((s) => foodKey(s.name) === key)
}

export const methodOf = (db: Reader, householdId: string, cardId: string | null) => (cardId ? findRow(db, householdId, 'paymentCard', cardId) : undefined)

/** New spending needs a method that is known to be debit or credit. The usual card is never assumed. */
export function requireMethod(db: Reader, householdId: string, cardId: string | null) {
  const method = methodOf(db, householdId, cardId)
  if (!method?.kind) throw new RuleError('classify-method', method ? `Say whether ${method.name} is debit or credit, or choose another.` : 'Choose how this was paid.', { cardId })
}
