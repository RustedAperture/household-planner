import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { read } from '../index'
import { DAY, NOON, testHousehold } from './household.testing'
import { compareList, tripsOf } from './trips'

type Home = ReturnType<typeof testHousehold>

const BROWNIES = [
  { food: 'Eggs', amount: 2 },
  { food: 'Flour', amount: 200, unit: 'g' },
  { food: 'Chocolate chips', amount: 1, unit: 'cup' },
]
// Nothing the pantry asks about, so the list buys all of it.
const COOKIES = [
  { food: 'Chocolate chips', amount: 1, unit: 'cup' },
  { food: 'Walnuts', amount: 100, unit: 'g' },
]

const addRecipe = (home: Home, name = 'Brownies', ingredients: { food: string; amount?: number; unit?: string }[] = BROWNIES, servings = 2) => {
  const recipeId = randomUUID()
  home.run(home.alex, 'addRecipe', { recipeId, name, servings, recipe: { ingredients, steps: [] } })
  return recipeId
}

const putOnTrip = (home: Home, recipeId: string) => {
  const bakeId = randomUUID()
  home.run(home.alex, 'putOnTrip', { bakeId, recipeId })
  return bakeId
}
const forWhat = (home: Home, tripId: string) => Object.fromEntries(home.shopping(tripId).items.map((i) => [i.name, i.dinners.map((d) => d.name)]))
const offered = (home: Home, tripId: string) => read(home.db, home.alex, 'listChanges', { tripId }, home.now)
const latest = (home: Home, recipeId: string) => read(home.db, home.alex, 'recipe', { recipeId }, home.now).bake

describe('a recipe on a trip', () => {
  it('puts what a recipe needs on the list, for that recipe, once the list is updated', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const recipeId = addRecipe(home, 'Cookies', COOKIES)
    const bakeId = putOnTrip(home, recipeId)
    expect(forWhat(home, tripId)).toEqual({})
    home.remake(tripId)
    expect(forWhat(home, tripId)).toEqual({ 'Chocolate chips': ['Cookies'], Walnuts: ['Cookies'] })
    expect(home.shopping(tripId).items.find((i) => i.name === 'Walnuts')!.dinners).toEqual([{ plannedId: bakeId, bakingId: recipeId, day: '2026-12-12', name: 'Cookies', amount: 100, unit: 'g' }])
  })

  it('checks the pantry as it does for a dinner with the same recipe', () => {
    const asDinner = testHousehold()
    const dinnerTrip = asDinner.addTrip()
    asDinner.run(asDinner.alex, 'addPantryItem', { name: 'Eggs', trackBy: 'dinners', dinnersLeft: 3 })
    asDinner.run(asDinner.alex, 'addPantryItem', { name: 'Flour', trackBy: 'level', level: 'in' })
    asDinner.run(asDinner.alex, 'planDinner', { day: '2026-12-13', dinnerId: asDinner.addDinner('Brownies', BROWNIES) })
    const onTrip = testHousehold()
    const recipeTrip = onTrip.addTrip()
    onTrip.run(onTrip.alex, 'addPantryItem', { name: 'Eggs', trackBy: 'dinners', dinnersLeft: 3 })
    onTrip.run(onTrip.alex, 'addPantryItem', { name: 'Flour', trackBy: 'level', level: 'in' })
    putOnTrip(onTrip, addRecipe(onTrip))
    const plan = (home: Home, tripId: string) => {
      const { ask, atHome, add } = compareList(home.db, home.alex.householdId, tripsOf(home.db, home.alex.householdId).find((t) => t.id === tripId)!, home.now)
      return { ask: ask.map((a) => a.foodKey), atHome: atHome.map((a) => a.foodKey), add: add.map((a) => a.foodKey) }
    }
    expect(plan(onTrip, recipeTrip)).toEqual(plan(asDinner, dinnerTrip))
  })

  it('names the dinner and the recipe on one item when both need it', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: home.addDinner('Salad', [{ food: 'Walnuts', amount: 50, unit: 'g' }]) })
    putOnTrip(home, addRecipe(home, 'Cookies', COOKIES))
    home.remake(tripId)
    expect(forWhat(home, tripId).Walnuts).toEqual(['Cookies', 'Salad'])
  })

  it('buys it once when a planned day lists it too, because making it leaves a batch for that day', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const recipeId = addRecipe(home, 'Cookies', COOKIES, 8)
    const dinnerId = randomUUID()
    home.run(home.alex, 'addDinner', { dinnerId, name: 'Soup and cookies', type: 'Carb', recipes: [{ label: 'Dessert', recipeId }] })
    home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId })
    putOnTrip(home, recipeId)
    home.remake(tripId)
    expect(Object.fromEntries(home.shopping(tripId).items.map((i) => [i.name, i.amount]))).toEqual({ 'Chocolate chips': 1, Walnuts: 100 })
  })

  it('leaves the batch it will make to the trip’s days, not to a day before the trip', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const recipeId = addRecipe(home, 'Cookies', COOKIES, 2)
    const dinnerId = randomUUID()
    home.run(home.alex, 'addDinner', { dinnerId, name: 'Soup and cookies', type: 'Carb', recipes: [{ label: 'Dessert', recipeId }] })
    for (const day of ['2026-12-11', '2026-12-13']) home.run(home.alex, 'planDinner', { day, dinnerId })
    putOnTrip(home, recipeId)
    home.remake(tripId)
    expect(Object.fromEntries(home.shopping(tripId).items.map((i) => [i.name, i.amount]))).toEqual({ 'Chocolate chips': 1, Walnuts: 100 })
  })

  it('offers to take its items off when the recipe is taken off the trip', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const bakeId = putOnTrip(home, addRecipe(home, 'Cookies', COOKIES))
    home.remake(tripId)
    home.run(home.alex, 'takeOffTrip', { bakeId })
    expect(offered(home, tripId).remove.map((r: { name: string }) => r.name).sort()).toEqual(['Chocolate chips', 'Walnuts'])
  })

  it.each<[string, (home: Home) => string, string]>([
    ['with no trip to shop on', (home) => addRecipe(home), 'no-trip'],
    ['twice on one trip', (home) => {
      home.addTrip()
      const recipeId = addRecipe(home)
      putOnTrip(home, recipeId)
      return recipeId
    }, 'already-on-trip'],
  ])('refuses to put a recipe on a trip %s', (_, setUp, code) => {
    const home = testHousehold()
    const recipeId = setUp(home)
    expect(home.tryRun(home.alex, 'putOnTrip', { bakeId: randomUUID(), recipeId })).toMatchObject({ ok: false, code })
  })

  it('keeps a recipe on a trip whose shopping is done', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const bakeId = putOnTrip(home, addRecipe(home))
    home.run(home.alex, 'finishTrip', { tripId, isDone: true })
    expect(home.tryRun(home.alex, 'takeOffTrip', { bakeId })).toMatchObject({ ok: false, code: 'changed-since' })
  })
})

describe('made it', () => {
  const madeHome = () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    home.run(home.alex, 'addPantryItem', { name: 'Eggs', trackBy: 'dinners', dinnersLeft: 6 })
    const recipeId = addRecipe(home)
    const bakeId = putOnTrip(home, recipeId)
    return { home, tripId, recipeId, bakeId }
  }

  it('takes one off what the pantry counts, adds nothing when no dinner lists the recipe, and undo puts it back', () => {
    const { home, recipeId, bakeId } = madeHome()
    expect(home.run(home.alex, 'markMade', { recipeId }).value).toEqual({ bakeId })
    expect(home.pantry()).toEqual({ Eggs: 5 })
    home.run(home.alex, 'undoMade', { bakeId })
    expect(home.pantry()).toEqual({ Eggs: 6 })
  })

  it('puts a batch of its servings in the pantry when a dinner lists the recipe, and undo takes both back', () => {
    const home = testHousehold()
    home.addTrip()
    home.run(home.alex, 'addPantryItem', { name: 'Eggs', trackBy: 'dinners', dinnersLeft: 6 })
    const recipeId = addRecipe(home, 'Brownies', BROWNIES, 8)
    home.run(home.alex, 'addDinner', { dinnerId: randomUUID(), name: 'Steak and brownies', type: 'Protein', recipes: [{ label: 'Dessert', recipeId }] })
    const bakeId = putOnTrip(home, recipeId)
    home.run(home.alex, 'markMade', { recipeId })
    expect(home.pantry()).toEqual({ Eggs: 5, Brownies: 8 })
    expect(read(home.db, home.alex, 'recipe', { recipeId }, home.now).servingsLeft).toBe(8)
    home.run(home.alex, 'undoMade', { bakeId })
    expect(home.pantry()).toEqual({ Eggs: 6 })
  })

  it('needs nothing more on the list once made', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const recipeId = addRecipe(home, 'Cookies', COOKIES)
    putOnTrip(home, recipeId)
    home.run(home.alex, 'markMade', { recipeId })
    expect(offered(home, tripId).add).toEqual([])
  })

  it('works after the shopping is done', () => {
    const { home, tripId, recipeId } = madeHome()
    home.run(home.alex, 'finishTrip', { tripId, isDone: true })
    home.run(home.alex, 'markMade', { recipeId })
    expect(home.pantry().Eggs).toBe(5)
  })

  it('marks the latest trip when the recipe is on two', () => {
    const home = testHousehold()
    const recipeId = addRecipe(home)
    home.addTrip('2026-12-05')
    const older = putOnTrip(home, recipeId)
    home.setNow(NOON + 6 * DAY)
    home.addTrip('2026-12-12')
    const later = putOnTrip(home, recipeId)
    expect(home.run(home.alex, 'markMade', { recipeId }).value).toEqual({ bakeId: later })
    expect(latest(home, recipeId)).toMatchObject({ id: later, bakedAt: home.now })
    expect(older).not.toBe(later)
  })

  it.each<[string, (home: Home, recipeId: string, bakeId: string) => unknown, string]>([
    ['making a recipe that is on no trip', (home) => home.tryRun(home.alex, 'markMade', { recipeId: addRecipe(home, 'Muffins') }), 'not-on-trip'],
    ['taking a made recipe off its trip', (home, recipeId, bakeId) => {
      home.run(home.alex, 'markMade', { recipeId })
      return home.tryRun(home.alex, 'takeOffTrip', { bakeId })
    }, 'made'],
  ])('refuses %s', (_, act, code) => {
    const { home, recipeId, bakeId } = madeHome()
    expect(act(home, recipeId, bakeId)).toMatchObject({ ok: false, code })
  })

  it('uses a swapped food for the recipe it was bought for', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const recipeId = addRecipe(home, 'Cookies', COOKIES)
    putOnTrip(home, recipeId)
    home.remake(tripId)
    const itemId = home.shopping(tripId).items.find((i) => i.name === 'Walnuts')!.id
    home.run(home.alex, 'swapItem', { itemId, name: 'Pecans' })
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    expect(home.pantry()).toEqual({ Pecans: 1 })
    expect(offered(home, tripId).add).toEqual([])
    home.run(home.alex, 'markMade', { recipeId })
    expect(home.pantry()).toEqual({})
  })

  it('can go on the same trip again once it is made', () => {
    const { home, recipeId, bakeId } = madeHome()
    home.run(home.alex, 'markMade', { recipeId })
    home.setNow(NOON + DAY / 24)
    const again = putOnTrip(home, recipeId)
    expect(again).not.toBe(bakeId)
    expect(latest(home, recipeId)).toMatchObject({ id: again, bakedAt: null })
  })

  it('takes what a purchase that syncs after it was made was for', () => {
    const home = testHousehold()
    const tripId = home.addTrip('2026-12-12')
    const recipeId = addRecipe(home, 'Cookies', COOKIES)
    putOnTrip(home, recipeId)
    home.remake(tripId)
    const itemId = home.shopping(tripId).items.find((i) => i.name === 'Walnuts')!.id
    home.setNow(NOON + 12 * DAY)
    const { bakeId } = home.run(home.alex, 'markMade', { recipeId }).value
    home.setNow(NOON + 13 * DAY)
    home.run(home.sam, 'tickItem', { itemId, seen: [] }, { at: NOON + 11 * DAY, seenAt: NOON + 10 * DAY })
    const needed = home.shopping(tripId).items.find((i) => i.id === itemId)!.covers
    expect(needed).toBe(1)
    expect(home.pantry().Walnuts ?? 0).toBe(0)
    home.run(home.alex, 'undoMade', { bakeId })
    expect(home.pantry().Walnuts).toBe(1)
  })
})

it('moves a half-meal to the earliest plan and scales shopping without touching a typed quantity', () => {
  const home = testHousehold()
  const recipeId = addRecipe(home, 'Chicken', [{ food: 'Lemon', amount: 4 }], 4)
  home.run(home.alex, 'setHouseholdServings', { servings: 4 })
  home.run(home.alex, 'makeBatch', { batchId: randomUUID(), recipeId })
  const stock = read(home.db, home.alex, 'pantry', {}, home.now).items.find((i) => i.name === 'Chicken')!
  home.run(home.alex, 'confirmBatch', { pantryItemId: stock.id, expectedPortions: 4, size: 4, meals: 0.5 })
  const tripId = home.addTrip()
  const plan = (day: string, stockLimits?: Record<string, number>) => home.run(home.alex, 'planRecipes', { day, recipeIds: [recipeId], mainRecipeId: recipeId, category: 'Protein', stockLimits }).value.plannedId as string
  const friday = plan('2026-12-18')
  const lemon = () => home.shopping(tripId).items.find((i) => i.name === 'Lemon')
  expect(lemon()?.amount).toBe(2)
  const wednesday = plan('2026-12-09')
  const fromBatch = (plannedId: string) => read(home.db, home.alex, 'dinner', { plannedId }, home.now).recipes[0]!.fromBatch
  expect([fromBatch(wednesday), fromBatch(friday), lemon()?.amount]).toEqual([2, 0, 4])
  home.run(home.alex, 'updateItem', { itemId: lemon()!.id, amount: 10 })
  plan('2026-12-09', { [recipeId]: 0 })
  expect([fromBatch(wednesday), fromBatch(friday), lemon()?.amount]).toEqual([0, 2, 10])
})

it('uses tracked sides and shops for the remainder when guest servings need extra', () => {
  const home = testHousehold()
  home.run(home.alex, 'setHouseholdServings', { servings: 2 })
  const chicken = addRecipe(home, 'Chicken', [])
  const fries = randomUUID()
  home.run(home.alex, 'addRecipe', { recipeId: fries, name: 'Frozen fries', category: 'Easy', isStockTracked: true, recipe: { ingredients: [], steps: [] } })
  home.run(home.alex, 'addPantryItem', { name: 'Frozen fries', dinnersLeft: 1.5 })
  const tripId = home.addTrip()
  const { plannedId } = home.run(home.alex, 'planRecipes', { day: '2026-12-13', recipeIds: [chicken, fries], mainRecipeId: chicken, servings: 4, category: 'Protein' }).value
  expect(read(home.db, home.alex, 'dinner', { plannedId }, home.now).recipes[1]?.fromBatch).toBe(3)
  expect(home.shopping(tripId).items).toMatchObject([{ name: 'Frozen fries', amount: 0.5, covers: 0.5 }])
  const itemId = home.shopping(tripId).items[0]!.id
  home.run(home.alex, 'tickItem', { itemId, seen: [] })
  expect(read(home.db, home.alex, 'pantry', {}, home.now).items.find((i) => i.name === 'Frozen fries')?.mealsLeft).toBe(2)
  home.setNow(NOON + 12 * DAY)
  home.run(home.alex, 'markCooked', { plannedId })
  expect(read(home.db, home.alex, 'pantry', {}, home.now).items.some((i) => i.name === 'Frozen fries')).toBe(false)
  expect(read(home.db, home.alex, 'rating', { plannedId }, home.now).left).toMatchObject([{ name: 'Frozen fries', mealsLeft: 0 }])
  home.run(home.alex, 'undoCooked', { plannedId })
  expect(read(home.db, home.alex, 'pantry', {}, home.now).items.find((i) => i.name === 'Frozen fries')?.mealsLeft).toBe(2)
})

it('removes the generated need on a later trip when another trip buys the stock first', () => {
  const home = testHousehold()
  const earlier = randomUUID()
  home.run(home.alex, 'createTrip', { tripId: earlier, shopOn: '2026-12-05', firstDinner: '2026-12-06', lastDinner: '2026-12-12' })
  const later = home.addTrip()
  home.run(home.alex, 'setHouseholdServings', { servings: 2 })
  const recipeId = randomUUID()
  home.run(home.alex, 'addRecipe', { recipeId, name: 'Frozen fries', category: 'Easy', isStockTracked: true, recipe: { ingredients: [], steps: [] } })
  home.run(home.alex, 'planRecipes', { day: '2026-12-13', recipeIds: [recipeId], mainRecipeId: recipeId })
  expect(home.shopping(later).items.find((row) => row.name === 'Frozen fries')?.amount).toBe(1)
  const itemId = home.addItem(earlier, 'Frozen fries', { department: 'Frozen' })
  home.run(home.alex, 'tickItem', { itemId, seen: [] })
  expect(home.shopping(later).items.find((item) => item.name === 'Frozen fries')).toBeUndefined()
})

it('shops for the ingredients of a stock-tracked homemade recipe', () => {
  const home = testHousehold()
  const recipeId = randomUUID()
  home.run(home.alex, 'addRecipe', { recipeId, name: 'Quick mash', category: 'Easy', isStockTracked: true, recipe: { ingredients: [{ food: 'Potatoes', amount: 400, unit: 'g' }], steps: [] } })
  const trip = home.addTrip()
  home.run(home.alex, 'planRecipes', { day: '2026-12-13', recipeIds: [recipeId], mainRecipeId: recipeId })
  expect(home.shopping(trip).items.map((item) => [item.name, item.amount])).toEqual([['Potatoes', 400]])
})

it.each([0, 0.5])('accounts for an earlier offline purchase after cooking with %s meals in stock', (atHome) => {
  const home = testHousehold()
  const recipeId = randomUUID()
  home.run(home.alex, 'setHouseholdServings', { servings: 2 })
  home.run(home.alex, 'addRecipe', { recipeId, name: 'Frozen pizza', category: 'Easy', isStockTracked: true, recipe: { ingredients: [], steps: [] } })
  if (atHome > 0) home.run(home.alex, 'addPantryItem', { name: 'Frozen pizza', dinnersLeft: atHome })
  const trip = home.addTrip()
  const { plannedId } = home.run(home.alex, 'planRecipes', { day: '2026-12-13', recipeIds: [recipeId], mainRecipeId: recipeId }).value
  const item = home.shopping(trip).items.find((row) => row.name === 'Frozen pizza')!
  const boughtAt = NOON + 11 * DAY
  home.setNow(NOON + 12 * DAY)
  home.run(home.alex, 'markCooked', { plannedId })
  home.run(home.alex, 'updateRecipe', { recipeId, isStockTracked: false })
  home.run(home.alex, 'tickItem', { itemId: item.id, seen: [] }, { at: boughtAt, seenAt: boughtAt })
  const stock = () => read(home.db, home.alex, 'pantry', {}, home.now).items.find((i) => i.name === 'Frozen pizza')?.mealsLeft ?? 0
  expect(stock()).toBe(0)
  home.run(home.alex, 'undoCooked', { plannedId })
  expect(stock()).toBe(1)
})

it.each([true, false])('uses a ready-made substitute when it syncs before cooking: %s', (isSyncedBeforeCooking) => {
  const home = testHousehold()
  const recipeId = randomUUID()
  home.run(home.alex, 'setHouseholdServings', { servings: 2 })
  home.run(home.alex, 'addRecipe', { recipeId, name: 'Frozen pizza', category: 'Easy', isStockTracked: true, recipe: { ingredients: [], steps: [] } })
  const tripId = home.addTrip()
  const { plannedId } = home.run(home.alex, 'planRecipes', { day: '2026-12-13', recipeIds: [recipeId], mainRecipeId: recipeId }).value
  const itemId = home.shopping(tripId).items[0]!.id
  home.run(home.alex, 'swapItem', { itemId, name: 'Frozen calzone' })
  const boughtAt = NOON + 11 * DAY
  const buy = () => home.run(home.alex, 'tickItem', { itemId, seen: [] }, { at: boughtAt, seenAt: boughtAt })
  home.setNow(boughtAt)
  if (isSyncedBeforeCooking) {
    buy()
    expect(home.shopping(tripId).items.map((i) => i.name)).toEqual(['Frozen calzone'])
  }
  home.setNow(NOON + 12 * DAY)
  home.run(home.alex, 'markCooked', { plannedId })
  if (!isSyncedBeforeCooking) buy()
  expect(home.pantry()).toEqual({})
  expect(read(home.db, home.alex, 'rating', { plannedId }, home.now).left).toMatchObject([{ name: 'Frozen calzone', mealsLeft: 0 }])
  home.run(home.alex, 'undoCooked', { plannedId })
  expect(home.pantry()).toEqual({ 'Frozen calzone': 1 })
})

it('updates a later trip after correcting a confirmed receipt', () => {
  const home = testHousehold()
  const earlier = randomUUID()
  home.run(home.alex, 'createTrip', { tripId: earlier, shopOn: '2026-12-05', firstDinner: '2026-12-06', lastDinner: '2026-12-12' })
  const later = home.addTrip()
  home.run(home.alex, 'setHouseholdServings', { servings: 2 })
  const recipeId = randomUUID()
  home.run(home.alex, 'addRecipe', { recipeId, name: 'Frozen pizza', category: 'Easy', isStockTracked: true, recipe: { ingredients: [], steps: [] } })
  home.addItem(earlier, 'Frozen pizza', { amount: 1, department: 'Frozen' })
  const receiptId = home.addReceipt({ tripId: earlier, boughtOn: '2026-12-05', lines: [{ name: 'Frozen pizza', count: 1, cents: 500 }] })
  home.confirm(receiptId)
  home.run(home.alex, 'planRecipes', { day: '2026-12-13', recipeIds: [recipeId], mainRecipeId: recipeId, servings: 4 })
  expect(home.shopping(later).items.map((i) => [i.name, i.amount])).toEqual([['Frozen pizza', 1]])
  const receipt = read(home.db, home.alex, 'receipt', { receiptId }, home.now)
  home.run(home.alex, 'saveReceipt', {
    receiptId, version: receipt.version, tripId: earlier, boughtOn: '2026-12-05', store: 'Corner Market', totalCents: 1000,
    lines: [{ id: receipt.lines[0]!.id, name: 'Frozen pizza', count: 2, cents: 1000 }],
  })
  expect(home.pantry()).toEqual({ 'Frozen pizza': 2 })
  expect(home.shopping(later).items).toEqual([])
})
