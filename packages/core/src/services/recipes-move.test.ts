import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrateDatabase, openDatabase, type Database } from '@planner/database'
import { beforeAll, describe, expect, it } from 'vitest'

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

const recipe = (food: string) => JSON.stringify({ ingredients: [{ id: 'i', food, amount: 1, unit: '' }], steps: [{ id: 's', text: `Make ${food}` }] })
const dayChange = { ingredients: { i: { amount: 2 } } }

let db: Database

beforeAll(() => {
  const before = migrationsUpTo('0017_trip_bake')
  db = openDatabase(':memory:')
  migrateDatabase(db, before)
  rmSync(before, { recursive: true, force: true })
  db.sqlite.exec(`
    INSERT INTO household (id, name, time_zone, dinners_per_week, gym_days, favourite_sources, agent_access, created_at)
      VALUES ('h', 'Maple house', 'America/Toronto', '{}', '[]', '[]', '{"dinners":true,"shopping":true,"receipts":true,"pantry":true,"settings":false}', 0);
    INSERT INTO dinner (household_id, id, name, type, servings, makes, sauce_ids, source, recipe, note, tags, created_at) VALUES
      ('h', 'tacos', 'Tacos', 'Protein', 2, 1, '["salsa"]', 'Book', '${recipe('beef')}', 'Kids love it', '["Mexican"]', 1),
      ('h', 'bowl', 'Bowl', 'Vegetarian', 2, 1, '["salsa","peanut"]', '', '${recipe('rice')}', '', '[]', 2),
      ('h', 'pizza', 'Pizza', 'Easy', 2, 1, '["peanut"]', '', '{"ingredients":[],"steps":[]}', '', '[]', 3),
      ('h', 'salsa', 'Salsa', 'Sauce', 2, 1, '[]', '', '${recipe('tomato')}', 'Keeps a week', '[]', 4),
      ('h', 'peanut', 'Peanut', 'Sauce', 2, 4, '[]', '', '${recipe('peanut butter')}', '', '[]', 5),
      ('h', 'brownies', 'Brownies', 'Baking', 12, 1, '[]', '', '${recipe('chocolate')}', 'Cool first', '[]', 6);
    INSERT INTO trip (household_id, id, shop_on, first_dinner, last_dinner, created_at) VALUES ('h', 'trip', '2026-12-12', '2026-12-13', '2026-12-19', 0);
    INSERT INTO trip_bake (household_id, id, trip_id, dinner_id, created_at) VALUES ('h', 'bake', 'trip', 'brownies', 0);
    INSERT INTO sauce_batch (household_id, id, sauce_id, foods, makes, made_at, made_by) VALUES ('h', 'batch', 'peanut', '["peanut butter"]', 4, 10, 'u');
    INSERT INTO planned_dinner (household_id, id, day, dinner_id, servings, day_change, sauce_ids, rating) VALUES
      ('h', 'tacos-day', '2026-12-13', 'tacos', 2, '${JSON.stringify(dayChange)}', '["peanut"]', 4),
      ('h', 'pizza-day', '2026-12-14', 'pizza', 2, NULL, NULL, 5);
    INSERT INTO pantry_item (household_id, id, name, food_keys, place, track_by, dinners_left, level) VALUES
      ('h', 'peanut-item', 'Peanut', '["peanut"]', 'Fridge', 'dinners', 3, NULL),
      ('h', 'salsa-item', 'Salsa', '["salsa"]', 'Fridge', 'level', NULL, 'in');
    INSERT INTO pantry_movement (household_id, id, pantry_item_id, kind, amount, at) VALUES
      ('h', 'batch:batch:made', 'peanut-item', 'bought', 4, 10),
      ('h', 'cook:tacos-day:peanut-item', 'peanut-item', 'cooked', 1, 20);
  `)
  migrateDatabase(db, MIGRATIONS)
})

const all = (query: string) => db.sqlite.prepare(query).all() as Record<string, unknown>[]
const one = (query: string) => db.sqlite.prepare(query).get() as Record<string, unknown>
const parsed = (value: unknown) => JSON.parse(value as string) as unknown

describe('moving recipes into their own table', () => {
  it('makes a recipe of every dinner, sauce and baking', () => {
    const recipes = all(`SELECT id, servings, tags, note FROM recipe ORDER BY id`).map((r) => ({ ...r, tags: parsed(r.tags) }))
    expect(recipes).toEqual([
      { id: 'bowl', servings: 2, tags: [], note: '' },
      { id: 'brownies', servings: 12, tags: ['Baking'], note: 'Cool first' },
      { id: 'peanut', servings: 8, tags: ['Sauce'], note: '' },
      { id: 'salsa', servings: 2, tags: ['Sauce'], note: 'Keeps a week' },
      { id: 'tacos', servings: 2, tags: [], note: '' },
    ])
  })

  it.each([
    ['tacos', [{ recipeId: 'tacos', label: 'Main' }, { recipeId: 'salsa', label: 'Sauce' }]],
    ['bowl', [{ recipeId: 'bowl', label: 'Main' }, { recipeId: 'salsa', label: 'Salsa' }, { recipeId: 'peanut', label: 'Peanut' }]],
    ['pizza', [{ recipeId: 'peanut', label: 'Sauce' }]],
  ])('lists the recipes of %s', (id, recipes) => {
    expect(parsed(one(`SELECT recipes FROM dinner WHERE id = '${id}'`).recipes)).toEqual(recipes)
  })

  it('keeps only real dinners', () => {
    expect(all(`SELECT id, type, note FROM dinner ORDER BY id`)).toEqual([
      { id: 'bowl', type: 'Vegetarian', note: '' },
      { id: 'pizza', type: 'Easy', note: '' },
      { id: 'tacos', type: 'Protein', note: 'Kids love it' },
    ])
  })

  it('moves a day’s sauces, change and rating onto its recipes', () => {
    const day = one(`SELECT recipes, day_changes, ratings, rating FROM planned_dinner WHERE id = 'tacos-day'`)
    expect(parsed(day.recipes)).toEqual([{ recipeId: 'tacos', label: 'Main' }, { recipeId: 'peanut', label: 'Sauce' }])
    expect(parsed(day.day_changes)).toEqual({ tacos: dayChange })
    expect(parsed(day.ratings)).toEqual({ tacos: 4 })
    expect(day.rating).toBeNull()
  })

  it('keeps an easy dinner’s own rating', () => {
    expect(one(`SELECT recipes, ratings, rating FROM planned_dinner WHERE id = 'pizza-day'`)).toEqual({ recipes: null, ratings: null, rating: 5 })
  })

  it('points batches and trip bakes at the recipes', () => {
    expect(one(`SELECT recipe_id, servings FROM recipe_batch WHERE id = 'batch'`)).toEqual({ recipe_id: 'peanut', servings: 8 })
    expect(one(`SELECT recipe_id FROM trip_bake WHERE id = 'bake'`)).toEqual({ recipe_id: 'brownies' })
  })

  it('counts a sauce batch at home in servings', () => {
    expect(one(`SELECT recipe_id, dinners_left FROM pantry_item WHERE id = 'peanut-item'`)).toEqual({ recipe_id: 'peanut', dinners_left: 6 })
    expect(all(`SELECT amount FROM pantry_movement WHERE pantry_item_id = 'peanut-item' ORDER BY at`)).toEqual([{ amount: 8 }, { amount: 2 }])
  })

  it('leaves food bought by level alone', () => {
    expect(one(`SELECT recipe_id, track_by, dinners_left, level FROM pantry_item WHERE id = 'salsa-item'`)).toEqual({ recipe_id: null, track_by: 'level', dinners_left: null, level: 'in' })
  })

  it('leaves no link pointing at a deleted sauce or baking row', () => {
    expect(all(`PRAGMA foreign_key_check`)).toEqual([])
  })

  it('says when the recipes moved', () => {
    expect(one(`SELECT recipes_moved_at FROM database_info`).recipes_moved_at).toEqual(expect.any(Number))
  })
})
