import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { read } from '../index'
import { DAY, NOON, testHousehold } from './household.testing'
import { recipesToCook } from './recipes'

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
const remade = (home: Home, tripId: string) => {
  home.remake(tripId)
  return amounts(home, tripId)
}
const makeBatch = (home: Home, recipeId: string) => {
  const batchId = randomUUID()
  home.run(home.alex, 'makeBatch', { batchId, recipeId })
  return batchId
}
const stock = (home: Home, name: string, dinnersLeft: number) => home.run(home.alex, 'addPantryItem', { name, trackBy: 'dinners', dinnersLeft })
const pantryId = (home: Home, name: string) => read(home.db, home.alex, 'pantry', {}, home.now).items.find((i) => i.name === name)!.id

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

/** Wings with a peanut sauce written for `servings`, 50 g of peanuts a serving, on Sunday to Wednesday unless told. */
function wings(servings: number, days = ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16']) {
  const home = testHousehold()
  const sauce = addRecipe(home, 'Peanut sauce', servings, [{ food: 'Peanuts', amount: 50 * servings, unit: 'g' }])
  const dinnerId = addDinner(home, 'Wings', [{ label: 'Main', recipeId: addRecipe(home, 'Wings', 2, [{ food: 'Chicken wings', amount: 1, unit: 'kg' }]) }, { label: 'Sauce', recipeId: sauce }])
  return { home, sauce, dinnerId, days: plan(home, dinnerId, ...days) }
}
const cook = (home: Home, plannedId: string) => home.run(home.alex, 'markCooked', { plannedId })

describe('batches and cooking', () => {
  it('covers planned days from a batch, and cooking takes that day’s servings', () => {
    const { home, sauce, days } = wings(8, ['2026-12-14', '2026-12-15'])
    makeBatch(home, sauce)
    expect(amounts(home, home.addTrip())).toEqual({ 'Chicken wings': 2 })
    const batch = read(home.db, home.alex, 'pantry', {}, home.now).items.find((i) => i.name === 'Peanut sauce')!
    expect(batch.usedBy.map((d) => d.day)).toEqual(['2026-12-14', '2026-12-15'])
    home.setNow(NOON + 13 * DAY)
    cook(home, days[0]!)
    expect(home.pantry()).toEqual({ 'Peanut sauce': 6 })
  })

  it('makes fresh the part of a day the batch does not cover, and undo gives the batch back', () => {
    const { home, sauce, days } = wings(4, ['2026-12-13'])
    makeBatch(home, sauce)
    home.run(home.alex, 'setPantryStock', { pantryItemId: pantryId(home, 'Peanut sauce'), dinnersLeft: 2 })
    home.run(home.alex, 'setDayServings', { plannedId: days[0]!, servings: 3 })
    expect(amounts(home, home.addTrip())).toEqual({ 'Chicken wings': 1.5, Peanuts: 50 })
    home.setNow(NOON + 12 * DAY)
    cook(home, days[0]!)
    const cooked = dinnerOn(home, days[0]!).recipes[1]!
    expect([cooked.fromBatch, cooked.ingredients.map((i) => i.amount)]).toEqual([2, [50]])
    expect(home.pantry()).toEqual({})
    home.run(home.alex, 'undoCooked', { plannedId: days[0]! })
    expect(home.pantry()).toEqual({ 'Peanut sauce': 2 })
  })

  it('covers no day once the batch is tracked as in or low', () => {
    const { home, sauce } = wings(8, ['2026-12-14', '2026-12-15'])
    makeBatch(home, sauce)
    home.run(home.alex, 'updatePantryItem', { pantryItemId: pantryId(home, 'Peanut sauce'), trackBy: 'level' })
    expect(amounts(home, home.addTrip())).toEqual({ 'Chicken wings': 2, Peanuts: 200 })
  })

  it('counts a batch in parts of a serving, and anything else in whole dinners', () => {
    const { home, sauce, days } = wings(8)
    makeBatch(home, sauce)
    stock(home, 'Chicken wings', 3)
    const [batch, wingsLeft] = [pantryId(home, 'Peanut sauce'), pantryId(home, 'Chicken wings')]
    home.run(home.alex, 'setPantryStock', { pantryItemId: batch, dinnersLeft: 4.5 })
    expect(home.tryRun(home.alex, 'setPantryStock', { pantryItemId: wingsLeft, dinnersLeft: 1.5 })).toMatchObject({ ok: false, code: 'bad-input' })
    home.setNow(NOON + 12 * DAY)
    cook(home, days[0]!)
    expect(home.tryRun(home.alex, 'rateDinner', { plannedId: days[0]!, left: [{ pantryItemId: wingsLeft, dinnersLeft: 0.5 }] })).toMatchObject({ ok: false, code: 'bad-input' })
    home.run(home.alex, 'rateDinner', { plannedId: days[0]!, left: [{ pantryItemId: batch, dinnersLeft: 1.5 }] })
    expect(home.pantry()).toEqual({ 'Peanut sauce': 1.5, 'Chicken wings': 2 })
    expect(read(home.db, home.alex, 'rating', { plannedId: days[0]! }, home.now).left.map((l) => [l.name, l.isBatch]).sort()).toEqual([['Chicken wings', false], ['Peanut sauce', true]])
  })

  it('uses one batch for two dinners that share the recipe, in day order', () => {
    const { home, fries, tacos, burgers } = sharedFries()
    const [monday] = plan(home, tacos, '2026-12-14')
    const [tuesday] = plan(home, burgers, '2026-12-15')
    makeBatch(home, fries)
    const sides = recipesToCook(home.db, home.householdId, '2026-12-14', '2026-12-15')
    expect([monday!, tuesday!].map((plannedId) => sides.get(plannedId)![1]!).map((r) => [r.fromBatch, r.fresh.ingredients.map((i) => i.amount)])).toEqual([[2, []], [0, [500, 2]]])
    const tripId = home.addTrip()
    expect(home.shopping(tripId).items.find((i) => i.name === 'Potatoes')!.dinners.map((d) => d.name)).toEqual(['Burgers'])
  })

  it('still buys a recipe’s ingredients when something with its name is in stock', () => {
    const home = testHousehold()
    const salsa = addRecipe(home, 'Salsa', 2, [{ food: 'Tomatoes', amount: 3 }])
    plan(home, addDinner(home, 'Tacos', [{ label: 'Sauce', recipeId: salsa }]), '2026-12-13')
    home.run(home.alex, 'addPantryItem', { name: 'Salsa', trackBy: 'level', level: 'in' })
    expect(amounts(home, home.addTrip())).toEqual({ Tomatoes: 3 })
  })

  it('keeps bought salsa apart from a batch of the salsa recipe', () => {
    const home = testHousehold()
    const salsa = addRecipe(home, 'Salsa', 2, [{ food: 'Tomatoes', amount: 3 }])
    plan(home, addDinner(home, 'Tacos', [{ label: 'Sauce', recipeId: salsa }]), '2026-12-13', '2026-12-14')
    makeBatch(home, salsa)
    stock(home, 'Salsa', 5)
    expect(amounts(home, home.addTrip())).toEqual({ Tomatoes: 3 })
    expect(read(home.db, home.alex, 'recipe', { recipeId: salsa }, home.now).servingsLeft).toBe(2)
  })

  it('counts the days before the trip, because they use the batch first', () => {
    const { home, sauce } = wings(6, ['2026-12-02', '2026-12-03', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16'])
    makeBatch(home, sauce)
    expect(amounts(home, home.addTrip()).Peanuts).toBe(300)
  })

  it('buys the ingredients again when the batch turns out smaller or is gone, and not when that is undone', () => {
    const { home, sauce } = wings(8)
    const tripId = home.addTrip()
    makeBatch(home, sauce)
    expect(remade(home, tripId)).not.toHaveProperty('Peanuts')
    const pantryItemId = pantryId(home, 'Peanut sauce')
    const { id } = home.run(home.alex, 'setPantryStock', { pantryItemId, dinnersLeft: 0 })
    expect(remade(home, tripId).Peanuts).toBe(400)
    home.run(home.alex, 'undo', { mutationId: id })
    expect(remade(home, tripId)).not.toHaveProperty('Peanuts')
    home.run(home.alex, 'removePantryItem', { pantryItemId })
    expect(remade(home, tripId).Peanuts).toBe(400)
  })

  it('takes a batch from its ingredients, then servings from the batch each time a dinner is cooked', () => {
    const { home, sauce, days } = wings(8)
    stock(home, 'Peanuts', 3)
    stock(home, 'Chicken wings', 2)
    home.setNow(NOON + DAY)
    const batchId = makeBatch(home, sauce)
    expect(home.pantry()).toEqual({ 'Peanut sauce': 8, Peanuts: 2, 'Chicken wings': 2 })
    expect(read(home.db, home.alex, 'batch', { batchId }, home.now).left.map((l) => [l.name, l.dinnersLeft])).toEqual([['Peanut sauce', 8], ['Peanuts', 2]])
    home.setNow(NOON + 12 * DAY)
    cook(home, days[0]!)
    expect(home.pantry()).toEqual({ 'Peanut sauce': 6, Peanuts: 2, 'Chicken wings': 1 })
    expect(read(home.db, home.alex, 'rating', { plannedId: days[0]! }, home.now).left.map((l) => l.name).sort()).toEqual(['Chicken wings', 'Peanut sauce'])
    home.run(home.alex, 'undoCooked', { plannedId: days[0]! })
    home.run(home.alex, 'undoBatch', { batchId })
    expect(home.pantry()).toEqual({ Peanuts: 3, 'Chicken wings': 2 })
  })

  it.each(['batch', 'dinner', 'dinner cooked before recipes moved'])('takes a fresh recipe’s food off a purchase that syncs after the %s', (kind) => {
    const { home, sauce, days } = wings(2)
    const tripId = home.addTrip('2026-12-12')
    const itemId = home.addItem(tripId, 'Peanuts')
    home.setNow(NOON + 12 * DAY)
    if (kind === 'batch') makeBatch(home, sauce)
    else if (kind === 'dinner') cook(home, days[0]!)
    else {
      const recipe = (food: string) => ({ ingredients: [{ id: randomUUID(), food, amount: 1, unit: '' }], steps: [] })
      const cooked = { name: 'Wings', servings: 2, recipe: recipe('Chicken wings'), sauces: [{ sauceId: sauce, name: 'Peanut sauce', makes: 1, isFresh: true, recipe: recipe('Peanuts') }] }
      home.db.update(schema.plannedDinner).set({ cookedAt: home.now, cookedBy: home.alex.userId, cooked }).where(eq(schema.plannedDinner.id, days[0]!)).run()
    }
    home.setNow(NOON + 13 * DAY)
    home.run(home.sam, 'tickItem', { itemId, seen: [] }, { at: NOON + 11 * DAY, seenAt: NOON + 10 * DAY })
    const needed = home.shopping(tripId).items.find((i) => i.id === itemId)!.covers
    expect(home.pantry().Peanuts ?? 0).toBe(Math.max(1, needed) - 1)
  })
})

describe('rating', () => {
  /** Tacos with Fries cooked today, and Burgers with the same Fries not cooked. */
  function cookedTacos() {
    const { home, fries, tacos, burgers } = sharedFries()
    const [plannedId] = plan(home, tacos, '2026-12-01')
    cook(home, plannedId!)
    const mainOf = (dinnerId: string) => read(home.db, home.alex, 'dinner', { dinnerId }, home.now).recipes[0]!.recipeId
    return { home, fries, burgers, plannedId: plannedId!, tacosMain: mainOf(tacos), burgersMain: mainOf(burgers) }
  }

  it('suggests only shared recipes and preserves a newer save from another phone', () => {
    const { home, fries, plannedId, tacosMain, burgers } = cookedTacos()
    home.run(home.alex, 'rateDinner', { plannedId, ratings: { [tacosMain]: 5, [fries]: 3 } })
    const [next] = plan(home, burgers, '2026-12-02')
    home.setNow(NOON + DAY)
    cook(home, next!)
    const form = () => read(home.db, home.alex, 'rating', { plannedId: next! }, home.now)
    const { previousRatings } = form()
    expect(previousRatings).toEqual({ [fries]: 3 })
    home.run(home.alex, 'rateDinner', { plannedId: next!, ratings: { [fries]: 1 } })
    home.run(home.alex, 'rateDinner', { plannedId: next!, previousRatings })
    expect(form()).toMatchObject({ previousRatings: {}, recipes: [{ rating: null }, { rating: 1 }] })
    expect(read(home.db, home.alex, 'recipe', { recipeId: fries }, home.now).recipe.rating).toBe(1)
    expect(read(home.db, home.alex, 'rating', { plannedId }, home.now).recipes[1]?.rating).toBe(3)
  })

  it('keeps an easy dinner unrated after clearing the previous stars', () => {
    const { home } = cookedTacos()
    const dinnerId = randomUUID()
    home.run(home.alex, 'addEasyDinner', { dinnerId, name: 'Fish sticks' })
    const [first, next] = plan(home, dinnerId, '2026-12-02', '2026-12-03')
    home.setNow(NOON + 2 * DAY)
    cook(home, first!)
    home.run(home.alex, 'rateDinner', { plannedId: first!, rating: 4 })
    cook(home, next!)
    const form = () => read(home.db, home.alex, 'rating', { plannedId: next! }, home.now)
    expect(form().previousRating).toBe(4)
    home.run(home.alex, 'rateDinner', { plannedId: next!, previousRating: 4 })
    expect(form().rating).toBe(4)
    home.run(home.alex, 'rateDinner', { plannedId: next!, rating: null })
    expect(form()).toMatchObject({ previousRating: null, rating: null })
  })

  it('rates each recipe cooked that day', () => {
    const { home, fries, plannedId, tacosMain } = cookedTacos()
    home.run(home.alex, 'rateDinner', { plannedId, ratings: { [tacosMain]: 5, [fries]: null }, note: 'Crispy' })
    home.run(home.alex, 'rateDinner', { plannedId, ratings: { [tacosMain]: 4, [fries]: 2 }, note: 'Crispy' })
    expect(read(home.db, home.alex, 'rating', { plannedId }, home.now)).toMatchObject({
      note: 'Crispy',
      recipes: [{ recipeId: tacosMain, label: 'Main', name: 'Tacos', rating: 4 }, { recipeId: fries, label: 'Side', name: 'Fries', rating: 2 }],
    })
  })

  it('keeps the other recipes stars when one is re-rated or cleared', () => {
    const { home, fries, plannedId, tacosMain } = cookedTacos()
    const stars = () => read(home.db, home.alex, 'rating', { plannedId }, home.now).recipes.map((r) => r.rating)
    home.run(home.alex, 'rateDinner', { plannedId, ratings: { [tacosMain]: 5, [fries]: 3 } })
    home.run(home.alex, 'rateDinner', { plannedId, ratings: { [fries]: 4 } })
    expect(stars()).toEqual([5, 4])
    home.run(home.alex, 'rateDinner', { plannedId, ratings: { [tacosMain]: null } })
    expect(stars()).toEqual([null, 4])
  })

  it('keeps the stars when only the note is corrected', () => {
    const { home, fries, plannedId, tacosMain } = cookedTacos()
    home.run(home.alex, 'rateDinner', { plannedId, ratings: { [tacosMain]: 5, [fries]: 3 } })
    const easyId = randomUUID()
    home.run(home.alex, 'addEasyDinner', { dinnerId: easyId, name: 'Fish sticks' })
    const [easyDay] = plan(home, easyId, '2026-12-02')
    home.setNow(NOON + DAY)
    cook(home, easyDay!)
    home.run(home.alex, 'rateDinner', { plannedId: easyDay!, rating: 2 })
    home.run(home.alex, 'rateDinner', { plannedId, note: 'Needs salt' })
    home.run(home.alex, 'rateDinner', { plannedId: easyDay!, note: 'Needs salt' })
    expect(read(home.db, home.alex, 'rating', { plannedId }, home.now)).toMatchObject({ note: 'Needs salt', recipes: [{ rating: 5 }, { rating: 3 }] })
    expect(read(home.db, home.alex, 'rating', { plannedId: easyDay! }, home.now)).toMatchObject({ note: 'Needs salt', rating: 2 })
  })

  it('keeps the note when only the stars are corrected', () => {
    const { home, fries, plannedId, tacosMain } = cookedTacos()
    home.run(home.alex, 'rateDinner', { plannedId, note: 'Crispy' })
    home.run(home.alex, 'rateDinner', { plannedId, ratings: { [tacosMain]: 5, [fries]: 3 } })
    expect(read(home.db, home.alex, 'rating', { plannedId }, home.now)).toMatchObject({ note: 'Crispy', recipes: [{ rating: 5 }, { rating: 3 }] })
  })

  it('gives a dinner the average stars of its recipes that have any, and an easy dinner its own', () => {
    const { home, fries, plannedId, tacosMain } = cookedTacos()
    home.run(home.alex, 'rateDinner', { plannedId, ratings: { [tacosMain]: 5, [fries]: 3 } })
    const easyId = randomUUID()
    home.run(home.alex, 'addEasyDinner', { dinnerId: easyId, name: 'Fish sticks' })
    const [easyDay] = plan(home, easyId, '2026-12-02')
    home.setNow(NOON + DAY)
    cook(home, easyDay!)
    home.run(home.alex, 'rateDinner', { plannedId: easyDay!, rating: 2 })
    expect(Object.fromEntries(read(home.db, home.alex, 'dinners', {}, home.now).map((d) => [d.name, d.rating]))).toEqual({ Tacos: 4, Burgers: 3, 'Fish sticks': 2 })
  })

  it('drops the stars of a recipe no longer cooked that day', () => {
    const { home, fries, plannedId, tacosMain } = cookedTacos()
    home.run(home.alex, 'rateDinner', { plannedId, ratings: { [tacosMain]: 4, [fries]: 5 } })
    home.run(home.alex, 'undoCooked', { plannedId })
    const { dinnerId } = read(home.db, home.alex, 'rating', { plannedId }, home.now)
    home.run(home.alex, 'setRecipes', { dinnerId, plannedId, scope: 'day', recipes: [{ label: 'Main', recipeId: tacosMain }, { label: 'Side', recipeId: addRecipe(home, 'Salad', 2, []) }] })
    cook(home, plannedId)
    const stars = (recipeId: string) => read(home.db, home.alex, 'recipe', { recipeId }, home.now).recipe.rating
    expect([stars(tacosMain), stars(fries)]).toEqual([4, 0])
  })

  it.each<[string, (home: Home, plannedId: string, dinnerId: string) => unknown]>([
    ['stars for a whole dinner made from recipes', (home, plannedId) => home.tryRun(home.alex, 'rateDinner', { plannedId, rating: 4, note: 'Crispy' })],
    ['a dinner field it no longer has', (home, _, dinnerId) => home.tryRun(home.alex, 'updateDinner', { dinnerId, note: 'Crispy', source: 'Old book' } as never)],
  ])('refuses %s from an old app, and saves nothing of it', (_, send) => {
    const { home, plannedId } = cookedTacos()
    const { dinnerId } = read(home.db, home.alex, 'rating', { plannedId }, home.now)
    expect(send(home, plannedId, dinnerId)).toMatchObject({ ok: false, code: 'bad-input' })
    expect([read(home.db, home.alex, 'rating', { plannedId }, home.now).note, read(home.db, home.alex, 'dinner', { dinnerId }, home.now).dinner.note]).toEqual(['', ''])
  })

  it.each<[string, string, (home: Home, plannedId: string, burgersMain: string, tacosMain: string) => unknown]>([
    ['a recipe not cooked that day', 'bad-input', (home, plannedId, burgersMain) => home.tryRun(home.alex, 'rateDinner', { plannedId, ratings: { [burgersMain]: 4 } })],
    ['a day not cooked yet', 'not-cooked', (home, _, __, tacosMain) => {
      const dinnerId = read(home.db, home.alex, 'dinners', {}, home.now).find((d) => d.name === 'Tacos')!.id
      const [later] = plan(home, dinnerId, '2026-12-20')
      return home.tryRun(home.alex, 'rateDinner', { plannedId: later!, ratings: { [tacosMain]: 4 } })
    }],
  ])('refuses stars for %s', (_, code, rate) => {
    const { home, plannedId, burgersMain, tacosMain } = cookedTacos()
    expect(rate(home, plannedId, burgersMain, tacosMain)).toMatchObject({ ok: false, code })
  })
})

describe('measures', () => {
  it('starts loose, changes with updateRecipe, and survives other changes', () => {
    const home = testHousehold()
    const recipeId = addRecipe(home, 'Pancakes', 2, [{ food: 'Flour', amount: 1, unit: 'cup' }])
    const measures = () => read(home.db, home.alex, 'recipe', { recipeId }, home.now).recipe.measures
    expect(measures()).toBe('loose')
    home.run(home.alex, 'updateRecipe', { recipeId, measures: 'exact' })
    expect(measures()).toBe('exact')
    home.run(home.alex, 'updateRecipe', { recipeId, note: 'Good' })
    expect(measures()).toBe('exact')
  })
})

it('keeps batch portions until confirmation and preserves meal size after settings change', () => {
  const home = testHousehold()
  const recipeId = randomUUID()
  home.run(home.alex, 'addRecipe', { recipeId, name: 'Roast chicken', servings: 6, recipe: { ingredients: [], steps: [] } })
  home.run(home.alex, 'setHouseholdServings', { servings: 4 })
  makeBatch(home, recipeId)
  const pantry = () => read(home.db, home.alex, 'pantry', {}, home.now).items.find((i) => i.name === 'Roast chicken')!
  const pantryItemId = pantry().id
  expect(pantry()).toMatchObject({ dinnersLeft: 6, batchEstimate: { portions: 6, size: 4, meals: 1.5 } })
  home.run(home.alex, 'setPantryStock', { pantryItemId, dinnersLeft: 5 })
  expect(home.tryRun(home.alex, 'confirmBatch', { pantryItemId, expectedPortions: 6, size: 4, meals: 1.5 })).toMatchObject({ ok: false, code: 'changed-since' })
  home.run(home.alex, 'confirmBatch', { pantryItemId, expectedPortions: 5, size: 4, meals: 1.5 })
  home.run(home.alex, 'setHouseholdServings', { servings: 2 })
  expect(pantry()).toMatchObject({ dinnersLeft: 6, mealSize: 4, mealsLeft: 1.5, batchEstimate: null })
})
