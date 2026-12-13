import type { Day } from './dates'
import { scaleIngredients, type Recipe } from './recipe'

export interface Sauce {
  sauceId: string
  name: string
  /** How many dinners one batch is enough for. */
  makes: number
  recipe: Recipe
}

/** A sauce on one day. It is made fresh unless a batch at home covers it. */
export interface DaySauce extends Sauce {
  isFresh: boolean
}

/** A sauce for one dinner grows with that dinner. One that makes several is always a whole batch. */
export const sauceFor = (sauce: Sauce, servings: number, usualServings: number): Sauce =>
  sauce.makes > 1 ? sauce : { ...sauce, recipe: { ...sauce.recipe, ingredients: scaleIngredients(sauce.recipe.ingredients, usualServings, servings) } }

/**
 * Says for each dinner whether its sauces come from a batch. Batches are used in day order, and what
 * is left of one made fresh covers the dinners after it.
 */
export function planSauces(dinners: readonly { plannedId: string; day: Day; sauces: Sauce[] }[], atHome: ReadonlyMap<string, number>): Map<string, DaySauce[]> {
  const left = new Map(atHome)
  return new Map(
    [...dinners].sort((a, b) => a.day.localeCompare(b.day)).map(({ plannedId, sauces }) => [
      plannedId,
      sauces.map((sauce) => {
        const count = left.get(sauce.sauceId) ?? 0
        left.set(sauce.sauceId, (count > 0 ? count : sauce.makes) - 1)
        return { ...sauce, isFresh: count <= 0 }
      }),
    ]),
  )
}
