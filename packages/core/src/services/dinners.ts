import { schema, type DinnerRecipe } from '@planner/database'
import { and, asc, between, eq, isNotNull, isNull } from 'drizzle-orm'
import type { Day } from '../domain'
import type { Reader, Row } from './change'
import { recipeRatings, recipeRows, type RecipeRow } from './recipes'

const { dinner, plannedDinner } = schema

export type DinnerRow = Row<'dinner'>
export type PlannedRow = Row<'plannedDinner'>

export function orderedRecipes(rows: DinnerRecipe[], mainRecipeId: string): DinnerRecipe[] {
  const main = rows.find((r) => r.recipeId === mainRecipeId)
  return main ? [{ ...main, label: 'Main' }, ...rows.filter((r) => r !== main).map((r) => r.label.toLowerCase() === 'main' ? { ...r, label: 'Side' } : r)] : rows
}

/** Projects the day's recipes into the meal summary used by the calendar, shopping and cooking views. */
export function mealOf(planned: PlannedRow, legacy: DinnerRow | null, rows: ReadonlyMap<string, RecipeRow>): DinnerRow | null {
  if (!planned.mainRecipeId) return legacy
  const recipes = orderedRecipes(planned.recipes ?? [], planned.mainRecipeId)
  const main = rows.get(planned.mainRecipeId)
  const names = recipes.flatMap((r) => rows.get(r.recipeId)?.name ?? [])
  const name = planned.cooked?.name ?? (names.length < 2 ? names[0] ?? legacy?.name ?? 'Dinner' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
  return {
    householdId: planned.householdId, id: planned.id, name, type: main?.category ?? legacy?.type ?? 'Carb',
    servings: planned.servings, recipes, note: legacy?.note ?? '', tags: main?.tags ?? [], photoId: main?.photoId ?? null,
    preferredItemId: main?.preferredItemId ?? null, createdAt: legacy?.createdAt ?? 0, removedAt: planned.removedAt,
  }
}

export function plannedMeal(db: Reader, planned: PlannedRow): DinnerRow | null {
  const legacy = planned.dinnerId
    ? db.select().from(dinner).where(and(eq(dinner.householdId, planned.householdId), eq(dinner.id, planned.dinnerId))).get() ?? null
    : null
  return planned.mainRecipeId ? mealOf(planned, legacy, recipeRows(db, planned.householdId)) : legacy
}

export function plannedBetween(db: Reader, householdId: string, first: Day, last: Day): { planned: PlannedRow; dinner: DinnerRow | null }[] {
  const matches = db
    .select({ planned: plannedDinner, dinner })
    .from(plannedDinner)
    .leftJoin(dinner, and(eq(dinner.householdId, plannedDinner.householdId), eq(dinner.id, plannedDinner.dinnerId)))
    .where(and(eq(plannedDinner.householdId, householdId), between(plannedDinner.day, first, last), isNull(plannedDinner.removedAt)))
    .orderBy(asc(plannedDinner.day))
    .all()
  if (!matches.some(({ planned }) => planned.mainRecipeId)) return matches
  const rows = recipeRows(db, householdId)
  return matches.map(({ planned, dinner: legacy }) => ({ planned, dinner: mealOf(planned, legacy, rows) }))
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
