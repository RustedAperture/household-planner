import type { Cooked, CookedRecipe, OldCooked } from '@planner/database'
import type { Day } from './dates'
import { scaleIngredients, type Recipe } from './recipe'

/** One recipe of a planned day. `servings` is what the recipe is written for, and `recipe` already has the day's change. */
export interface DayRecipe {
  recipeId: string
  label: string
  name: string
  servings: number
  recipe: Recipe
}

export interface PlannedRecipe extends DayRecipe {
  /** Servings a batch at home covers. */
  fromBatch: number
  /** What is made fresh, scaled to the servings a batch does not cover. */
  fresh: Recipe
}

/** Says for each day how much of each recipe comes from a batch. Batches are used in day order. */
export function planBatches(
  days: readonly { plannedId: string; day: Day; servings: number; recipes: readonly DayRecipe[] }[],
  atHome: ReadonlyMap<string, number>,
): Map<string, PlannedRecipe[]> {
  const left = new Map(atHome)
  return new Map(
    [...days].sort((a, b) => a.day.localeCompare(b.day)).map(({ plannedId, servings, recipes }) => [
      plannedId,
      recipes.map((r) => {
        const fromBatch = Math.max(0, Math.min(left.get(r.recipeId) ?? 0, servings))
        left.set(r.recipeId, (left.get(r.recipeId) ?? 0) - fromBatch)
        const freshServings = servings - fromBatch
        return { ...r, fromBatch, fresh: { ingredients: freshServings > 0 ? scaleIngredients(r.recipe.ingredients, r.servings, freshServings) : [], steps: r.recipe.steps } }
      }),
    ]),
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
