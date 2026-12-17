import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { describe, expect, it } from 'vitest'
import { read } from '../index'
import { testHousehold } from './household.testing'

type Home = ReturnType<typeof testHousehold>
type Ingredients = { food: string; amount?: number; unit?: string }[]

function addRecipe(home: Home, name: string, servings: number, ingredients: Ingredients) {
  const recipeId = randomUUID()
  home.run(home.alex, 'addRecipe', { recipeId, name, servings, recipe: { ingredients, steps: [] } })
  return recipeId
}
function addDinner(home: Home, name: string, recipes: { label: string; recipeId: string }[]) {
  const dinnerId = randomUUID()
  home.run(home.alex, 'addDinner', { dinnerId, name, type: 'Protein', recipes })
  return dinnerId
}
const plan = (home: Home, dinnerId: string, ...days: string[]) => days.map((day) => home.run(home.alex, 'planDinner', { day, dinnerId }).value.plannedId as string)
const dinnerOn = (home: Home, plannedId: string) => read(home.db, home.alex, 'dinner', { plannedId }, home.now)
const shown = (home: Home, plannedId: string) => dinnerOn(home, plannedId).recipes.map((r) => [r.label, r.name, ...r.ingredients.map((i) => i.amount)])
const amounts = (home: Home, tripId: string) => Object.fromEntries(home.shopping(tripId).items.map((i) => [i.name, i.amount]))

/** Tacos with Fries on the side, and Burgers with the same Fries. */
function sharedFries() {
  const home = testHousehold()
  const fries = addRecipe(home, 'Fries', 2, [{ food: 'Potatoes', amount: 500, unit: 'g' }, { food: 'Oil', amount: 2, unit: 'tbsp' }])
  const tacos = addDinner(home, 'Tacos', [{ label: 'Main', recipeId: addRecipe(home, 'Tacos', 2, [{ food: 'Tortillas', amount: 6 }]) }, { label: 'Side', recipeId: fries }])
  const burgers = addDinner(home, 'Burgers', [{ label: 'Main', recipeId: addRecipe(home, 'Burgers', 2, [{ food: 'Buns', amount: 2 }]) }, { label: 'Side', recipeId: fries }])
  return { home, fries, tacos, burgers }
}

function editFries(home: Home, plannedId: string, scope: 'all' | 'day', typed: Record<string, number>) {
  const { recipes, servings, rev } = dinnerOn(home, plannedId)
  const fries = recipes.find((r) => r.name === 'Fries')!
  const recipe = { ingredients: fries.ingredients.map(({ id, food, unit, amount }) => ({ id, food, unit, amount: typed[food] ?? amount })), steps: [] }
  home.run(home.alex, 'editRecipe', { recipeId: fries.recipeId, plannedId, scope, servings, recipe, seenRev: rev })
}

describe('dinners built from recipes', () => {
  it('shows each recipe under its label, scaled from its own servings to the day', () => {
    const home = testHousehold()
    const steak = addRecipe(home, 'Steak', 4, [{ food: 'Steak', amount: 800, unit: 'g' }])
    const dinnerId = randomUUID()
    const fries = { name: 'Fries', servings: 1, recipe: { ingredients: [{ food: 'Potatoes', amount: 250, unit: 'g' }], steps: [] } }
    home.run(home.alex, 'addDinner', { dinnerId, name: 'Steak frites', type: 'Protein', recipes: [{ label: 'Main', recipeId: steak }, { label: 'Side', recipeId: randomUUID(), new: fries }] })
    const [plannedId] = plan(home, dinnerId, '2026-12-14')
    expect(shown(home, plannedId!)).toEqual([['Main', 'Steak', 400], ['Side', 'Fries', 500]])
    expect(read(home.db, home.alex, 'recipes', {}, home.now).map((r) => r.name)).toEqual(['Fries', 'Steak'])
  })

  it('changes the recipes of one day, or of every day', () => {
    const { home, tacos } = sharedFries()
    const [monday, tuesday] = plan(home, tacos, '2026-12-14', '2026-12-15')
    const main = dinnerOn(home, monday!).recipes[0]!.recipeId
    const side = (name: string) => [{ label: 'Main', recipeId: main }, { label: 'Side', recipeId: addRecipe(home, name, 2, []) }]
    const sides = () => [monday!, tuesday!].map((plannedId) => dinnerOn(home, plannedId).recipes[1]!.name)

    home.run(home.alex, 'setRecipes', { dinnerId: tacos, plannedId: monday, scope: 'day', recipes: side('Salad') })
    expect(sides()).toEqual(['Salad', 'Fries'])
    home.run(home.alex, 'setRecipes', { dinnerId: tacos, scope: 'all', recipes: side('Rice') })
    expect(sides()).toEqual(['Salad', 'Rice'])
    home.run(home.alex, 'setRecipes', { dinnerId: tacos, plannedId: monday, scope: 'all', recipes: side('Beans') })
    expect(sides()).toEqual(['Beans', 'Beans'])
  })

  it('changes a shared recipe in every dinner, and a day keeps its own change', () => {
    const { home, fries, tacos, burgers } = sharedFries()
    const [tacosDay] = plan(home, tacos, '2026-12-14')
    const [burgersDay] = plan(home, burgers, '2026-12-15')
    editFries(home, burgersDay!, 'day', { Oil: 3 })
    editFries(home, tacosDay!, 'all', { Potatoes: 600 })
    expect([shown(home, tacosDay!)[1], shown(home, burgersDay!)[1]]).toEqual([['Side', 'Fries', 600, 2], ['Side', 'Fries', 600, 3]])
    expect(read(home.db, home.alex, 'recipe', { recipeId: fries }, home.now).usedIn.map((d) => d.name)).toEqual(['Burgers', 'Tacos'])
  })

  it('buys every recipe of every day, each scaled to its day', () => {
    const { home, tacos } = sharedFries()
    const [monday] = plan(home, tacos, '2026-12-14', '2026-12-15')
    home.run(home.alex, 'setDayServings', { plannedId: monday!, servings: 4 })
    expect(amounts(home, home.addTrip())).toMatchObject({ Tortillas: 18, Potatoes: 1500 })
  })

  it('drops the old side from the list of every day when the new one is saved from a day that had its own', () => {
    const { home, tacos } = sharedFries()
    const [monday] = plan(home, tacos, '2026-12-14', '2026-12-15')
    const tripId = home.addTrip()
    const recipes = [dinnerOn(home, monday!).recipes[0]!, { label: 'Side', recipeId: addRecipe(home, 'Salad', 2, [{ food: 'Lettuce', amount: 1 }]) }].map(({ label, recipeId }) => ({ label, recipeId }))
    home.run(home.alex, 'setRecipes', { dinnerId: tacos, plannedId: monday, scope: 'day', recipes })
    home.run(home.alex, 'setRecipes', { dinnerId: tacos, plannedId: monday, scope: 'all', recipes })
    home.remake(tripId)
    expect(amounts(home, tripId)).toEqual({ Tortillas: 12, Lettuce: 2 })
  })

  it.todo('gives a dinner the average stars of its recipes')
})

describe('removing a recipe', () => {
  it.each([
    ['a dinner lists it', (home: Home, recipeId: string) => addDinner(home, 'Tacos', [{ label: 'Main', recipeId }])],
    ['an upcoming day lists it', (home: Home, recipeId: string) => {
      const dinnerId = addDinner(home, 'Tacos', [{ label: 'Main', recipeId: addRecipe(home, 'Tacos', 2, []) }])
      const [plannedId] = plan(home, dinnerId, '2026-12-14')
      home.run(home.alex, 'setRecipes', { dinnerId, plannedId, scope: 'day', recipes: [{ label: 'Main', recipeId }] })
    }],
    ['it waits unmade on a trip', (home: Home, recipeId: string) => {
      home.db.insert(schema.tripBake).values({ householdId: home.householdId, id: randomUUID(), tripId: home.addTrip(), recipeId, createdAt: home.now }).run()
    }],
  ])('is refused while %s', (_, use) => {
    const home = testHousehold()
    const recipeId = addRecipe(home, 'Salsa', 2, [])
    use(home, recipeId)
    expect(home.tryRun(home.alex, 'removeRecipe', { recipeId })).toMatchObject({ ok: false, code: 'is-used' })
  })

  it('takes one nothing uses out of the library', () => {
    const home = testHousehold()
    const recipeId = addRecipe(home, 'Salsa', 2, [])
    home.run(home.alex, 'removeRecipe', { recipeId })
    expect(read(home.db, home.alex, 'recipes', {}, home.now)).toEqual([])
  })
})

it.each([
  ['a dinner with one recipe and no list', (home: Home) => home.tryRun(home.alex, 'addDinner', { dinnerId: randomUUID(), name: 'Soup', type: 'Carb', recipe: { ingredients: [], steps: [] } } as never)],
  ['a label longer than 40 characters', (home: Home, dinnerId: string, recipeId: string) => home.tryRun(home.alex, 'setRecipes', { dinnerId, scope: 'all', recipes: [{ label: 'x'.repeat(41), recipeId }] })],
  ['no recipes for every day of a dinner', (home: Home, dinnerId: string) => home.tryRun(home.alex, 'setRecipes', { dinnerId, scope: 'all', recipes: [] })],
])('refuses %s', (_, send) => {
  const home = testHousehold()
  const recipeId = addRecipe(home, 'Soup', 2, [])
  expect(send(home, addDinner(home, 'Soup', [{ label: 'Main', recipeId }]), recipeId)).toMatchObject({ ok: false, code: 'bad-input' })
})

describe('batches and cooking', () => {
  it.todo('covers planned days from a batch, and the list buys only the rest')
  it.todo('counts the days before the trip, because they use the batch first')
  it.todo('buys the ingredients again when the batch turns out smaller or is gone')
  it.todo('takes a batch from its ingredients, then servings from the batch each time a dinner is cooked')
  it.todo('takes a fresh recipe’s food off a purchase that syncs after the batch or the dinner')
  it.todo('makes something that was low go back to low when its batch or dinner is undone')
})
