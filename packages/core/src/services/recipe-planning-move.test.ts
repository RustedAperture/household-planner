import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrateDatabase, openDatabase, schema } from '@planner/database'
import { expect, it } from 'vitest'

const MIGRATIONS = fileURLToPath(new URL('../../../database/migrations', import.meta.url))

function migrationsUpTo(tag: string) {
  const folder = mkdtempSync(path.join(tmpdir(), 'planner-migrations-'))
  cpSync(MIGRATIONS, folder, { recursive: true })
  const journalFile = path.join(folder, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as { entries: { tag: string }[] }
  const at = journal.entries.findIndex((e) => e.tag === tag)
  if (at < 0) throw new Error(`No migration ${tag}`)
  journal.entries = journal.entries.slice(0, at + 1)
  writeFileSync(journalFile, JSON.stringify(journal))
  return folder
}

it('moves upcoming overrides and Easy meals once while preserving cooked history', () => {
  const before = migrationsUpTo('0021_measures')
  const db = openDatabase(':memory:')
  try {
    migrateDatabase(db, before)
    db.sqlite.exec(`
      INSERT INTO household (id, name, time_zone, dinners_per_week, gym_days, favourite_sources, agent_access, created_at)
        VALUES ('h', 'House', 'America/Toronto', '{}', '[]', '[]', '{}', 0);
      INSERT INTO preferred_item (household_id, id, name, food_key, prefer, avoid, keep_on_hand)
        VALUES ('h', 'pizza-stock', 'Pizza', 'pizza', '["Brand"]', '[]', 2);
      INSERT INTO recipe (household_id, id, name, recipe, created_at) VALUES
        ('h', 'chicken', 'Roast chicken', '{"ingredients":[],"steps":[]}', 0),
        ('h', 'fries', 'Fries', '{"ingredients":[],"steps":[]}', 0),
        ('h', 'salad', 'Salad', '{"ingredients":[],"steps":[]}', 0);
      INSERT INTO dinner (household_id, id, name, type, recipes, preferred_item_id, created_at) VALUES
        ('h', 'chicken-night', 'Chicken night', 'Protein', '[{"recipeId":"chicken","label":"Main"},{"recipeId":"fries","label":"Side"}]', NULL, 0),
        ('h', 'pizza', 'Pizza', 'Easy', '[{"recipeId":"salad","label":"Side"}]', 'pizza-stock', 0);
      INSERT INTO planned_dinner (household_id, id, day, dinner_id, servings, recipes, note, cooked_at, cooked, ratings) VALUES
        ('h', 'past', '2026-12-02', 'chicken-night', 2, NULL, 'Good', 1, '{"name":"Chicken night","servings":2,"recipes":[]}', '{"chicken":4}'),
        ('h', 'friday', '2099-12-04', 'chicken-night', 4, '[{"recipeId":"chicken","label":"Main"},{"recipeId":"salad","label":"Side"}]', 'Guests', NULL, NULL, NULL),
        ('h', 'easy-day', '2099-12-05', 'pizza', 2, NULL, '', NULL, NULL, NULL),
        ('h', 'out', '2099-12-06', NULL, 2, NULL, '', NULL, NULL, NULL);
    `)
    migrateDatabase(db, MIGRATIONS)
    migrateDatabase(db, MIGRATIONS)
    const recipes = db.select().from(schema.recipe).all()
    const easyRecipes = recipes.filter((r) => r.name === 'Pizza')
    expect(easyRecipes).toHaveLength(1)
    expect(easyRecipes[0]).toMatchObject({ category: 'Easy', preferredItemId: 'pizza-stock' })
    const planned = db.select().from(schema.plannedDinner).all()
    const friday = planned.find((p) => p.id === 'friday')!
    expect(friday).toMatchObject({ mainRecipeId: 'chicken', servings: 4, note: 'Guests' })
    expect(friday.recipes?.map(({ recipeId }) => recipes.find((r) => r.id === recipeId)?.name)).toEqual(['Roast chicken', 'Salad'])
    expect(planned.find((p) => p.id === 'easy-day')?.recipes?.map((r) => r.recipeId)).toEqual([easyRecipes[0]!.id, 'salad'])
    expect(planned.find((p) => p.id === 'past')).toMatchObject({ cooked: { name: 'Chicken night' }, ratings: { chicken: 4 } })
    expect(planned.find((p) => p.id === 'out')?.recipes).toBeNull()
  } finally {
    db.sqlite.close()
    rmSync(before, { recursive: true, force: true })
  }
})
