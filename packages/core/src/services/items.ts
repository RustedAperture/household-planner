import { schema } from '@planner/database'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { statusOf } from '../domain'
import type { Reader, Row } from './change'
import { liveMarks } from './marks'

const { tripItem } = schema

export type TripItemRow = Row<'tripItem'>

export function tripItems(db: Reader, householdId: string, tripId: string): TripItemRow[] {
  return db
    .select()
    .from(tripItem)
    .where(and(eq(tripItem.householdId, householdId), eq(tripItem.tripId, tripId), isNull(tripItem.mergedInto)))
    .orderBy(asc(tripItem.position), asc(tripItem.createdAt))
    .all()
}

/** What is on the list. A ticked item stays on it even if the other person removed it, so the purchase is not lost. */
export function itemsOnList(db: Reader, householdId: string, tripId: string): TripItemRow[] {
  const marks = liveMarks(db, householdId, tripId)
  return tripItems(db, householdId, tripId).filter((i) => i.removedAt === null || statusOf(marks.get(i.id) ?? []) === 'purchased')
}
