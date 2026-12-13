import { schema } from '@planner/database'
import { and, eq, isNull } from 'drizzle-orm'
import { dayIn, foodKey, planSauces, sauceFor, type Day, type DaySauce, type DinnerToCook, type Sauce } from '../domain'
import type { Change, Reader } from './change'
import { plannedBetween, recipeOn, type DinnerRow, type PlannedRow } from './dinners'
import { householdOf, today } from './periods'
import { findByFood, pantryItems } from './stock'
import { openTrips, remakeList } from './trips'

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
  return plannedBetween(db, householdId, first, last).flatMap(({ planned, dinner: from }) =>
    from && planned.cookedAt === null
      ? [{
          plannedId: planned.id,
          day: planned.day,
          name: from.name,
          ingredients: [...recipeOn(planned, from).ingredients, ...(sauces.get(planned.id) ?? []).filter((s) => s.isFresh).flatMap((s) => s.recipe.ingredients)],
        }]
      : [],
  )
}

/** When someone corrects how much of a batch is left, the lists buy more or less for that sauce. */
export function followBatch(change: Change, pantryItemId: string) {
  const { foodKeys } = change.need('pantryItem', pantryItemId)
  const sauces = allSauces(change.db, change.householdId).filter((s) => foodKeys.includes(foodKey(s.name)))
  if (sauces.length > 0) updateListsForSauces(change, sauces.map(toSauce))
}

/** A sauce's batch can cover any later dinner, so every open list follows a change to it. */
export function updateListsForSauces(change: Change, sauces: readonly Sauce[]) {
  const foods = new Set(sauces.flatMap((s) => s.recipe.ingredients.map((i) => foodKey(i.food))))
  const day = today(change.db, change.householdId, change.now)
  for (const trip of openTrips(change.db, change.householdId)) if (trip.lastDinner >= day) remakeList(change, trip, foods)
}
