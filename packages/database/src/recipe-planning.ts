import { randomUUID } from 'node:crypto'
import { and, eq, gte, isNotNull, isNull } from 'drizzle-orm'
import type { Database } from './index'
import { databaseInfo, dinner, household, plannedDinner, recipe } from './schema'

export function moveRecipePlanning(db: Database, now: number) {
  // Older migration fixtures deliberately stop before the new columns exist.
  const columns = db.sqlite.pragma('table_info(database_info)') as { name: string }[]
  if (!columns.some((c) => c.name === 'recipe_planning_moved_at')) return

  db.transaction((tx) => {
    const info = tx.select().from(databaseInfo).get()!
    if (info.recipePlanningMovedAt !== null) return
    for (const home of tx.select({ id: household.id, timeZone: household.timeZone }).from(household).all()) {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: home.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
      const oldDinners = tx.select().from(dinner).where(eq(dinner.householdId, home.id)).all()
      const byId = new Map(oldDinners.map((d) => [d.id, d]))
      const easy = new Map<string, string>()
      const categories = new Map<string, Set<typeof dinner.$inferSelect.type>>()
      const noteCategory = (recipeId: string, type: typeof dinner.$inferSelect.type) => {
        const known = categories.get(recipeId) ?? new Set()
        known.add(type)
        categories.set(recipeId, known)
      }
      for (const old of oldDinners) {
        if (old.removedAt !== null) continue
        if (old.type === 'Easy') {
          const id = randomUUID()
          easy.set(old.id, id)
          tx.insert(recipe).values({
            householdId: home.id, id, name: old.name, category: old.type, preferredItemId: old.preferredItemId,
            servings: old.servings, tags: old.tags, note: old.note, photoId: old.photoId, createdAt: old.createdAt,
            recipe: { ingredients: [], steps: [] },
          }).run()
        } else {
          const main = old.recipes.find((r) => r.label.toLowerCase() === 'main') ?? old.recipes[0]
          if (main) noteCategory(main.recipeId, old.type)
        }
      }
      const next = tx.select({ id: plannedDinner.id, dinnerId: plannedDinner.dinnerId, recipes: plannedDinner.recipes }).from(plannedDinner).where(and(
        eq(plannedDinner.householdId, home.id), gte(plannedDinner.day, today),
        isNull(plannedDinner.removedAt), isNull(plannedDinner.cookedAt), isNotNull(plannedDinner.dinnerId),
      )).all()
      for (const p of next) {
        const old = byId.get(p.dinnerId!)!
        const entries = [...(p.recipes ?? old.recipes)]
        const easyRecipe = easy.get(old.id)
        if (easyRecipe) entries.unshift({ recipeId: easyRecipe, label: 'Main' })
        const main = entries.find((r) => r.label.toLowerCase() === 'main') ?? entries[0]
        if (!main) continue
        noteCategory(main.recipeId, old.type)
        tx.update(plannedDinner).set({ recipes: entries, mainRecipeId: main.recipeId })
          .where(and(eq(plannedDinner.householdId, home.id), eq(plannedDinner.id, p.id))).run()
      }
      for (const [id, types] of categories) {
        if (types.size !== 1) continue
        tx.update(recipe).set({ category: [...types][0] }).where(and(eq(recipe.householdId, home.id), eq(recipe.id, id), isNull(recipe.category))).run()
      }
    }
    tx.update(databaseInfo).set({ recipePlanningMovedAt: now }).where(eq(databaseInfo.id, info.id)).run()
  }, { behavior: 'immediate' })
}
