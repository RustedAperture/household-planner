import { schema } from '@planner/database'
import { and, eq, inArray } from 'drizzle-orm'
import { isCleared, type Mark } from '../domain'
import type { Change, Reader } from './change'

const { itemMark, markRemoval, tripItem, changeLog } = schema

/** Someone can type an item in, or swap one, just before they tick the first one. That was already part of shopping. */
const TYPED_JUST_BEFORE = 10 * 60_000

type StoredMark = typeof itemMark.$inferSelect & { tripId: string; mergedInto: string | null }

function allMarks(db: Reader, householdId: string, tripId: string) {
  const marks: StoredMark[] = db
    .select({ mark: itemMark, mergedInto: tripItem.mergedInto })
    .from(itemMark)
    .innerJoin(tripItem, and(eq(tripItem.householdId, itemMark.householdId), eq(tripItem.id, itemMark.tripItemId)))
    .where(and(eq(itemMark.householdId, householdId), eq(tripItem.tripId, tripId)))
    .all()
    .map(({ mark, mergedInto }) => ({ ...mark, tripId, mergedInto }))
  const removals = marks.length
    ? db.select().from(markRemoval).where(and(eq(markRemoval.householdId, householdId), inArray(markRemoval.markId, marks.map((m) => m.id)), eq(markRemoval.isUndone, false))).all()
    : []
  return { marks, removals }
}

/** The marks that still count, by list item. A merged item's marks belong to the item it was merged into. */
export function liveMarks(db: Reader, householdId: string, tripId: string): Map<string, Mark[]> {
  const { marks, removals } = allMarks(db, householdId, tripId)
  const removed = new Set(removals.map((r) => r.markId))
  const live = new Map<string, Mark[]>()
  for (const mark of marks) {
    if (mark.isUndone || removed.has(mark.id)) continue
    const itemId = mark.mergedInto ?? mark.tripItemId
    live.set(itemId, [...(live.get(itemId) ?? []), { id: mark.id, kind: mark.kind, userId: mark.userId, at: mark.at }])
  }
  return live
}

/**
 * The list as it was when shopping started, or null if it has not. It starts with the first tick or
 * skip that was not taken back. An item added to an older list just before that is already an extra,
 * but a price typed then still counts. It depends only on what happened, not on which phone synced first.
 */
export function originalPlan(db: Reader, householdId: string, tripId: string): (typeof tripItem.$inferSelect)[] | null {
  const { marks, removals } = allMarks(db, householdId, tripId)
  const takenBack = new Set(removals.filter((r) => !r.isReplaced).map((r) => r.markId))
  const times = marks.filter((m) => !m.isUndone && !takenBack.has(m.id)).map((m) => m.at)
  if (times.length === 0) return null
  const first = Math.min(...times)
  const items = db.select().from(tripItem).where(and(eq(tripItem.householdId, householdId), eq(tripItem.tripId, tripId))).all()
  const isRecent = (i: { createdAt: number }) => i.createdAt >= first - TYPED_JUST_BEFORE
  // A list written right before the shop is the plan itself, not a set of extras.
  if (items.every(isRecent)) return itemsBefore(db, householdId, tripId, first)
  // One removed later was still there when shopping started, so it keeps its place in the history.
  const typed = items.filter((i) => !i.isFromPlan && (i.removedAt === null || i.removedAt >= first) && i.createdAt <= first && isRecent(i))
  const start = Math.min(first, ...typed.map((i) => i.createdAt))
  return itemsBefore(db, householdId, tripId, first).filter((i) => i.createdAt < start)
}

/** Someone may delete a trip while another phone is shopping with no signal. A purchase brings the trip back. */
export function keepTrip(change: Change, tripId: string) {
  if (change.need('trip', tripId).removedAt !== null && !change.actor.agentId) change.update('trip', tripId, { removedAt: null })
}

export function changeMarks(change: Change, name: 'tickItem' | 'clearItem' | 'skipItem', itemId: string, seen: readonly string[]) {
  const { db, householdId, actor, mutationId, at } = change
  const item = change.need('tripItem', itemId)
  const target = item.mergedInto ?? itemId
  if (name !== 'clearItem') keepTrip(change, item.tripId)
  // Marks that are already gone count too: if both people put an item back, one undo must not bring it back.
  for (const mark of allMarks(db, householdId, item.tripId).marks.filter((m) => (m.mergedInto ?? m.tripItemId) === target)) {
    if (!isCleared(name, mark, seen)) continue
    db.insert(markRemoval).values({ householdId, markId: mark.id, mutationId, userId: actor.userId, isReplaced: name !== 'clearItem', at }).run()
  }
  if (name !== 'clearItem') {
    db.insert(itemMark).values({ householdId, id: mutationId, tripItemId: target, kind: name === 'tickItem' ? 'purchased' : 'skipped', userId: actor.userId, at }).run()
  }
  return target
}

/** Who else acted on this item after a change was saved, if anyone. */
function othersSince(change: Change, itemId: string, since: number): string | null {
  const { db, householdId, actor } = change
  const item = change.need('tripItem', itemId)
  const { marks, removals } = allMarks(db, householdId, item.tripId)
  const mine = marks.filter((m) => (m.mergedInto ?? m.tripItemId) === itemId)
  const order = new Map(db.select({ id: schema.mutationLog.id, rev: schema.mutationLog.rev }).from(schema.mutationLog).where(eq(schema.mutationLog.householdId, householdId)).all().map((m) => [m.id, m.rev]))
  const acts = [
    ...mine.filter((m) => !m.isUndone).map((m) => ({ userId: m.userId, rev: order.get(m.id) ?? 0 })),
    ...removals.filter((r) => mine.some((m) => m.id === r.markId)).map((r) => ({ userId: r.userId, rev: order.get(r.mutationId) ?? 0 })),
  ]
  return acts.find((a) => a.userId !== actor.userId && a.rev > since)?.userId ?? null
}

/**
 * Takes back one person's own tick, untick or skip. Their own mark always goes. What it had removed
 * comes back only if nobody else has touched the item since.
 */
export function undoMarks(change: Change, target: { id: string; rev: number }): { itemId: string; changedBy: string | null } | null {
  const { db, householdId } = change
  const added = db.select().from(itemMark).where(and(eq(itemMark.householdId, householdId), eq(itemMark.id, target.id))).get()
  const removed = db.select().from(markRemoval).where(and(eq(markRemoval.householdId, householdId), eq(markRemoval.mutationId, target.id))).all()
  if (!added && removed.length === 0) return null

  const markId = added?.id ?? removed[0]!.markId
  const onItem = db.select().from(itemMark).where(and(eq(itemMark.householdId, householdId), eq(itemMark.id, markId))).get()!
  const itemId = change.need('tripItem', onItem.tripItemId).mergedInto ?? onItem.tripItemId
  const changedBy = othersSince(change, itemId, target.rev)

  if (added) db.update(itemMark).set({ isUndone: true }).where(and(eq(itemMark.householdId, householdId), eq(itemMark.id, added.id))).run()
  if (!changedBy) {
    db.update(markRemoval).set({ isUndone: true }).where(and(eq(markRemoval.householdId, householdId), eq(markRemoval.mutationId, target.id))).run()
  }
  return { itemId, changedBy }
}

/** List items as they were just before a moment, rebuilt from every change made to them. */
function itemsBefore(db: Reader, householdId: string, tripId: string, moment: number): (typeof tripItem.$inferSelect)[] {
  const ids = db.select({ id: tripItem.id }).from(tripItem).where(and(eq(tripItem.householdId, householdId), eq(tripItem.tripId, tripId))).all().map((i) => i.id)
  if (ids.length === 0) return []
  const changes = db
    .select()
    .from(changeLog)
    .where(and(eq(changeLog.householdId, householdId), eq(changeLog.entity, 'tripItem'), inArray(changeLog.entityId, ids)))
    .orderBy(changeLog.seq)
    .all()
  // From such a swap on, everything about the item is about what replaced it.
  const merges = new Set(changes.filter((c) => c.field === 'mergedInto').map((c) => c.mutationId))
  const swaps = new Set(changes.filter((c) => c.field === 'swappedFrom' && c.after !== null && !merges.has(c.mutationId) && c.at >= moment - TYPED_JUST_BEFORE).map((c) => c.mutationId))
  const swapped = new Set<string>()
  const rows = new Map<string, Record<string, unknown>>()
  for (const c of changes) {
    if (c.at >= moment || swapped.has(c.entityId)) continue
    if (swaps.has(c.mutationId)) {
      swapped.add(c.entityId)
      continue
    }
    if (c.field === '*') rows.set(c.entityId, { ...(c.after as object) })
    else if (rows.has(c.entityId)) rows.get(c.entityId)![c.field] = c.after
  }
  return ([...rows.values()] as (typeof tripItem.$inferSelect)[]).filter((i) => i.removedAt === null && i.mergedInto === null)
}
