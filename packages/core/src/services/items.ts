import { schema } from '@planner/database'
import { and, asc, eq, isNotNull, isNull, lte, or, sql } from 'drizzle-orm'
import { statusOf } from '../domain'
import type { Reader, Row } from './change'
import { liveMarks } from './marks'

const { tripItem, tripItemNeed, changeLog, pantryMovement, plannedDinner, tripBake } = schema

export type TripItemRow = Row<'tripItem'>

export function tripItems(db: Reader, householdId: string, tripId: string): TripItemRow[] {
  return db
    .select()
    .from(tripItem)
    .where(and(eq(tripItem.householdId, householdId), eq(tripItem.tripId, tripId), isNull(tripItem.mergedInto)))
    .orderBy(asc(tripItem.position), asc(tripItem.createdAt))
    .all()
}

/** The food a row names, and the foods it was put on the list for, which stay the same when someone renames or swaps it. */
export function foodsOf(db: Reader, item: TripItemRow): string[] {
  const { householdId, id } = item
  const needs = db.select({ food: tripItemNeed.foodKey }).from(tripItemNeed).where(and(eq(tripItemNeed.householdId, householdId), eq(tripItemNeed.tripItemId, id))).all()
  if (needs.length > 0 || !item.isFromPlan) return [...new Set([item.foodKey, ...needs.map((n) => n.food)])]
  // Something to keep on hand names no dinner, so only the history says what it was at first.
  const renamed = db
    .select({ food: changeLog.before })
    .from(changeLog)
    .where(and(eq(changeLog.householdId, householdId), eq(changeLog.entity, 'tripItem'), eq(changeLog.entityId, id), eq(changeLog.field, 'foodKey')))
    .orderBy(asc(changeLog.seq))
    .get()
  return [...new Set([item.foodKey, ...(renamed ? [renamed.food as string] : [])])]
}

export interface StandIn {
  plannedId: string
  /** The food the recipe names. */
  food: string
  /** What was bought for it, and where that is in the pantry. */
  name: string
  pantryItemId: string
}

/** Foods that someone swapped on a list and bought before the dinner was cooked or the baking baked. It uses those, and the two foods stay apart for everything else. */
export function standIns(db: Reader, householdId: string): StandIn[] {
  const swapped = () =>
    db
      .select({ plannedId: tripItemNeed.plannedDinnerId, food: tripItemNeed.foodKey, name: tripItem.name, foodKey: tripItem.foodKey, pantryItemId: pantryMovement.pantryItemId })
      .from(tripItemNeed)
      .innerJoin(tripItem, and(eq(tripItem.householdId, tripItemNeed.householdId), eq(tripItem.id, tripItemNeed.tripItemId)))
      .innerJoin(pantryMovement, and(eq(pantryMovement.householdId, tripItem.householdId), eq(pantryMovement.id, sql`'item:' || ${tripItem.id}`)))
  const forDinners = swapped()
    .innerJoin(plannedDinner, and(eq(plannedDinner.householdId, tripItemNeed.householdId), eq(plannedDinner.id, tripItemNeed.plannedDinnerId)))
    .where(and(eq(tripItemNeed.householdId, householdId), isNotNull(tripItem.swappedFrom), or(isNull(plannedDinner.cookedAt), lte(pantryMovement.at, plannedDinner.cookedAt))))
    .all()
  const forBaking = swapped()
    .innerJoin(tripBake, and(eq(tripBake.householdId, tripItemNeed.householdId), eq(tripBake.id, tripItemNeed.plannedDinnerId)))
    .where(and(eq(tripItemNeed.householdId, householdId), isNotNull(tripItem.swappedFrom), or(isNull(tripBake.bakedAt), lte(pantryMovement.at, tripBake.bakedAt))))
    .all()
  return [...forDinners, ...forBaking].filter((s) => s.foodKey !== s.food)
}

/** What is on the list. A ticked item stays on it even if the other person removed it, so the purchase is not lost. */
export function itemsOnList(db: Reader, householdId: string, tripId: string): TripItemRow[] {
  const marks = liveMarks(db, householdId, tripId)
  return tripItems(db, householdId, tripId).filter((i) => i.removedAt === null || statusOf(marks.get(i.id) ?? []) === 'purchased')
}
