import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { read } from '../index'
import { testHousehold } from './household.testing'
import { checkPrepOnce } from './prep-check'

type Home = ReturnType<typeof testHousehold>
type Prep = { kind: 'overnight' } | { kind: 'hours'; hours: number } | null

function addRecipe(home: Home, steps: string[] = [], prepAhead?: Prep) {
  const recipeId = randomUUID()
  home.run(home.alex, 'addRecipe', { recipeId, name: 'Stew', recipe: { ingredients: [{ food: 'Beef' }], steps: steps.map((text) => ({ text })) }, ...(prepAhead !== undefined && { prepAhead }) })
  return recipeId
}
const stored = (home: Home, recipeId: string) => home.db.select().from(schema.recipe).where(eq(schema.recipe.id, recipeId)).get()!.prepAhead
const dinnerTimeOf = (home: Home) => read(home.db, home.alex, 'settings', {}, home.now).dinnerTime
const weeklyPlan = (home: Home, dinnerTime?: number) => ({
  dinnersPerWeek: { Protein: 2, 'Vegetarian protein': 1, Vegetarian: 1, Carb: 1 },
  gymDays: [],
  favouriteSources: [],
  ...(dinnerTime !== undefined && { dinnerTime }),
})

describe('saving prep ahead', () => {
  it('stores it when a recipe is added', () => {
    const home = testHousehold()
    expect(stored(home, addRecipe(home, [], { kind: 'hours', hours: 4 }))).toEqual({ kind: 'hours', hours: 4 })
  })

  it('clears it with null', () => {
    const home = testHousehold()
    const recipeId = addRecipe(home, [], { kind: 'overnight' })
    home.run(home.alex, 'updateRecipe', { recipeId, prepAhead: null })
    expect(stored(home, recipeId)).toBeNull()
  })

  it('keeps the stored value when an older app leaves it out', () => {
    const home = testHousehold()
    const recipeId = addRecipe(home, [], { kind: 'overnight' })
    home.run(home.alex, 'updateRecipe', { recipeId, note: 'Slow' })
    expect(stored(home, recipeId)).toEqual({ kind: 'overnight' })
  })

  it.each([1, 72.5, 2.3])('refuses %s hours', (hours) => {
    const home = testHousehold()
    const recipe = { ingredients: [{ food: 'Beef' }], steps: [] }
    expect(home.tryRun(home.alex, 'addRecipe', { recipeId: randomUUID(), name: 'Stew', recipe, prepAhead: { kind: 'hours', hours } })).toMatchObject({ ok: false })
    const recipeId = addRecipe(home)
    expect(home.tryRun(home.alex, 'updateRecipe', { recipeId, prepAhead: { kind: 'hours', hours } })).toMatchObject({ ok: false })
  })
})

describe('dinner time', () => {
  it('is 6:00 pm for a new household', () => {
    expect(dinnerTimeOf(testHousehold())).toBe(1080)
  })

  it('is saved with the weekly plan', () => {
    const home = testHousehold()
    home.run(home.alex, 'setWeeklyPlan', weeklyPlan(home, 1110))
    expect(dinnerTimeOf(home)).toBe(1110)
  })

  it('stays as it was when an older app leaves it out', () => {
    const home = testHousehold()
    home.run(home.alex, 'setWeeklyPlan', weeklyPlan(home, 1110))
    home.run(home.alex, 'setWeeklyPlan', weeklyPlan(home))
    expect(dinnerTimeOf(home)).toBe(1110)
  })

  it.each([-1, 1440, 18.5])('refuses %s', (dinnerTime) => {
    const home = testHousehold()
    expect(home.tryRun(home.alex, 'setWeeklyPlan', weeklyPlan(home, dinnerTime))).toMatchObject({ ok: false })
  })
})

describe('reading prep ahead', () => {
  it('shows it on the recipe and on the dinner that uses it', () => {
    const home = testHousehold()
    const recipeId = addRecipe(home, [], { kind: 'hours', hours: 4 })
    const dinnerId = randomUUID()
    home.run(home.alex, 'addDinner', { dinnerId, name: 'Stew night', type: 'Protein', recipes: [{ label: 'Main', recipeId }] })
    const { plannedId } = home.run(home.alex, 'planDinner', { day: '2026-12-03', dinnerId }).value
    expect(read(home.db, home.alex, 'recipe', { recipeId }, home.now).recipe.prepAhead).toEqual({ kind: 'hours', hours: 4 })
    expect(read(home.db, home.alex, 'dinner', { plannedId }, home.now).recipes.map((r) => r.prepAhead)).toEqual([{ kind: 'hours', hours: 4 }])
  })
})

describe('checkPrepOnce', () => {
  it('marks a live recipe whose steps say overnight', () => {
    const home = testHousehold()
    const recipeId = addRecipe(home, ['Marinate overnight.'])
    expect(checkPrepOnce(home.db, home.now)).toBe(1)
    expect(stored(home, recipeId)).toEqual({ kind: 'overnight' })
  })

  it('leaves a recipe whose steps say nothing at null', () => {
    const home = testHousehold()
    const recipeId = addRecipe(home, ['Stir.'])
    expect(checkPrepOnce(home.db, home.now)).toBe(0)
    expect(stored(home, recipeId)).toBeNull()
  })

  it('leaves alone a removed recipe and one that already has a value', () => {
    const home = testHousehold()
    const removed = addRecipe(home, ['Marinate overnight.'])
    home.run(home.alex, 'removeRecipe', { recipeId: removed })
    const set = addRecipe(home, ['Marinate overnight.'], { kind: 'hours', hours: 5 })
    expect(checkPrepOnce(home.db, home.now)).toBe(0)
    expect(stored(home, removed)).toBeNull()
    expect(stored(home, set)).toEqual({ kind: 'hours', hours: 5 })
  })

  it('does nothing the second time, even for a recipe cleared in between', () => {
    const home = testHousehold()
    const recipeId = addRecipe(home, ['Marinate overnight.'])
    checkPrepOnce(home.db, home.now)
    home.run(home.alex, 'updateRecipe', { recipeId, prepAhead: null })
    expect(checkPrepOnce(home.db, home.now)).toBe(0)
    expect(stored(home, recipeId)).toBeNull()
  })
})
