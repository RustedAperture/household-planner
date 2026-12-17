import { schema } from '@planner/database'
import { and, asc, between, eq, isNotNull, isNull } from 'drizzle-orm'
import type { Day } from '../domain'
import type { Reader, Row } from './change'
import { recipeRatings } from './recipes'

const { dinner, plannedDinner } = schema

export type DinnerRow = Row<'dinner'>
export type PlannedRow = Row<'plannedDinner'>

export function plannedBetween(db: Reader, householdId: string, first: Day, last: Day): { planned: PlannedRow; dinner: DinnerRow | null }[] {
  return db
    .select({ planned: plannedDinner, dinner })
    .from(plannedDinner)
    .leftJoin(dinner, and(eq(dinner.householdId, plannedDinner.householdId), eq(dinner.id, plannedDinner.dinnerId)))
    .where(and(eq(plannedDinner.householdId, householdId), between(plannedDinner.day, first, last), isNull(plannedDinner.removedAt)))
    .orderBy(asc(plannedDinner.day))
    .all()
}

const average = (stars: readonly number[]) => (stars.length ? Math.round(stars.reduce((a, b) => a + b, 0) / stars.length) : 0)

/** The stars given on one cooked day: an easy dinner's own, or the average of its recipes'. Null when none were given. */
export const dayRating = (p: { rating: number | null; ratings: Record<string, number> | null }) => p.rating ?? (average(Object.values(p.ratings ?? {})) || null)

/** One shared rating per dinner: the average of its recipes' stars, or for an easy dinner, of every time it was rated. */
export function ratings(db: Reader, householdId: string): Map<string, { rating: number; isFavourite: boolean }> {
  const ofRecipe = recipeRatings(db, householdId)
  const easy = Map.groupBy(
    db
      .select({ dinnerId: plannedDinner.dinnerId, rating: plannedDinner.rating })
      .from(plannedDinner)
      .where(and(eq(plannedDinner.householdId, householdId), isNotNull(plannedDinner.dinnerId), isNotNull(plannedDinner.cookedAt), isNull(plannedDinner.removedAt), isNotNull(plannedDinner.rating)))
      .all(),
    (r) => r.dinnerId!,
  )
  return new Map(
    db.select().from(dinner).where(eq(dinner.householdId, householdId)).all().map((d) => {
      const stars = d.type === 'Easy' ? (easy.get(d.id) ?? []).map((r) => r.rating!) : d.recipes.flatMap((r) => ofRecipe.get(r.recipeId) || [])
      const rating = average(stars)
      return [d.id, { rating, isFavourite: rating >= 4 }]
    }),
  )
}
