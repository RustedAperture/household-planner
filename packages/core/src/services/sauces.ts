import { schema } from '@planner/database'
import { and, eq, isNull } from 'drizzle-orm'
import { dayIn, foodKey, planSauces, sauceFor, type Day, type DaySauce, type DinnerToCook, type Sauce } from '../domain'
import type { Reader } from './change'
import { plannedBetween, recipeOn, type DinnerRow, type PlannedRow } from './dinners'
import { standIns } from './items'
import { householdOf } from './periods'
import { findByFood, pantryItems } from './stock'

const { dinner } = schema

export const toSauce = (row: DinnerRow): Sauce => ({ sauceId: row.id, name: row.name, makes: row.makes, recipe: row.recipe })

export function allSauces(db: Reader, householdId: string): DinnerRow[] {
  return db.select().from(dinner).where(and(eq(dinner.householdId, householdId), eq(dinner.type, 'Sauce'), isNull(dinner.removedAt))).orderBy(dinner.name).all()
}

/** How many dinners the batch at home still covers. A sauce tracked as "in stock" covers them all. */
export function batchesAtHome(db: Reader, householdId: string, sauces: readonly DinnerRow[]): Map<string, number> {
  const pantry = pantryItems(db, householdId)
  return new Map(
    sauces.map((s) => {
      const stock = findByFood(pantry, foodKey(s.name))
      return [s.id, stock?.trackBy === 'level' ? (stock.level === 'in' ? Infinity : 0) : (stock?.dinnersLeft ?? 0)]
    }),
  )
}

/** A day's own sauces, or the dinner's. */
export const sauceIdsOn = (planned: PlannedRow | null | undefined, from: DinnerRow): string[] => planned?.sauceIds ?? from.sauceIds

/** The sauces of every dinner still to cook up to a day, and which of them a batch covers. */
export function saucesToCook(db: Reader, householdId: string, first: Day, last: Day): Map<string, DaySauce[]> {
  const sauces = allSauces(db, householdId)
  const dinners = plannedBetween(db, householdId, first, last).flatMap(({ planned, dinner: from }) =>
    from && planned.cookedAt === null
      ? [{ plannedId: planned.id, day: planned.day, sauces: sauceIdsOn(planned, from).flatMap((id) => sauces.filter((s) => s.id === id).map((s) => sauceFor(toSauce(s), planned.servings, from.servings))) }]
      : [],
  )
  return planSauces(dinners, batchesAtHome(db, householdId, sauces))
}

export function dinnersToCook(db: Reader, householdId: string, first: Day, last: Day, now: number): DinnerToCook[] {
  const day = dayIn(householdOf(db, householdId).timeZone, now)
  // Dinners before the first day use up batches too.
  const sauces = saucesToCook(db, householdId, first < day ? first : day, last)
  const swapped = standIns(db, householdId)
  const reallyUsed = (plannedId: string, ingredient: DinnerToCook['ingredients'][number]) => {
    const standIn = swapped.find((s) => s.plannedId === plannedId && s.food === foodKey(ingredient.food))
    return standIn ? { ...ingredient, food: standIn.name } : ingredient
  }
  return plannedBetween(db, householdId, first, last).flatMap(({ planned, dinner: from }) =>
    from && planned.cookedAt === null
      ? [{
          plannedId: planned.id,
          day: planned.day,
          name: from.name,
          ingredients: [...recipeOn(planned, from).ingredients, ...(sauces.get(planned.id) ?? []).filter((s) => s.isFresh).flatMap((s) => s.recipe.ingredients)].map((i) => reallyUsed(planned.id, i)),
        }]
      : [],
  )
}
