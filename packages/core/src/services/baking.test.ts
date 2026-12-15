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

const addBaking = (home: Home, name = 'Brownies', ingredients: { food: string; amount?: number; unit?: string }[] = BROWNIES) => {
  const bakingId = randomUUID()
  home.run(home.alex, 'addBaking', { bakingId, name, recipe: { ingredients, steps: [] } })
  return bakingId
}

const bake = (home: Home, dinnerId: string) => {
  const bakeId = randomUUID()
  home.run(home.alex, 'bakeThisTrip', { bakeId, dinnerId })
  return bakeId
}
const forWhat = (home: Home, tripId: string) => Object.fromEntries(home.shopping(tripId).items.map((i) => [i.name, i.dinners.map((d) => d.name)]))
const offered = (home: Home, tripId: string) => read(home.db, home.alex, 'listChanges', { tripId }, home.now)

describe('baking on a trip', () => {
  it('puts what a recipe needs on the list, for that recipe, once the list is updated', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const bakingId = addBaking(home, 'Cookies', COOKIES)
    const bakeId = bake(home, bakingId)
    expect(forWhat(home, tripId)).toEqual({})
    home.remake(tripId)
    expect(forWhat(home, tripId)).toEqual({ 'Chocolate chips': ['Cookies'], Walnuts: ['Cookies'] })
    expect(home.shopping(tripId).items.find((i) => i.name === 'Walnuts')!.dinners).toEqual([{ plannedId: bakeId, bakingId, day: '2026-12-12', name: 'Cookies', amount: 100, unit: 'g' }])
  })

  it('checks the pantry as it does for a dinner with the same recipe', () => {
    const asDinner = testHousehold()
    const dinnerTrip = asDinner.addTrip()
    asDinner.run(asDinner.alex, 'addPantryItem', { name: 'Eggs', trackBy: 'dinners', dinnersLeft: 3 })
    asDinner.run(asDinner.alex, 'addPantryItem', { name: 'Flour', trackBy: 'level', level: 'in' })
    asDinner.run(asDinner.alex, 'planDinner', { day: '2026-12-13', dinnerId: asDinner.addDinner('Brownies', BROWNIES) })
    const asBaking = testHousehold()
    const bakingTrip = asBaking.addTrip()
    asBaking.run(asBaking.alex, 'addPantryItem', { name: 'Eggs', trackBy: 'dinners', dinnersLeft: 3 })
    asBaking.run(asBaking.alex, 'addPantryItem', { name: 'Flour', trackBy: 'level', level: 'in' })
    bake(asBaking, addBaking(asBaking))
    const plan = (home: Home, tripId: string) => {
      const { ask, atHome, add } = compareList(home.db, home.alex.householdId, tripsOf(home.db, home.alex.householdId).find((t) => t.id === tripId)!, home.now)
      return { ask: ask.map((a) => a.foodKey), atHome: atHome.map((a) => a.foodKey), add: add.map((a) => a.foodKey) }
    }
    expect(plan(asBaking, bakingTrip)).toEqual(plan(asDinner, dinnerTrip))
  })

  it('names the dinner and the baking on one item when both need it', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: home.addDinner('Salad', [{ food: 'Walnuts', amount: 50, unit: 'g' }]) })
    bake(home, addBaking(home, 'Cookies', COOKIES))
    home.remake(tripId)
    expect(forWhat(home, tripId).Walnuts).toEqual(['Cookies', 'Salad'])
  })

  it.each<[string, (home: Home, bakeId: string, bakingId: string) => void]>([
    ['taken off the trip', (home, bakeId) => home.run(home.alex, 'takeOffTrip', { bakeId })],
    ['deleted', (home, _, dinnerId) => home.run(home.alex, 'removeDinner', { dinnerId })],
  ])('offers to take its items off when the recipe is %s', (_, act) => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const bakingId = addBaking(home, 'Cookies', COOKIES)
    const bakeId = bake(home, bakingId)
    home.remake(tripId)
    act(home, bakeId, bakingId)
    expect(offered(home, tripId).remove.map((r: { name: string }) => r.name).sort()).toEqual(['Chocolate chips', 'Walnuts'])
  })

  it.each<[string, (home: Home) => string, string]>([
    ['with no trip to shop on', (home) => addBaking(home), 'no-trip'],
    ['twice on one trip', (home) => {
      home.addTrip()
      const bakingId = addBaking(home)
      bake(home, bakingId)
      return bakingId
    }, 'already-on-trip'],
  ])('refuses to put a recipe on a trip %s', (_, setUp, code) => {
    const home = testHousehold()
    const dinnerId = setUp(home)
    expect(home.tryRun(home.alex, 'bakeThisTrip', { bakeId: randomUUID(), dinnerId })).toMatchObject({ ok: false, code })
  })

  it('keeps baking on a trip whose shopping is done', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const bakeId = bake(home, addBaking(home))
    home.run(home.alex, 'finishTrip', { tripId, isDone: true })
    expect(home.tryRun(home.alex, 'takeOffTrip', { bakeId })).toMatchObject({ ok: false, code: 'changed-since' })
  })
})

describe('baking recipes', () => {
  it('keeps baking on its own list, never with the dinners', () => {
    const home = testHousehold()
    const bakingId = addBaking(home)
    expect(read(home.db, home.alex, 'baking', {}, home.now)).toEqual([{ id: bakingId, name: 'Brownies', photoId: null, bake: null }])
    expect(read(home.db, home.alex, 'dinners', {}, home.now).map((d) => d.id)).not.toContain(bakingId)
  })

  it.each<[string, (home: Home, bakingId: string) => unknown]>([
    ['planning it on a day', (home, dinnerId) => home.tryRun(home.alex, 'planDinner', { day: '2026-12-13', dinnerId })],
    ['giving it sauces', (home, dinnerId) => home.tryRun(home.alex, 'setSauces', { dinnerId, scope: 'all', sauceIds: [] })],
    ['making it a dinner', (home, dinnerId) => home.tryRun(home.alex, 'updateDinner', { dinnerId, type: 'Carb' })],
    ['making several batches', (home, dinnerId) => home.tryRun(home.alex, 'updateDinner', { dinnerId, makes: 4 })],
    ['giving it tags', (home, dinnerId) => home.tryRun(home.alex, 'updateDinner', { dinnerId, tags: ['Italian'] })],
  ])('refuses %s', (_, act) => {
    const home = testHousehold()
    expect(act(home, addBaking(home))).toMatchObject({ ok: false, code: 'bad-type' })
  })
})

describe('baked it', () => {
  const bakedHome = () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    home.run(home.alex, 'addPantryItem', { name: 'Eggs', trackBy: 'dinners', dinnersLeft: 6 })
    const bakingId = addBaking(home)
    const bakeId = bake(home, bakingId)
    return { home, tripId, bakingId, bakeId }
  }

  it('takes one off what the pantry counts, and undo puts it back', () => {
    const { home, bakingId, bakeId } = bakedHome()
    expect(home.run(home.alex, 'markBaked', { dinnerId: bakingId }).value).toEqual({ bakeId })
    expect(home.pantry().Eggs).toBe(5)
    home.run(home.alex, 'undoBaked', { bakeId })
    expect(home.pantry().Eggs).toBe(6)
  })

  it('needs nothing more on the list once baked', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const bakingId = addBaking(home, 'Cookies', COOKIES)
    bake(home, bakingId)
    home.run(home.alex, 'markBaked', { dinnerId: bakingId })
    expect(offered(home, tripId).add).toEqual([])
  })

  it('works after the shopping is done', () => {
    const { home, tripId, bakingId } = bakedHome()
    home.run(home.alex, 'finishTrip', { tripId, isDone: true })
    home.run(home.alex, 'markBaked', { dinnerId: bakingId })
    expect(home.pantry().Eggs).toBe(5)
  })

  it('marks the latest trip when the recipe is on two', () => {
    const home = testHousehold()
    const bakingId = addBaking(home)
    home.addTrip('2026-12-05')
    const older = bake(home, bakingId)
    home.setNow(NOON + 6 * DAY)
    home.addTrip('2026-12-12')
    const later = bake(home, bakingId)
    expect(home.run(home.alex, 'markBaked', { dinnerId: bakingId }).value).toEqual({ bakeId: later })
    expect(read(home.db, home.alex, 'baking', {}, home.now)[0]!.bake).toMatchObject({ id: later, bakedAt: home.now })
    expect(older).not.toBe(later)
  })

  it.each<[string, (home: Home, bakingId: string, bakeId: string) => unknown, string]>([
    ['baking a recipe that is on no trip', (home) => home.tryRun(home.alex, 'markBaked', { dinnerId: addBaking(home, 'Muffins') }), 'not-on-trip'],
    ['taking a baked recipe off its trip', (home, dinnerId, bakeId) => {
      home.run(home.alex, 'markBaked', { dinnerId })
      return home.tryRun(home.alex, 'takeOffTrip', { bakeId })
    }, 'baked'],
  ])('refuses %s', (_, act, code) => {
    const { home, bakingId, bakeId } = bakedHome()
    expect(act(home, bakingId, bakeId)).toMatchObject({ ok: false, code })
  })

  it('uses a swapped food for the baking it was bought for', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const bakingId = addBaking(home, 'Cookies', COOKIES)
    bake(home, bakingId)
    home.remake(tripId)
    const itemId = home.shopping(tripId).items.find((i) => i.name === 'Walnuts')!.id
    home.run(home.alex, 'swapItem', { itemId, name: 'Pecans' })
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    expect(home.pantry()).toEqual({ Pecans: 1 })
    expect(offered(home, tripId).add).toEqual([])
    home.run(home.alex, 'markBaked', { dinnerId: bakingId })
    expect(home.pantry()).toEqual({})
  })

  it('can go on the same trip again once it is baked', () => {
    const { home, bakingId, bakeId } = bakedHome()
    home.run(home.alex, 'markBaked', { dinnerId: bakingId })
    home.setNow(NOON + DAY / 24)
    const again = bake(home, bakingId)
    expect(again).not.toBe(bakeId)
    expect(read(home.db, home.alex, 'dinner', { dinnerId: bakingId }, home.now).bake).toMatchObject({ id: again, bakedAt: null })
  })

  it('takes what a purchase that syncs after the baking was for', () => {
    const home = testHousehold()
    const tripId = home.addTrip('2026-12-12')
    const bakingId = addBaking(home, 'Cookies', COOKIES)
    bake(home, bakingId)
    home.remake(tripId)
    const itemId = home.shopping(tripId).items.find((i) => i.name === 'Walnuts')!.id
    home.setNow(NOON + 12 * DAY)
    const { bakeId } = home.run(home.alex, 'markBaked', { dinnerId: bakingId }).value
    home.setNow(NOON + 13 * DAY)
    home.run(home.sam, 'tickItem', { itemId, seen: [] }, { at: NOON + 11 * DAY, seenAt: NOON + 10 * DAY })
    const needed = home.shopping(tripId).items.find((i) => i.id === itemId)!.covers
    expect(needed).toBe(1)
    expect(home.pantry().Walnuts ?? 0).toBe(0)
    home.run(home.alex, 'undoBaked', { bakeId })
    expect(home.pantry().Walnuts).toBe(1)
  })
})
