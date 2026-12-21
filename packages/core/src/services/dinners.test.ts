import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { describe, expect, it } from 'vitest'
import { listChangesOf } from '../domain'
import { read } from '../index'
import { DAY, NOON, testHousehold } from './household.testing'

type Home = ReturnType<typeof testHousehold>
const dinnerOn = (home: Home, plannedId: string) => read(home.db, home.alex, 'dinner', { plannedId }, home.now)
const mainOn = (home: Home, plannedId: string) => dinnerOn(home, plannedId).recipes[0]!

/** Sends back the main recipe as the edit screen shows it, with one amount changed. */
function edit(home: Home, plannedId: string, scope: 'all' | 'day', amount: number, seenRev?: number) {
  const { recipes, servings, rev } = dinnerOn(home, plannedId)
  const { recipeId, ingredients } = recipes[0]!
  const recipe = { ingredients: ingredients.map((i) => ({ id: i.id, food: i.food, unit: i.unit, amount: i.food === 'Rice' ? amount : i.amount })), steps: [] }
  return home.tryRun(home.alex, 'editRecipe', { recipeId, plannedId, scope, servings, recipe, seenRev: seenRev ?? rev })
}

/** Cooks a day on the 13th, the first day these tests plan, so every day up to then can be cooked. */
function cook(home: Home, plannedId: string) {
  home.setNow(NOON + 12 * DAY)
  home.run(home.alex, 'markCooked', { plannedId })
}

function plannedTwice() {
  const home = testHousehold()
  const dinnerId = home.addDinner('Curry', [{ food: 'Rice', amount: 200, unit: 'g' }, { food: 'Chickpeas', amount: 1, unit: 'can' }])
  const [first, second] = ['2026-12-13', '2026-12-20'].map((day) => home.run(home.alex, 'planDinner', { day, dinnerId }).value.plannedId as string)
  return { home, dinnerId, first: first!, second: second!, recipeId: mainOn(home, first!).recipeId }
}
const riceOn = (home: Home, plannedId: string) => mainOn(home, plannedId).ingredients.find((i) => i.food === 'Rice')!.amount

describe('editing a recipe', () => {
  it('can change one day or every day, and a one-day change stays', () => {
    const { home, first, second } = plannedTwice()
    edit(home, first, 'day', 300)
    expect([riceOn(home, first), riceOn(home, second)]).toEqual([300, 200])
    edit(home, second, 'all', 250)
    expect([riceOn(home, first), riceOn(home, second)]).toEqual([300, 250])
  })

  it.each(['planned', 'cooked'])('can make the version of a %s day the one for every day', (state) => {
    const { home, first, second } = plannedTwice()
    edit(home, first, 'day', 300)
    if (state === 'cooked') cook(home, first)
    edit(home, first, 'all', 300)
    expect([riceOn(home, first), riceOn(home, second)]).toEqual([300, 300])
  })

  it('keeps what was changed for one day when the recipe loses that ingredient', () => {
    const { home, recipeId, first, second } = plannedTwice()
    edit(home, second, 'day', 375)
    for (const chickpeas of [1, 2]) {
      const { recipes, rev } = dinnerOn(home, first)
      const recipe = { ingredients: recipes[0]!.ingredients.filter((i) => i.food !== 'Rice').map(({ id, food, unit }) => ({ id, food, amount: chickpeas, unit })), steps: [] }
      home.run(home.alex, 'editRecipe', { recipeId, plannedId: first, scope: 'all', servings: 2, recipe, seenRev: rev })
    }
    expect([first, second].map((day) => mainOn(home, day).ingredients.map((i) => i.food))).toEqual([['Chickpeas'], ['Chickpeas', 'Rice']])
    expect(riceOn(home, second)).toBe(375)
    edit(home, second, 'all', 375)
    expect([riceOn(home, first), riceOn(home, second)]).toEqual([375, 375])
  })

  it('keeps the first recipe as the original', () => {
    const { home, first } = plannedTwice()
    edit(home, first, 'all', 250)
    edit(home, first, 'all', 275)
    expect(mainOn(home, first).original!.ingredients[0]).toMatchObject({ food: 'Rice', amount: 200 })
  })

  it.each([['day', 'Rice'], ['all', null]] as const)('shows what was there before only when the change is for one day: %s', (scope, was) => {
    const { home, recipeId, first } = plannedTwice()
    const { recipes, rev } = dinnerOn(home, first)
    const recipe = { ingredients: recipes[0]!.ingredients.map(({ id, food, amount, unit }) => ({ id, food: food === 'Rice' ? 'Brown rice' : food, amount, unit })), steps: [] }
    home.run(home.alex, 'editRecipe', { recipeId, plannedId: first, scope, servings: 2, recipe, seenRev: rev })
    expect(mainOn(home, first).ingredients[0]).toMatchObject({ food: 'Brown rice', was })
    expect(mainOn(home, first).isChangedForDay).toBe(scope === 'day')
  })

  it('does not change a dinner that is already cooked', () => {
    const { home, first, second } = plannedTwice()
    cook(home, first)
    edit(home, second, 'all', 250)
    expect([riceOn(home, first), riceOn(home, second)]).toEqual([200, 250])
  })

  it('from an old cooked day changes only what the person typed', () => {
    const home = testHousehold()
    const dinnerId = home.addDinner('Curry', [{ food: 'Garlic', amount: 2, unit: 'cloves' }, { food: 'Rice', amount: 300, unit: 'g' }])
    const { plannedId } = home.run(home.alex, 'planDinner', { day: '2026-12-01', dinnerId }).value
    const { recipeId } = mainOn(home, plannedId)
    const recipeOf = () => home.db.select().from(schema.recipe).get()!.recipe
    cook(home, plannedId)
    const cooked = recipeOf()
    const save = (recipe: typeof cooked, from: string | null) => home.run(home.alex, 'editRecipe', { recipeId, plannedId: from, scope: 'all', servings: 2, recipe, seenRev: 1e6 })
    const withAmount = (food: string, amount: number) => ({ ...cooked, ingredients: cooked.ingredients.map((i) => (i.food === food ? { ...i, amount } : i)) })
    save(withAmount('Garlic', 4), null)
    save(withAmount('Rice', 400), plannedId)
    expect(recipeOf().ingredients.map((i) => i.amount)).toEqual([4, 400])
  })

  it.each([
    ['with its own amount', 375, 375],
    ['with an amount typed now', 200, 400],
  ])('brings back from a cooked day what the recipe has lost since, %s', (_, cooked, saved) => {
    const { home, recipeId, first, second } = plannedTwice()
    edit(home, first, 'day', cooked)
    cook(home, first)
    const { recipes, rev } = dinnerOn(home, second)
    const recipe = { ingredients: recipes[0]!.ingredients.filter((i) => i.food !== 'Rice').map(({ id, food, amount, unit }) => ({ id, food, amount, unit })), steps: [] }
    home.run(home.alex, 'editRecipe', { recipeId, scope: 'all', servings: 2, recipe, seenRev: rev })
    edit(home, first, 'all', saved)
    expect(riceOn(home, second)).toBe(saved)
  })

  it('links an untouched step only to what was filled in, so part of an ingredient stays as it was written', () => {
    const home = testHousehold()
    const recipeId = randomUUID()
    const risotto = { ingredients: [{ food: 'Olive oil', amount: 2, unit: 'tbsp' }, { food: 'Chili oil' }, { food: 'Rice' }, { food: 'Butter', amount: 6, unit: 'tbsp' }], steps: [{ text: 'Melt 2 tbsp butter.' }, { text: 'Heat 1 tbsp olive oil.' }, { text: 'Add 150 g rice.' }] }
    const { dinnerId } = home.run(home.alex, 'addDinner', { dinnerId: randomUUID(), name: 'Risotto', type: 'Carb', servings: 4, recipes: [{ label: 'Main', recipeId, new: { name: 'Risotto', recipe: risotto } }] }).value
    const { plannedId } = home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId }).value
    home.run(home.alex, 'setDayServings', { plannedId, servings: 2 })
    const { recipes, rev } = dinnerOn(home, plannedId)
    const { ingredients, steps } = recipes[0]!
    const filledIn: Record<string, { amount: number; unit: string }> = { Rice: { amount: 150, unit: 'g' }, 'Chili oil': { amount: 1, unit: 'tbsp' }, Butter: { amount: 2, unit: 'tbsp' } }
    const recipe = { ingredients: ingredients.map(({ id, food, unit, amount }) => ({ id, food, unit, amount, ...filledIn[food] })), steps: steps.map(({ id, text }) => ({ id, text })) }
    home.run(home.alex, 'editRecipe', { recipeId, plannedId, scope: 'all', servings: 2, recipe, seenRev: rev })
    expect(read(home.db, home.alex, 'recipe', { recipeId }, home.now).steps.map((s) => s.shown)).toEqual(['Melt 2 tbsp butter.', 'Heat 1 tbsp olive oil.', 'Add 300 g rice.'])
  })

  it.each(['all', 'day'] as const)('says how many the typed amounts are for, for %s, and leaves every day its own servings', (scope) => {
    const { home, recipeId, dinnerId, first, second } = plannedTwice()
    const third = home.run(home.alex, 'planDinner', { day: '2026-12-21', dinnerId }).value.plannedId
    home.run(home.alex, 'setDayServings', { plannedId: third, servings: 6 })
    edit(home, third, 'day', 900)
    edit(home, second, 'day', 300)
    const { recipes, rev } = dinnerOn(home, first)
    const recipe = { ingredients: recipes[0]!.ingredients.map(({ id, food, unit, amount }) => ({ id, food, unit, amount: food === 'Rice' ? 500 : amount })), steps: [] }
    home.run(home.alex, 'editRecipe', { recipeId, plannedId: first, scope, servings: 2, serves: 4, recipe, seenRev: rev })

    const shown = (plannedId: string) => [dinnerOn(home, plannedId).servings, ...mainOn(home, plannedId).ingredients.map((i) => i.amount)]
    const { recipe: written, ingredients } = read(home.db, home.alex, 'recipe', { recipeId }, home.now)
    expect(shown(first)).toEqual([2, 250, 0.5])
    expect([written.servings, ...ingredients.map((i) => i.amount)]).toEqual(scope === 'all' ? [4, 500, 1] : [2, 200, 1])
    expect(shown(second)).toEqual([2, 300, scope === 'all' ? 0.5 : 1])
    expect(shown(third)).toEqual([6, 900, scope === 'all' ? 1.5 : 3])
  })

  it('is refused when someone else changed it after it was opened', () => {
    const { home, first, recipeId } = plannedTwice()
    const { rev } = dinnerOn(home, first)
    home.run(home.sam, 'editRecipe', { recipeId, scope: 'all', servings: 2, recipe: { ingredients: [{ food: 'Rice', amount: 500, unit: 'g' }], steps: [] }, seenRev: rev })
    expect(edit(home, first, 'all', 250, rev)).toMatchObject({ ok: false, code: 'changed-since', details: { who: 'Sam' } })
  })

  it('is refused from a day that does not list the recipe', () => {
    const { home, first } = plannedTwice()
    const recipeId = randomUUID()
    home.run(home.alex, 'addRecipe', { recipeId, name: 'Naan', recipe: { ingredients: [], steps: [] } })
    expect(home.tryRun(home.alex, 'editRecipe', { recipeId, plannedId: first, scope: 'day', servings: 2, recipe: { ingredients: [], steps: [] }, seenRev: 1e6 })).toMatchObject({ ok: false, code: 'changed-since' })
  })
})

describe('the 14-day plan', () => {
  it('starts on the last shopping day', () => {
    const home = testHousehold()
    home.addTrip('2026-12-12')
    home.setNow(NOON + 15 * DAY)
    const plan = read(home.db, home.alex, 'home', {}, home.now)
    expect([plan.days[0]!.day, plan.days[13]!.day, plan.days[0]!.isShoppingDay]).toEqual(['2026-12-12', '2026-12-25', true])
  })

  it.each([
    ['2026-12-12', 0],
    ['2026-12-25', 0],
    ['2026-12-26', 1],
    ['2026-12-11', -1],
    ['2027-01-20', 2],
  ])('opens at the 14 days that hold %s', (day, page) => {
    const home = testHousehold()
    home.addTrip('2026-12-12')
    home.setNow(NOON + 13 * DAY)
    const plan = read(home.db, home.alex, 'home', { day }, home.now)
    expect(plan.page).toBe(page)
    expect(plan.days.map((d) => d.day)).toContain(day)
  })

  // 2026-12-15 is a Tuesday and 2026-12-13 a Sunday.
  it.each([
    ['Sunday', 14, '2026-12-13'],
    ['Monday', 14, '2026-12-14'],
    ['Sunday', 12, '2026-12-13'],
  ] as const)('starts on the last %s when the person picks it', (weekStart, days, first) => {
    const home = testHousehold()
    home.addTrip('2026-12-12')
    home.setNow(NOON + days * DAY)
    home.run(home.alex, 'setWeekStart', { weekStart })
    expect(read(home.db, home.alex, 'home', {}, home.now).days[0]!.day).toBe(first)
  })

  it.each([
    ['2026-12-28', 1, '2026-12-28'],
    ['2026-12-13', -1, '2026-11-30'],
  ])('opens the weeks that hold %s when the person picks their own start', (day, page, first) => {
    const home = testHousehold()
    home.setNow(NOON + 14 * DAY)
    home.run(home.alex, 'setWeekStart', { weekStart: 'Monday' })
    const plan = read(home.db, home.alex, 'home', { day }, home.now)
    expect([plan.page, plan.days[0]!.day]).toEqual([page, first])
  })

  it('puts a new dinner straight on the day it was made for', () => {
    const { home, first } = plannedTwice()
    const dinnerId = randomUUID()
    const soup = (name: string) => [{ label: 'Main', recipeId: randomUUID(), new: { name, recipe: { ingredients: [], steps: [] } } }]
    home.run(home.alex, 'addDinner', { dinnerId, name: 'Soup', type: 'Carb', servings: 3, day: '2026-12-15', recipes: soup('Soup') })
    const onDay = (day: string) => read(home.db, home.alex, 'tripDinners', { first: day, last: day }, home.now).dinners[0]!
    expect(onDay('2026-12-15').name).toBe('Soup')
    expect(dinnerOn(home, onDay('2026-12-15').plannedId).servings).toBe(3)

    cook(home, first)
    expect(home.tryRun(home.alex, 'addDinner', { dinnerId: randomUUID(), name: 'Stew', type: 'Carb', day: '2026-12-13', recipes: soup('Stew') })).toMatchObject({ ok: false, code: 'already-cooked' })
    expect(read(home.db, home.alex, 'dinners', {}).map((d) => d.name)).not.toContain('Stew')
    expect(read(home.db, home.alex, 'recipes', {}).map((r) => r.name)).not.toContain('Stew')
  })

  it('moving a dinner onto another day swaps the two', () => {
    const { home, first } = plannedTwice()
    const soup = home.addDinner('Soup', [])
    home.run(home.alex, 'planDinner', { day: '2026-12-14', dinnerId: soup })
    home.run(home.alex, 'moveDinner', { plannedId: first, toDay: '2026-12-14' })
    const days = read(home.db, home.alex, 'tripDinners', { first: '2026-12-13', last: '2026-12-14' }, home.now).dinners
    expect(days.map((d) => d.name)).toEqual(['Soup', 'Curry'])
  })

  it('asks once about a dinner that was not marked cooked', () => {
    const { home, first } = plannedTwice()
    home.setNow(NOON + 13 * DAY)
    const asked = () => read(home.db, home.alex, 'home', {}, home.now).askCooked
    expect(asked()).toEqual({ plannedId: first, name: 'Curry' })
    home.run(home.alex, 'answerNotCooked', { plannedId: first })
    expect(asked()).toBeNull()
  })
})

describe('easy dinners', () => {
  it('count what is at home and go on the list when fewer are left than wanted', () => {
    const home = testHousehold()
    const dinnerId = randomUUID()
    home.run(home.alex, 'addEasyDinner', { dinnerId, name: 'Frozen pizza', keepOnHand: 2, atHome: 2 })
    home.run(home.alex, 'planDinner', { day: '2026-12-14', dinnerId })
    const tripId = home.addTrip()
    expect(home.shopping(tripId).items.map((i) => [i.name, i.amount])).toEqual([['Frozen pizza', 1]])
    expect(read(home.db, home.alex, 'dinners', {}, home.now)[0]!.atHome).toEqual({ count: 2, place: 'Freezer' })
  })

  it('are offered to a list that is already made, and again when more are needed', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const dinnerId = randomUUID()
    const planOn = (day: string) => home.run(home.alex, 'planDinner', { day, dinnerId })
    const changes = () => listChangesOf(home.shopping(tripId))
    home.run(home.alex, 'addEasyDinner', { dinnerId, name: 'Frozen pizza', keepOnHand: 2, atHome: 2 })
    planOn('2026-12-14')
    expect(changes()).toMatchObject({ add: ['Frozen pizza'] })
    home.remake(tripId)
    planOn('2026-12-15')
    expect(changes()).toMatchObject({ change: ['Frozen pizza'] })
    home.remake(tripId)
    expect(home.shopping(tripId).items.map((i) => [i.name, i.amount])).toEqual([['Frozen pizza', 2]])
    expect(changes()).toBeNull()
    home.run(home.alex, 'tickItem', { itemId: home.shopping(tripId).items[0]!.id, seen: [] })
    expect(changes()).toBeNull()
    planOn('2026-12-16')
    expect(changes()).toMatchObject({ add: ['Frozen pizza'] })
  })

  it.each([
    ['swapped', 'swapItem', { 'Frozen lasagna': 2 }, [['Frozen lasagna', 2]]],
    ['renamed', 'updateItem', { 'Frozen pizza': 2 }, [['Frozen lasagna', 2], ['Frozen pizza', 1]]],
  ] as const)('leave an item alone that someone %s', (_, change, pantry, list) => {
    const home = testHousehold()
    home.run(home.alex, 'addEasyDinner', { dinnerId: randomUUID(), name: 'Frozen pizza', keepOnHand: 2, atHome: 0 })
    const tripId = home.addTrip()
    const itemId = home.shopping(tripId).items[0]!.id
    home.run(home.alex, change, { itemId, name: 'Frozen lasagna' })
    expect(listChangesOf(home.shopping(tripId))).toBeNull()
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    expect(listChangesOf(home.shopping(tripId))).toBeNull()
    expect(home.pantry()).toEqual(pantry)
    home.run(home.alex, 'planDinner', { day: '2026-12-14', dinnerId: read(home.db, home.alex, 'dinners', {}, home.now)[0]!.id })
    if (listChangesOf(home.shopping(tripId))) home.remake(tripId)
    expect(home.shopping(tripId).items.map((i) => [i.name, i.amount])).toEqual(list)
  })
})

it('keeps one spelling of a tag, on dinners and recipes alike', () => {
  const home = testHousehold()
  const [first, second] = [home.addDinner('Katsu', []), home.addDinner('Udon soup', [])]
  home.run(home.alex, 'updateDinner', { dinnerId: first, tags: ['Asian'] })
  home.run(home.sam, 'updateDinner', { dinnerId: second, tags: ['asian', 'Soup', 'soup'] })
  const tags = () => read(home.db, home.alex, 'dinners', {}, home.now).map((d) => d.tags)
  expect(tags()).toEqual([['Asian'], ['Asian', 'Soup']])
  // Nothing else has it, so this is a correction.
  home.run(home.sam, 'updateDinner', { dinnerId: second, tags: ['Asian', 'SOUP'] })
  expect(tags()).toEqual([['Asian'], ['Asian', 'SOUP']])
  const recipeId = randomUUID()
  home.run(home.alex, 'addRecipe', { recipeId, name: 'Dashi', tags: ['asian', 'soup'], recipe: { ingredients: [], steps: [] } })
  expect(read(home.db, home.alex, 'recipe', { recipeId }, home.now).recipe.tags).toEqual(['Asian', 'SOUP'])
})

describe('planning from recipes', () => {
  it('saves a main and its category together, keeping the day through edits and moves', () => {
    const home = testHousehold()
    const [fries, chicken] = ['Fries', 'Chicken'].map((name) => {
      const recipeId = randomUUID()
      home.run(home.alex, 'addRecipe', { recipeId, name, recipe: { ingredients: [], steps: [] } })
      return recipeId
    }) as [string, string]
    const day = '2026-12-13'
    const choices = { day, recipeIds: [fries, chicken], mainRecipeId: chicken }
    expect(home.tryRun(home.alex, 'planRecipes', choices)).toMatchObject({ ok: false, code: 'category-required' })
    expect(home.tryRun(home.alex, 'planRecipes', { ...choices, recipeIds: [fries, fries] })).toMatchObject({ ok: false, code: 'bad-input' })
    expect(home.tryRun(home.alex, 'planRecipes', { ...choices, recipeIds: [chicken, randomUUID()], category: 'Protein' })).toMatchObject({ ok: false, code: 'not-found' })
    expect(home.db.select().from(schema.plannedDinner).all()).toHaveLength(0)
    const { plannedId } = home.run(home.alex, 'planRecipes', { ...choices, category: 'Protein' }).value
    expect(dinnerOn(home, plannedId)).toMatchObject({
      dinner: { name: 'Chicken and Fries', type: 'Protein' },
      recipes: [{ recipeId: chicken }, { recipeId: fries }],
    })
    expect(home.run(home.alex, 'planRecipes', { ...choices, recipeIds: [chicken] }).value.plannedId).toBe(plannedId)
    home.run(home.alex, 'moveDinner', { plannedId, toDay: '2026-12-14' })
    expect(dinnerOn(home, plannedId).planned?.day).toBe('2026-12-14')
    home.run(home.alex, 'clearDay', { day: '2026-12-14' })
    expect(dinnerOn(home, plannedId).planned?.isRemoved).toBe(true)
  })
})

it('keeps leftover corrections by recipe and location and reverses them with cooking', () => {
  const home = testHousehold()
  home.run(home.alex, 'setHouseholdServings', { servings: 4 })
  const recipeId = randomUUID()
  home.run(home.alex, 'addRecipe', { recipeId, name: 'Chicken', servings: 4, recipe: { ingredients: [], steps: [] } })
  const { plannedId } = home.run(home.alex, 'planRecipes', { day: '2026-12-01', recipeIds: [recipeId], mainRecipeId: recipeId, category: 'Protein' }).value
  home.run(home.alex, 'markCooked', { plannedId })
  const save = (place: 'Fridge' | 'Freezer') => home.run(home.alex, 'rateDinner', { plannedId, leftovers: [{ recipeId, place, meals: 0.5 }] })
  save('Fridge')
  save('Fridge')
  const pantry = () => read(home.db, home.alex, 'pantry', {}, home.now).items.filter((i) => i.name === 'Chicken')
  expect(pantry()).toMatchObject([{ place: 'Fridge', mealsLeft: 0.5 }])
  save('Freezer')
  expect(pantry()).toMatchObject([{ place: 'Freezer', mealsLeft: 0.5 }])
  home.run(home.alex, 'undoCooked', { plannedId })
  expect(pantry()).toHaveLength(0)
  home.run(home.alex, 'markCooked', { plannedId })
  expect(read(home.db, home.alex, 'rating', { plannedId }, home.now).leftovers).toEqual([])
})
