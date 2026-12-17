import { schema, type Database } from '@planner/database'
import { and, eq, isNull } from 'drizzle-orm'
import { prepFromSteps } from '../domain'

const { recipe, databaseInfo } = schema

/** Reads the steps of recipes saved before prep ahead existed, once. Returns how many it marked. */
export function checkPrepOnce(db: Database, now: number): number {
  return db.transaction((tx) => {
    if (tx.select({ at: databaseInfo.prepCheckedAt }).from(databaseInfo).get()?.at != null) return 0
    let marked = 0
    for (const row of tx.select().from(recipe).where(and(isNull(recipe.removedAt), isNull(recipe.prepAhead))).all()) {
      const prepAhead = prepFromSteps(row.recipe.steps)
      if (!prepAhead) continue
      tx.update(recipe).set({ prepAhead }).where(and(eq(recipe.householdId, row.householdId), eq(recipe.id, row.id))).run()
      marked++
    }
    tx.update(databaseInfo).set({ prepCheckedAt: now }).run()
    return marked
  })
}
