import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { findStore, type KnownStore } from '../domain'
import type { Actor, Change, Reader } from './change'
import { rawKey } from './receipts'

const { member, receiptReading, store, storeAlias } = schema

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
  const stores = db.select().from(store).where(eq(store.householdId, householdId)).all()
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
