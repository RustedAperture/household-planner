import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, asc, desc, eq, isNull } from 'drizzle-orm'
import { findStore, foodKey, isSameFood, matchFood, type KnownStore } from '../domain'
import type { Actor, Change, Reader } from './change'
import { itemsOnList } from './items'
import { foodCategory } from './periods'
import { aliasesFor, linesOf, rawKey, type LineRow, type ReceiptRow } from './receipts'
import { foodCategories } from './stock'

const { member, pantryItem, preferredItem, receipt, receiptLine, receiptReading, recipe, store, storeAlias, tripItem } = schema

/** Photos that are not receipts yet, the newest first. */
export const openReadings = (db: Reader, householdId: string) =>
  db.select().from(receiptReading).where(and(eq(receiptReading.householdId, householdId), isNull(receiptReading.removedAt))).orderBy(asc(receiptReading.createdAt)).all().filter((r) => r.status !== 'done').reverse()

/**
 * The oldest photo nobody has read yet, in any household, and who the answer is saved for: the person
 * who sent it, or someone else who is still in the household.
 */
export function nextReading(db: Reader): { readingId: string; actor: Actor } | null {
  const [oldest] = db.select().from(receiptReading).where(and(eq(receiptReading.status, 'waiting'), isNull(receiptReading.removedAt))).orderBy(asc(receiptReading.createdAt)).limit(1).all()
  if (!oldest) return null
  const people = db.select().from(member).where(and(eq(member.householdId, oldest.householdId), isNull(member.removedAt))).all()
  const person = people.find((p) => p.userId === oldest.createdBy) ?? people[0]
  return person ? { readingId: oldest.id, actor: { householdId: oldest.householdId, userId: person.userId, memberId: person.id } } : null
}

export function findPrintedStore(db: Reader, householdId: string, headings: readonly string[]) {
  const aliases = db.select().from(storeAlias).where(and(eq(storeAlias.householdId, householdId), isNull(storeAlias.removedAt))).all()
  const stores = db.select().from(store).where(and(eq(store.householdId, householdId), isNull(store.removedAt))).all()
  return findStore(headings, stores.map((s): KnownStore => ({ id: s.id, name: s.name, printed: aliases.filter((a) => a.storeId === s.id).map((a) => a.printed) })))
}

/** A person said which store a printed name is, so the next receipt knows it. */
export function rememberStore(change: Change, printedName: string, storeId: string) {
  const printed = rawKey(printedName)
  if (!printed) return
  const known = change.db.select().from(storeAlias).where(and(eq(storeAlias.householdId, change.householdId), eq(storeAlias.printed, printed), isNull(storeAlias.removedAt))).get()
  if (known) change.update('storeAlias', known.id, { storeId })
  else change.insert('storeAlias', { id: randomUUID(), printed, storeId })
}

/** Every food name the household uses. Printed text and guesses nobody agreed with are not names. */
export function knownFoods(db: Reader, householdId: string): string[] {
  const bought = db
    .select({ name: receiptLine.name, nameFrom: receiptLine.nameFrom, isNameUnsure: receiptLine.isNameUnsure })
    .from(receiptLine)
    .innerJoin(receipt, and(eq(receipt.householdId, receiptLine.householdId), eq(receipt.id, receiptLine.receiptId)))
    .where(and(eq(receiptLine.householdId, householdId), isNull(receiptLine.removedAt), isNull(receipt.removedAt), eq(receipt.status, 'confirmed')))
    .all()
  const names = [
    ...db.select({ name: tripItem.name }).from(tripItem).where(eq(tripItem.householdId, householdId)).all().map((i) => i.name),
    ...db.select({ name: pantryItem.name }).from(pantryItem).where(eq(pantryItem.householdId, householdId)).all().map((i) => i.name),
    ...db.select({ name: preferredItem.name }).from(preferredItem).where(eq(preferredItem.householdId, householdId)).all().map((i) => i.name),
    ...bought.filter((l) => l.nameFrom !== 'none' && !l.isNameUnsure).map((l) => l.name),
    ...db.select({ recipe: recipe.recipe }).from(recipe).where(eq(recipe.householdId, householdId)).all().flatMap((r) => r.recipe.ingredients.map((i) => i.food)),
  ]
  return [...new Map(names.toReversed().map((n) => [foodKey(n), n.charAt(0).toUpperCase() + n.slice(1)])).values()].sort((a, b) => a.localeCompare(b))
}

/** The budget a new receipt from this store starts in: the one its last confirmed receipt used, if that was only one. */
export function startingCategory(db: Reader, householdId: string, storeId: string): string | undefined {
  const last = db
    .select()
    .from(receipt)
    .where(and(eq(receipt.householdId, householdId), eq(receipt.storeId, storeId), eq(receipt.status, 'confirmed'), isNull(receipt.removedAt)))
    .orderBy(desc(receipt.boughtOn), desc(receipt.confirmedAt))
    .limit(1)
    .get()
  const used = last ? [...new Set(linesOf(db, householdId, last.id).map((l) => l.categoryId ?? last.categoryId))] : []
  const only = used.length === 1 ? db.select().from(schema.budgetCategory).where(and(eq(schema.budgetCategory.householdId, householdId), eq(schema.budgetCategory.id, used[0]!), isNull(schema.budgetCategory.removedAt))).get() : undefined
  return only?.id ?? foodCategory(db, householdId)?.id
}

type Named = Pick<LineRow, 'name' | 'nameFrom' | 'isNameUnsure'>

/** Names the lines of a receipt the app read, except those a person named. On a confirmed one, only those that still ask. */
export function workOutNames(change: Change, row: ReceiptRow) {
  const { db, householdId } = change
  const isOpen = (l: LineRow) => l.nameFrom !== 'person' && (row.status === 'draft' || l.nameFrom === 'none' || l.isNameUnsure)
  const lines = linesOf(db, householdId, row.id).filter(isOpen)
  if (lines.length === 0) return
  const fixed = aliasesFor(db, householdId, row.storeId)
  const food = foodCategories(db, householdId)
  const onList = row.tripId ? itemsOnList(db, householdId, row.tripId).map((i) => i.name) : []
  const known = knownFoods(db, householdId)

  const nameFor = (line: LineRow): Named => {
    const alias = fixed.get(rawKey(line.rawText))
    if (alias) return { name: alias, nameFrom: 'fixed', isNameUnsure: false }
    const isFood = food.has(line.categoryId ?? row.categoryId)
    const same = isFood && [...onList, ...known].find((name) => isSameFood(name, line.rawText))
    if (same) return { name: same, nameFrom: 'match', isNameUnsure: false }
    const guesses = isFood ? [matchFood(line.rawText, onList), matchFood(line.rawText, known)] : []
    const best = guesses.find((g) => g?.isClear) ?? guesses.find((g) => g)
    return best ? { name: best.name, nameFrom: 'match', isNameUnsure: !best.isClear } : { name: line.rawText, nameFrom: 'none', isNameUnsure: false }
  }
  for (const line of lines) {
    const named = nameFor(line)
    change.update('receiptLine', line.id, { ...named, foodKey: foodKey(named.name) })
  }
}
