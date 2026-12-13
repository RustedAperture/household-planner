import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { read } from '../index'
import { DAY, NOON, testHousehold } from './household.testing'

type Home = ReturnType<typeof testHousehold>

function bagels() {
  const home = testHousehold()
  home.run(home.alex, 'saveUsual', { usualId: randomUUID(), area: 'Breakfast', name: 'Bagels', kinds: [
    { name: 'Salmon bagel', foods: ['Bagels', 'Cream cheese', 'Smoked salmon'] },
    { name: 'Egg bagel', foods: ['Bagels', 'Eggs'] },
  ] })
  return home
}
const usuals = (home: Home) => read(home.db, home.alex, 'usuals', {}, home.now)
const missing = (home: Home) => Object.fromEntries(usuals(home).items[0]!.kinds.map((k) => [k.name, k.missing]))
const names = (home: Home, tripId: string) => home.shopping(tripId).items.map((i) => i.name)

describe('breakfasts and snacks', () => {
  it('says what each kind still needs, through buying and using up', () => {
    const home = bagels()
    const tripId = home.addTrip()
    home.run(home.alex, 'addFoods', { tripId, foods: ['Bagels', 'Cream cheese', 'Smoked salmon'] })
    expect(missing(home)).toEqual({ 'Salmon bagel': ['Bagels', 'Cream cheese', 'Smoked salmon'], 'Egg bagel': ['Bagels', 'Eggs'] })
    for (const item of home.shopping(tripId).items) home.run(home.alex, 'tickItem', { itemId: item.id, seen: [] })
    expect(missing(home)).toEqual({ 'Salmon bagel': [], 'Egg bagel': ['Eggs'] })

    const salmon = usuals(home).items[0]!.kinds[0]!.foods[2]!.stock!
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
    expect(usuals(home).items[0]!.own.isOnList).toBe(true)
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
    home.run(home.alex, 'saveUsual', { usualId: randomUUID(), area: 'Breakfast', name: 'Cereal', kinds: [] })
    const itemId = home.addItem(home.addTrip(), 'Cereal')
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    expect(home.pantry()).toEqual({ Cereal: 'in' })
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
    home.run(home.alex, 'saveUsual', { usualId: randomUUID(), area: 'Breakfast', name: 'Yogurt', kinds: [] })
    home.run(home.alex, 'addPantryItem', { name: 'Yogurt' })
    expect(usuals(home).items.map((u) => u.name)).toEqual(['Yogurt', 'Bagels'])
  })
})
