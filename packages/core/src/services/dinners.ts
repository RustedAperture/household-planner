import { schema } from '@planner/database'
import { and, asc, between, desc, eq, isNotNull, isNull } from 'drizzle-orm'
import { recipeForDay, scaleIngredients, type Day, type DayChange, type DinnerToCook, type Recipe } from '../domain'
import type { Reader, Row } from './change'

const { dinner, plannedDinner } = schema

export type DinnerRow = Row<'dinner'>
export type PlannedRow = Row<'plannedDinner'>

/** What will be cooked on one day: the dinner, that day's changes, and the day's number of servings. */
export function recipeOn(planned: PlannedRow, from: DinnerRow): Recipe & { servings: number } {
  if (planned.cooked) return { ...planned.cooked.recipe, servings: planned.cooked.servings }
  const recipe = recipeForDay(from.recipe, planned.dayChange as DayChange | null)
  return { ingredients: scaleIngredients(recipe.ingredients, from.servings, planned.servings), steps: recipe.steps, servings: planned.servings }
}

export function plannedBetween(db: Reader, householdId: string, first: Day, last: Day): { planned: PlannedRow; dinner: DinnerRow | null }[] {
  return db
    .select({ planned: plannedDinner, dinner })
    .from(plannedDinner)
    .leftJoin(dinner, and(eq(dinner.householdId, plannedDinner.householdId), eq(dinner.id, plannedDinner.dinnerId)))
    .where(and(eq(plannedDinner.householdId, householdId), between(plannedDinner.day, first, last), isNull(plannedDinner.removedAt)))
    .orderBy(asc(plannedDinner.day))
    .all()
}

export function dinnersToCook(db: Reader, householdId: string, first: Day, last: Day): DinnerToCook[] {
  return plannedBetween(db, householdId, first, last).flatMap(({ planned, dinner }) =>
    dinner && dinner.type !== 'Easy' && planned.cookedAt === null
      ? [{ plannedId: planned.id, day: planned.day, name: dinner.name, ingredients: recipeOn(planned, dinner).ingredients }]
      : [],
  )
}

/** One shared rating per dinner: the average of every time it was rated, rounded to a whole star. */
export function ratings(db: Reader, householdId: string): Map<string, { rating: number; isFavourite: boolean }> {
  const rows = db
    .select({ dinnerId: plannedDinner.dinnerId, rating: plannedDinner.rating, isMakeAgain: plannedDinner.isMakeAgain })
    .from(plannedDinner)
    .where(and(eq(plannedDinner.householdId, householdId), isNotNull(plannedDinner.dinnerId), isNotNull(plannedDinner.cookedAt), isNull(plannedDinner.removedAt)))
    .orderBy(desc(plannedDinner.day))
    .all()
  const groups = Map.groupBy(rows, (r) => r.dinnerId!)
  return new Map(
    [...groups].map(([id, all]) => {
      const rated = all.flatMap((r) => r.rating ?? [])
      const rating = rated.length ? Math.round(rated.reduce((a, b) => a + b, 0) / rated.length) : 0
      return [id, { rating, isFavourite: rating >= 4 || all.find((r) => r.isMakeAgain !== null)?.isMakeAgain === true }]
    }),
  )
}
