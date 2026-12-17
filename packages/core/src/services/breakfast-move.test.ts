import { randomUUID } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrateDatabase, openDatabase, schema, type Database } from '@planner/database'
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { change, read, type Actor, type MutationInputs, type MutationName } from '../index'
import { NOON, testHousehold } from './household.testing'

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

const kinds = (list: { name: string; foods: string[] }[]) => JSON.stringify(list)
const alex: Actor = { householdId: 'h', userId: 'alex', memberId: 'alex-member' }

let db: Database

beforeAll(() => {
  const before = migrationsUpTo('0018_recipes')
  db = openDatabase(':memory:')
  migrateDatabase(db, before)
  rmSync(before, { recursive: true, force: true })
  db.sqlite.exec(`
    INSERT INTO household (id, name, time_zone, dinners_per_week, gym_days, favourite_sources, agent_access, created_at)
      VALUES ('h', 'Maple house', 'America/Toronto', '{}', '[]', '[]', '{"dinners":true,"shopping":true,"receipts":true,"pantry":true,"settings":false}', 0);
    INSERT INTO user (id, name, email, email_verified) VALUES ('alex', 'Alex', 'alex@example.com', 1);
    INSERT INTO member (household_id, id, user_id, name, position, joined_at) VALUES ('h', 'alex-member', 'alex', 'Alex', 0, 0);
    INSERT INTO photo (household_id, id, kind, bytes, width, height, created_by, created_at) VALUES ('h', 'bagel-photo', 'dinner', 1, 1, 1, 'alex', 0);
    INSERT INTO usual (household_id, id, area, name, food_key, kinds, photo_id) VALUES
      ('h', 'bagels', 'Breakfast', 'Bagels', 'bagel', '${kinds([
        { name: 'Salmon bagel', foods: ['Bagels', 'Cream cheese', 'Smoked salmon'] },
        { name: 'Egg bagel', foods: ['Bagels', 'Eggs'] },
      ])}', 'bagel-photo'),
      ('h', 'cereal', 'Breakfast', 'Cereal', 'cereal', '[]', NULL),
      ('h', 'popcorn', 'Snacks', 'Popcorn', 'popcorn', '[]', NULL);
  `)
  migrateDatabase(db, MIGRATIONS)
})

const all = (query: string) => db.sqlite.prepare(query).all() as Record<string, unknown>[]
const one = (query: string) => db.sqlite.prepare(query).get() as Record<string, unknown>
const parsed = (value: unknown) => JSON.parse(value as string) as unknown

type Ingredient = { id: string; food: string; amount: number | null; unit: string }
const breakfast = (name: string) => {
  const row = one(`SELECT * FROM usual WHERE name = '${name}' AND removed_at IS NULL`)
  return { id: row.id, photoId: row.photo_id, foodKey: row.food_key, recipes: parsed(row.recipes) as { recipeId: string; label: string }[], kinds: parsed(row.kinds) }
}
const recipeOf = (name: string) => {
  const row = one(`SELECT * FROM recipe WHERE id = '${breakfast(name).recipes[0]!.recipeId}'`)
  return { id: row.id, name: row.name, servings: row.servings, tags: parsed(row.tags), recipe: parsed(row.recipe) as { ingredients: Ingredient[]; steps: unknown[] } }
}

function run<N extends MutationName>(name: N, input: MutationInputs[N]) {
  const result = change(db, alex, { id: randomUUID(), name, input }, NOON)
  if (!result.ok) throw new Error(`${name} was refused: ${result.code} ${result.message}`)
}

describe('moving breakfast kinds into recipes', () => {
  it('makes each kind its own breakfast with one recipe', () => {
    expect(all(`SELECT name FROM usual WHERE area = 'Breakfast' AND removed_at IS NULL ORDER BY name`).map((u) => u.name)).toEqual(['Cereal', 'Egg bagel', 'Salmon bagel'])
    expect(breakfast('Salmon bagel')).toMatchObject({ id: 'bagels', photoId: 'bagel-photo' })
    const egg = breakfast('Egg bagel')
    expect(z.uuid().safeParse(egg.id).success).toBe(true)
    expect(egg.photoId).toBeNull()
    for (const name of ['Salmon bagel', 'Egg bagel']) {
      const moved = breakfast(name)
      expect(moved.recipes).toEqual([{ recipeId: expect.any(String), label: 'Main' }])
      expect(moved.kinds).toEqual([])
      expect(moved.foodKey).toBe('bagel')
    }
  })

  it('writes the recipe from the kind’s foods', () => {
    const salmon = recipeOf('Salmon bagel')
    expect(salmon).toMatchObject({ name: 'Salmon bagel', servings: 2, tags: ['Breakfast'] })
    expect(salmon.recipe.ingredients.map((i) => i.food)).toEqual(['Bagels', 'Cream cheese', 'Smoked salmon'])
    expect(salmon.recipe.ingredients.every((i) => i.amount === null && i.unit === '')).toBe(true)
    expect(salmon.recipe.steps).toEqual([])
    const ids = [salmon.id, ...salmon.recipe.ingredients.map((i) => i.id)]
    expect(ids.every((id) => z.uuid().safeParse(id).success)).toBe(true)
  })

  it('gives a breakfast with no kinds a recipe of its own name', () => {
    const cereal = recipeOf('Cereal')
    expect(cereal.name).toBe('Cereal')
    expect(cereal.recipe.ingredients.map((i) => i.food)).toEqual(['Cereal'])
  })

  it('leaves snacks alone', () => {
    const popcorn = one(`SELECT recipes, kinds FROM usual WHERE id = 'popcorn'`)
    expect(popcorn).toEqual({ recipes: null, kinds: '[]' })
  })

  it('keeps Bagels tracked in stock, low or out', () => {
    const tripId = randomUUID()
    run('createTrip', { tripId, shopOn: '2026-12-12', firstDinner: '2026-12-13', lastDinner: '2026-12-26' })
    run('addFoods', { tripId, foods: ['Bagels'] })
    for (const item of read(db, alex, 'shopping', { tripId }, NOON).items) run('tickItem', { itemId: item.id, seen: [] })
    expect(one(`SELECT track_by FROM pantry_item WHERE name = 'Bagels'`)).toEqual({ track_by: 'level' })
  })

  it('says when the breakfasts moved', () => {
    expect(one(`SELECT breakfasts_moved_at FROM database_info`).breakfasts_moved_at).toEqual(expect.any(Number))
  })
})

describe('undoing a change from before breakfasts moved', () => {
  it('refuses undo of a breakfast change made before the move', () => {
    const home = testHousehold()
    const usualId = randomUUID()
    home.run(home.alex, 'saveUsual', { usualId, area: 'Breakfast', name: 'Cereal', recipes: [{ label: 'Main', recipeId: randomUUID(), new: { name: 'Cereal', recipe: { ingredients: [{ food: 'Cereal' }], steps: [] } } }] })
    const removed = home.run(home.alex, 'removeUsual', { usualId }, { at: NOON })
    home.db.update(schema.databaseInfo).set({ breakfastsMovedAt: NOON + 1 }).run()
    expect(home.tryRun(home.alex, 'undo', { mutationId: removed.id })).toMatchObject({ ok: false, code: 'cannot-undo', message: 'Changed before breakfasts moved, so it can’t be undone.' })
  })
})
