import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { read, type MutationInputs } from '../index'
import { DAY, NOON, testHousehold } from './household.testing'

type Home = ReturnType<typeof testHousehold>
type Entry = NonNullable<MutationInputs['saveUsual']['recipes']>[number]

function bagels() {
  const home = testHousehold()
  home.run(home.alex, 'saveUsual', { usualId: randomUUID(), area: 'Snacks', name: 'Bagels', kinds: [
    { name: 'Salmon bagel', foods: ['Bagels', 'Cream cheese', 'Smoked salmon'] },
    { name: 'Egg bagel', foods: ['Bagels', 'Eggs'] },
  ] })
  return home
}
const usuals = (home: Home) => read(home.db, home.alex, 'usuals', {}, home.now)
const snack = (home: Home) => usuals(home).items.find((u) => u.area === 'Snacks')!
const breakfast = (home: Home, name: string) => usuals(home).items.filter((u) => u.area === 'Breakfast').find((u) => u.name === name)!
const missing = (home: Home) => Object.fromEntries(snack(home).kinds.map((k) => [k.name, k.missing]))
const names = (home: Home, tripId: string) => home.shopping(tripId).items.map((i) => i.name)

const newRecipe = (label: string, name: string, ingredients: { food: string; isOptional?: boolean }[]): Entry => ({ label, recipeId: randomUUID(), new: { name, recipe: { ingredients, steps: [] } } })
function addBreakfast(home: Home, name: string, recipes: Entry[]) {
  home.run(home.alex, 'saveUsual', { usualId: randomUUID(), area: 'Breakfast', name, recipes })
}
function addRecipe(home: Home, name: string) {
  const recipeId = randomUUID()
  home.run(home.alex, 'addRecipe', { recipeId, name, servings: 4, recipe: { ingredients: [{ food: name }], steps: [] } })
  return recipeId
}

describe('breakfasts and snacks', () => {
  it('says what each kind still needs, through buying and using up', () => {
    const home = bagels()
    const tripId = home.addTrip()
    home.run(home.alex, 'addFoods', { tripId, foods: ['Bagels', 'Cream cheese', 'Smoked salmon'] })
    expect(missing(home)).toEqual({ 'Salmon bagel': ['Bagels', 'Cream cheese', 'Smoked salmon'], 'Egg bagel': ['Bagels', 'Eggs'] })
    for (const item of home.shopping(tripId).items) home.run(home.alex, 'tickItem', { itemId: item.id, seen: [] })
    expect(missing(home)).toEqual({ 'Salmon bagel': [], 'Egg bagel': ['Eggs'] })

    const salmon = snack(home).kinds[0]!.foods[2]!.stock!
    home.run(home.alex, 'setPantryStock', { pantryItemId: salmon.pantryItemId, dinnersLeft: 0 })
    expect(missing(home)['Salmon bagel']).toEqual(['Smoked salmon'])
  })

  it('adds only what is not on the list yet, with the last price and store', () => {
    const home = bagels()
    home.confirm(home.addReceipt({ lines: [{ name: 'Cream cheese', cents: 549 }] }))
    const tripId = home.addTrip()
    home.addItem(tripId, 'Bagel')
    home.run(home.alex, 'addFoods', { tripId, foods: ['Bagels', 'Cream cheese', 'cream cheese'] })
    const { items } = home.shopping(tripId)
    expect(items.map((i) => [i.name, i.quotedCents])).toEqual([['Bagel', null], ['Cream cheese', 549]])
    expect(snack(home).own.isOnList).toBe(true)
  })

  it('puts amounts on the list', () => {
    const home = bagels()
    const tripId = home.addTrip()
    home.run(home.alex, 'addFoods', { tripId, foods: [{ name: 'Eggs', amount: 3, unit: '' }] })
    expect(home.shopping(tripId).items.map((i) => [i.name, i.amount])).toEqual([['Eggs', 3]])
  })

  it('adds plain names as before', () => {
    const home = bagels()
    const tripId = home.addTrip()
    home.run(home.alex, 'addFoods', { tripId, foods: ['Eggs'] })
    expect(home.shopping(tripId).items.map((i) => [i.name, i.amount])).toEqual([['Eggs', null]])
  })

  it('starts a trip with the chosen foods next to what the dinners need', () => {
    const home = bagels()
    home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: home.addDinner('Toast', [{ food: 'Cream cheese', amount: 250, unit: 'g' }]) })
    const tripId = randomUUID()
    home.run(home.alex, 'createTrip', { tripId, shopOn: '2026-12-12', firstDinner: '2026-12-13', lastDinner: '2026-12-26', foods: ['Cream cheese', 'Smoked salmon'] })
    expect(home.shopping(tripId).items.map((i) => [i.name, i.amount])).toEqual([['Cream cheese', 250], ['Smoked salmon', null]])
  })

  it('takes everything it added off again with one undo', () => {
    const home = bagels()
    const tripId = home.addTrip()
    const { id } = home.run(home.alex, 'addFoods', { tripId, foods: ['Bagels', 'Eggs'] })
    home.run(home.alex, 'undo', { mutationId: id })
    expect(names(home, tripId)).toEqual([])
  })

  it('tracks a bought cereal as in stock, not in dinners', () => {
    const home = testHousehold()
    addBreakfast(home, 'Cereal', [newRecipe('Main', 'Cereal', [{ food: 'Cereal' }])])
    const itemId = home.addItem(home.addTrip(), 'Cereal')
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    expect(home.pantry()).toEqual({ Cereal: 'in' })
  })

  it('keeps tracking a breakfast’s food by level after it is renamed', () => {
    const home = testHousehold()
    const usualId = randomUUID()
    const cereal = newRecipe('Main', 'Cereal', [{ food: 'Cereal' }])
    home.run(home.alex, 'saveUsual', { usualId, area: 'Breakfast', name: 'Cereal', recipes: [cereal] })
    home.run(home.alex, 'saveUsual', { usualId, area: 'Breakfast', name: 'Muesli bowl', recipes: [{ label: 'Main', recipeId: cereal.recipeId }] })
    const itemId = home.addItem(home.addTrip(), 'Cereal')
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    expect(home.pantry()).toEqual({ Cereal: 'in' })
  })

  it('tracks a snack saved as a breakfast under the breakfast’s own name', () => {
    const home = testHousehold()
    const usualId = randomUUID()
    home.run(home.alex, 'saveUsual', { usualId, area: 'Snacks', name: 'Cereal' })
    home.run(home.alex, 'saveUsual', { usualId, area: 'Breakfast', name: 'Muesli', recipes: [newRecipe('Main', 'Muesli', [{ food: 'Muesli' }])] })
    const itemId = home.addItem(home.addTrip(), 'Muesli')
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    expect(home.pantry()).toEqual({ Muesli: 'in' })
  })

  it('refuses a repeated recipe without calling it a dinner', () => {
    const home = testHousehold()
    const recipeId = addRecipe(home, 'Bagels')
    const result = home.tryRun(home.alex, 'saveUsual', { usualId: randomUUID(), area: 'Breakfast', name: 'Bagels', recipes: [{ label: 'Main', recipeId }, { label: 'Side', recipeId }] })
    expect(!result.ok && result.message).toBe('Each recipe goes in once.')
  })

  it('uses the next open list, and a past one only if it was never shopped', () => {
    const home = bagels()
    expect(usuals(home).trip).toBeNull()
    const first = home.addTrip('2026-12-12')
    const later = home.addTrip('2026-12-26')
    expect(usuals(home).trip!.id).toBe(first)
    home.setNow(NOON + 13 * DAY)
    expect(usuals(home).trip!.id).toBe(later)
    home.run(home.alex, 'removeTrip', { tripId: later })
    expect(usuals(home).trip!.id).toBe(first)
    home.run(home.alex, 'tickItem', { itemId: home.addItem(first, 'Milk'), seen: [] })
    expect(usuals(home).trip).toBeNull()
  })

  it('keeps what the other person counted when "Used up" is undone', () => {
    const home = testHousehold()
    const { pantryItemId } = home.run(home.alex, 'addPantryItem', { name: 'Smoked salmon', dinnersLeft: 1 }).value
    home.setNow(NOON + 1000)
    const { id } = home.run(home.alex, 'setPantryStock', { pantryItemId, dinnersLeft: 0 })
    home.setNow(NOON + 2000)
    home.run(home.sam, 'setPantryStock', { pantryItemId, dinnersLeft: 3 })
    home.run(home.alex, 'undo', { mutationId: id })
    expect(home.pantry()).toEqual({ 'Smoked salmon': 3 })
  })

  it('does not add to a list that the other person just finished', () => {
    const home = bagels()
    const tripId = home.addTrip()
    home.run(home.sam, 'finishTrip', { tripId, isDone: true })
    expect(home.tryRun(home.alex, 'addFoods', { tripId, foods: ['Bagels'] })).toMatchObject({ ok: false, code: 'changed-since' })
  })

  it('puts what can be eaten now first', () => {
    const home = bagels()
    home.run(home.alex, 'saveUsual', { usualId: randomUUID(), area: 'Snacks', name: 'Yogurt', kinds: [] })
    home.run(home.alex, 'addPantryItem', { name: 'Yogurt' })
    expect(usuals(home).items.map((u) => u.name)).toEqual(['Yogurt', 'Bagels'])
  })

  it('saves a breakfast from library and new recipes', () => {
    const home = testHousehold()
    const toast = addRecipe(home, 'Toast')
    const fruit = newRecipe('Side', 'Fruit salad', [{ food: 'Apples' }])
    addBreakfast(home, 'Toast and fruit', [{ label: 'Main', recipeId: toast }, fruit])
    expect(breakfast(home, 'Toast and fruit').recipes.map((r) => [r.label, r.name])).toEqual([['Main', 'Toast'], ['Side', 'Fruit salad']])
    expect(read(home.db, home.alex, 'recipe', { recipeId: fruit.recipeId }, home.now).recipe.servings).toBe(2)
  })

  it.each([
    ['a breakfast with kinds', (recipeId: string) => ({ area: 'Breakfast', kinds: [{ name: 'Egg bagel', foods: ['Eggs'] }], recipes: [{ label: 'Main', recipeId }] })],
    ['a breakfast with no recipes', () => ({ area: 'Breakfast' })],
    ['a snack with recipes', (recipeId: string) => ({ area: 'Snacks', recipes: [{ label: 'Main', recipeId }] })],
    ['the same recipe twice', (recipeId: string) => ({ area: 'Breakfast', recipes: [{ label: 'Main', recipeId }, { label: 'Side', recipeId }] })],
  ])('refuses %s', (_, fields) => {
    const home = testHousehold()
    const input = { usualId: randomUUID(), name: 'Bagels', ...fields(addRecipe(home, 'Bagels')) } as MutationInputs['saveUsual']
    expect(home.tryRun(home.alex, 'saveUsual', input)).toMatchObject({ ok: false, code: 'bad-input' })
    expect(usuals(home).items).toEqual([])
  })

  it('still gives a breakfast the kinds and own food an app open from before reads', () => {
    const home = testHousehold()
    addBreakfast(home, 'Porridge', [newRecipe('Main', 'Porridge', [{ food: 'Oats' }])])
    home.run(home.alex, 'addPantryItem', { name: 'Porridge' })
    expect(breakfast(home, 'Porridge')).toMatchObject({ kinds: [], own: { name: 'Porridge', isAtHome: true, isOnList: false } })
  })

  it('says what a breakfast needs, from every recipe', () => {
    const home = testHousehold()
    addBreakfast(home, 'Eggs on toast', [
      newRecipe('Main', 'Eggs on toast', [{ food: 'Eggs' }, { food: 'Toast' }]),
      newRecipe('Side', 'Fruit and eggs', [{ food: 'eggs' }, { food: 'Jam', isOptional: true }]),
    ])
    home.run(home.alex, 'addPantryItem', { name: 'Eggs' })
    const { missing, foods } = breakfast(home, 'Eggs on toast')
    expect(missing).toEqual(['Toast'])
    expect(foods.map((f) => [f.name, f.isAtHome])).toEqual([['Eggs', true], ['Toast', false], ['Jam', false]])
  })

  it('is ready to make when everything is at home', () => {
    const home = testHousehold()
    addBreakfast(home, 'Bagel', [newRecipe('Main', 'Bagel', [{ food: 'Bagels' }])])
    addBreakfast(home, 'Yogurt bowl', [newRecipe('Main', 'Yogurt bowl', [{ food: 'Yogurt' }, { food: 'Granola' }])])
    for (const name of ['Yogurt', 'Granola']) home.run(home.alex, 'addPantryItem', { name })
    expect(breakfast(home, 'Yogurt bowl').missing).toEqual([])
    expect(usuals(home).items.map((u) => u.name)).toEqual(['Yogurt bowl', 'Bagel'])
  })

  it('refuses to remove a recipe a breakfast lists, naming it', () => {
    const home = testHousehold()
    const recipeId = addRecipe(home, 'Granola')
    addBreakfast(home, 'Yogurt bowl', [{ label: 'Main', recipeId }])
    const result = home.tryRun(home.alex, 'removeRecipe', { recipeId })
    expect(result).toMatchObject({ ok: false, code: 'is-used' })
    expect(!result.ok && result.message).toContain('Yogurt bowl')
  })
})
