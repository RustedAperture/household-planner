import { schema, type DinnerRecipe } from '@planner/database'
import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import { dayIn, foodKey, planBatches, recipeForDay, type Day, type DayChange, type DayRecipe, type DinnerToCook, type PlannedRecipe } from '../domain'
import type { Reader, Row } from './change'
import { orderedRecipes, plannedBetween, type DinnerRow, type PlannedRow } from './dinners'
import { standIns } from './items'
import { householdOf } from './periods'
import { pantryItems } from './stock'

const { recipe, plannedDinner, dinner } = schema

export type RecipeRow = Row<'recipe'>

export function allRecipes(db: Reader, householdId: string): RecipeRow[] {
  return db.select().from(recipe).where(and(eq(recipe.householdId, householdId), isNull(recipe.removedAt))).orderBy(recipe.name).all()
}

/** A day's own recipes, or the dinner's. */
export const recipesOf = (planned: PlannedRow | null | undefined, d?: DinnerRow): DinnerRecipe[] =>
  planned?.mainRecipeId ? orderedRecipes(planned.recipes ?? [], planned.mainRecipeId) : planned?.recipes ?? d?.recipes ?? []

/** Servings left in the pantry, by recipe. A batch tracked as in or low covers nothing. */
export function batchesAtHome(db: Reader, householdId: string): Map<string, number> {
  const left = new Map<string, number>()
  for (const item of pantryItems(db, householdId)) {
    if (item.recipeId && item.trackBy === 'dinners') left.set(item.recipeId, (left.get(item.recipeId) ?? 0) + Math.max(0, item.dinnersLeft ?? 0))
  }
  return left
}

/** Whether a dinner lists the recipe, so making it leaves a batch for those dinners. */
export const isListed = (db: Reader, householdId: string, recipeId: string): boolean =>
  db.select().from(dinner).where(and(eq(dinner.householdId, householdId), isNull(dinner.removedAt))).all().some((d) => d.recipes.some((r) => r.recipeId === recipeId)) ||
  db.select({ recipes: plannedDinner.recipes }).from(plannedDinner)
    .where(and(eq(plannedDinner.householdId, householdId), isNull(plannedDinner.removedAt), isNotNull(plannedDinner.mainRecipeId))).all()
    .some((p) => p.recipes?.some((r) => r.recipeId === recipeId))

/** Every recipe of the household by id. A removed one still belongs to a past day that lists it. */
export const recipeRows = (db: Reader, householdId: string): Map<string, RecipeRow> => new Map(db.select().from(recipe).where(eq(recipe.householdId, householdId)).all().map((r) => [r.id, r]))

/** The recipes of one day, or of the dinner itself, with that day's own changes. */
export function dayRecipes(rows: ReadonlyMap<string, RecipeRow>, planned: PlannedRow | null | undefined, d: DinnerRow): DayRecipe[] {
  const changes = (planned?.dayChanges ?? {}) as Record<string, DayChange>
  return recipesOf(planned, d).flatMap(({ recipeId, label }) => {
    const row = rows.get(recipeId)
    return row ? [{ recipeId, label, name: row.name, servings: row.servings, recipe: recipeForDay(row.recipe, changes[recipeId]) }] : []
  })
}

/**
 * The recipes of every day still to cook, with that day's changes, and how much of each a batch covers.
 * `toMake` holds batches not made yet, by recipe, with the day they are made.
 */
export function recipesToCook(db: Reader, householdId: string, first: Day, last: Day, toMake?: ReadonlyMap<string, { servings: number; from: Day }>): Map<string, PlannedRecipe[]> {
  const rows = recipeRows(db, householdId)
  const days = plannedBetween(db, householdId, first, last).flatMap(({ planned, dinner: d }) =>
    d && planned.cookedAt === null ? [{ plannedId: planned.id, day: planned.day, servings: planned.servings, recipes: dayRecipes(rows, planned, d) }] : [],
  )
  return planBatches(days, batchesAtHome(db, householdId), toMake)
}

export function dinnersToCook(db: Reader, householdId: string, first: Day, last: Day, now: number, toMake?: ReadonlyMap<string, { servings: number; from: Day }>): DinnerToCook[] {
  const day = dayIn(householdOf(db, householdId).timeZone, now)
  // Dinners before the first day use up batches too.
  const recipes = recipesToCook(db, householdId, first < day ? first : day, last, toMake)
  const swapped = standIns(db, householdId)
  const reallyUsed = (plannedId: string, ingredient: DinnerToCook['ingredients'][number]) => {
    const standIn = swapped.find((s) => s.plannedId === plannedId && s.food === foodKey(ingredient.food))
    return standIn ? { ...ingredient, food: standIn.name } : ingredient
  }
  return plannedBetween(db, householdId, first, last).flatMap(({ planned, dinner: from }) =>
    from && planned.cookedAt === null
      ? [{ plannedId: planned.id, day: planned.day, name: from.name, ingredients: (recipes.get(planned.id) ?? []).flatMap((r) => r.fresh.ingredients).map((i) => reallyUsed(planned.id, i)) }]
      : [],
  )
}

/** Each recipe's stars: the average of every time it was rated, rounded to a whole star. */
export function recipeRatings(db: Reader, householdId: string): Map<string, number> {
  const rated = new Map<string, number[]>()
  const rows = db
    .select({ ratings: plannedDinner.ratings })
    .from(plannedDinner)
    .where(and(eq(plannedDinner.householdId, householdId), isNotNull(plannedDinner.cookedAt), isNull(plannedDinner.removedAt), isNotNull(plannedDinner.ratings)))
    .all()
  for (const { ratings } of rows) {
    for (const [recipeId, stars] of Object.entries(ratings ?? {})) if (typeof stars === 'number') rated.set(recipeId, [...(rated.get(recipeId) ?? []), stars])
  }
  return new Map([...rated].map(([recipeId, all]) => [recipeId, Math.round(all.reduce((a, b) => a + b, 0) / all.length)]))
}
