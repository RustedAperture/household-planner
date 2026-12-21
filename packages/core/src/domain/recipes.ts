import type { Cooked, CookedRecipe, OldCooked } from '@planner/database'
import type { Day } from './dates'
import { addAmounts } from './amounts'
import { foodKey } from './food'
import { scaleIngredients, type Ingredient, type Recipe } from './recipe'

/** The foods to buy for a breakfast at this many servings. */
export function breakfastFoods(
  recipes: readonly { servings: number; ingredients: readonly Ingredient[] }[],
  servings: number,
): { name: string; amount: number | null; unit: string; isOptional: boolean }[] {
  const foods = new Map<string, { name: string; amount: number | null; unit: string; isOptional: boolean }>()
  for (const recipe of recipes) {
    for (const i of scaleIngredients(recipe.ingredients, recipe.servings, servings)) {
      const key = foodKey(i.food)
      const have = foods.get(key)
      if (!have) {
        foods.set(key, { name: i.food, amount: i.amount, unit: i.unit, isOptional: i.isOptional ?? false })
        continue
      }
      const total = addAmounts(have, i)
      if (total) [have.amount, have.unit] = [total.amount, total.unit]
      have.isOptional &&= i.isOptional ?? false
    }
  }
  return [...foods.values()]
}

/** One recipe of a planned day. `servings` is what the recipe is written for, and `recipe` already has the day's change. */
export interface DayRecipe {
  recipeId: string
  label: string
  name: string
  servings: number
  recipe: Recipe
  readyMade?: { name: string; foodKey: string; mealSize: number; isBoughtWhole: boolean; pantryItemId?: string }
}

export interface RecipeStock {
  pantryItemId: string
  recipeId: string | null
  portions: number
  /** Portions per unit in the pantry ledger. */
  unitSize: number
}

export interface PlannedRecipe extends DayRecipe {
  /** Servings a batch at home covers. */
  fromBatch: number
  /** What is made fresh, scaled to the servings a batch does not cover. */
  fresh: Recipe
  stock?: { pantryItemId: string; amount: number }[]
}

/**
 * Says for each day how much of each recipe comes from a batch. Batches are used in day order.
 * `toMake` holds batches not made yet, whose servings count from their day on.
 */
export function planBatches(
  days: readonly { plannedId: string; day: Day; servings: number; recipes: readonly DayRecipe[]; stockLimits?: Record<string, number> | null }[],
  atHome: ReadonlyMap<string, number>,
  toMake: ReadonlyMap<string, { servings: number; from: Day }> = new Map(),
  sources: readonly RecipeStock[] = [],
): Map<string, PlannedRecipe[]> {
  const left = new Map(atHome)
  const waiting = new Map(toMake)
  const byItem = new Map(sources.map((source) => [source.pantryItemId, source]))
  const batches = Map.groupBy(sources, (source) => source.recipeId)
  const available = new Map(sources.map((source) => [source.pantryItemId, source.portions]))
  return new Map(
    [...days].sort((a, b) => a.day.localeCompare(b.day)).map(({ plannedId, day, servings, recipes, stockLimits }) => {
      for (const [recipeId, made] of waiting) {
        if (made.from > day) continue
        left.set(recipeId, (left.get(recipeId) ?? 0) + made.servings)
        waiting.delete(recipeId)
      }
      return [
        plannedId,
        recipes.map((r) => {
          const limit = Math.min(servings, stockLimits?.[r.recipeId] ?? servings)
          const stock: NonNullable<PlannedRecipe['stock']> = []
          let fromBatch = 0
          const prepared = r.readyMade?.pantryItemId ? byItem.get(r.readyMade.pantryItemId) : undefined
          const eligible = batches.get(r.recipeId) ?? []
          for (const source of prepared ? [...eligible, prepared] : eligible) {
            const portions = Math.min(limit - fromBatch, available.get(source.pantryItemId) ?? 0)
            if (portions <= 0) continue
            available.set(source.pantryItemId, available.get(source.pantryItemId)! - portions)
            fromBatch += portions
            stock.push({ pantryItemId: source.pantryItemId, amount: portions / source.unitSize })
          }
          const future = Math.max(0, Math.min(left.get(r.recipeId) ?? 0, limit - fromBatch))
          left.set(r.recipeId, (left.get(r.recipeId) ?? 0) - future)
          fromBatch += future
          const freshServings = servings - fromBatch
          return { ...r, fromBatch, ...(stock.length && { stock }), fresh: { ingredients: freshServings > 0 ? scaleIngredients(r.recipe.ingredients, r.servings, freshServings) : [], steps: r.recipe.steps } }
        }),
      ]
    }),
  )
}

/** Every recipe of a cooked day. A day cooked before recipes moved has its dinner as the Main, and its sauces. */
export function cookedRecipes(cooked: Cooked | OldCooked, dinnerId: string): CookedRecipe[] {
  if ('recipes' in cooked) return cooked.recipes
  return [
    { recipeId: dinnerId, label: 'Main', name: cooked.name, recipe: cooked.recipe, fromBatch: 0 },
    ...(cooked.sauces ?? []).map((s) => ({
      recipeId: s.sauceId,
      label: 'Sauce',
      name: s.name,
      recipe: s.isFresh ? s.recipe : { ingredients: [], steps: [] },
      fromBatch: s.isFresh ? 0 : cooked.servings,
    })),
  ]
}
