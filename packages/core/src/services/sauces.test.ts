import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { listChangesOf } from '../domain'
import { read } from '../index'
import { DAY, NOON, testHousehold } from './household.testing'

type Home = ReturnType<typeof testHousehold>

const addSauce = (home: Home, name: string, makes: number, ingredients: { food: string; amount?: number; unit?: string }[]) => {
  const sauceId = randomUUID()
  home.run(home.alex, 'addSauce', { sauceId, name, makes, recipe: { ingredients, steps: [] } })
  return sauceId
}
const setSauces = (home: Home, dinnerId: string, sauceIds: string[]) => home.run(home.alex, 'setSauces', { dinnerId, scope: 'all', sauceIds })
const plan = (home: Home, dinnerId: string, ...days: string[]) => days.map((day) => home.run(home.alex, 'planDinner', { day, dinnerId }).value.plannedId as string)
const amounts = (home: Home, tripId: string) => Object.fromEntries(home.shopping(tripId).items.map((i) => [i.name, i.amount]))
const stock = (home: Home, name: string, dinnersLeft: number) => home.run(home.alex, 'addPantryItem', { name, trackBy: 'dinners', dinnersLeft })
const makeBatch = (home: Home, sauceId: string) => {
  const batchId = randomUUID()
  home.run(home.alex, 'makeBatch', { batchId, sauceId })
  return batchId
}

/** Wings on four days, with a peanut sauce made from peanuts. */
function wings(makes: number) {
  const home = testHousehold()
  const wingsId = home.addDinner('Wings', [{ food: 'Chicken wings', amount: 1, unit: 'kg' }])
  const sauceId = addSauce(home, 'Peanut sauce', makes, [{ food: 'Peanuts', amount: 100, unit: 'g' }])
  setSauces(home, wingsId, [sauceId])
  const days = plan(home, wingsId, '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16')
  return { home, wingsId, sauceId, days }
}

describe('sauces on the shopping list', () => {
  it.each([
    ['made for one dinner at a time', 1, 0, 400],
    ['that makes 2 dinners', 2, 0, 200],
    ['that makes more than the plan needs', 9, 0, 100],
    ['with a batch for part of the plan', 1, 3, 100],
    ['with a batch for all of it', 1, 4, undefined],
  ])('buys what is needed for a sauce %s', (_, makes, atHome, grams) => {
    const { home } = wings(makes)
    if (atHome) stock(home, 'Peanut sauce', atHome)
    expect(amounts(home, home.addTrip()).Peanuts).toBe(grams)
  })

  it('counts the dinners before the trip, because they use the batch first', () => {
    const { home, wingsId } = wings(1)
    plan(home, wingsId, '2026-12-02', '2026-12-03')
    stock(home, 'Peanut sauce', 3)
    expect(amounts(home, home.addTrip()).Peanuts).toBe(300)
  })

  it('scales a sauce for one dinner with that dinner, but never a whole batch', () => {
    const { home, wingsId, days } = wings(1)
    const big = addSauce(home, 'Garlic dip', 4, [{ food: 'Sour cream', amount: 500, unit: 'mL' }])
    home.run(home.alex, 'setSauces', { dinnerId: wingsId, plannedId: days[0]!, scope: 'day', sauceIds: [big] })
    for (const plannedId of days.slice(0, 2)) home.run(home.alex, 'setDayServings', { plannedId, servings: 4 })
    expect(amounts(home, home.addTrip())).toEqual({ 'Chicken wings': 6, Peanuts: 400, 'Sour cream': 500 })
  })

  it('follows a list that is already made when a batch is made, taken back, or the sauce changes', () => {
    const { home, wingsId, sauceId } = wings(1)
    const tripId = home.addTrip()
    stock(home, 'Peanut sauce', 2)
    const batchId = makeBatch(home, sauceId)
    expect(amounts(home, tripId).Peanuts).toBe(100)
    home.run(home.alex, 'undoBatch', { batchId })
    expect(amounts(home, tripId).Peanuts).toBe(200)
    home.run(home.alex, 'updateDinner', { dinnerId: sauceId, makes: 2 })
    expect(amounts(home, tripId).Peanuts).toBe(100)
    setSauces(home, wingsId, [])
    expect(amounts(home, tripId)).not.toHaveProperty('Peanuts')
  })
})

describe('lists after a correction', () => {
  it('drops the old sauce of every day when the new one is saved from a day that had its own', () => {
    const { home, wingsId, days } = wings(1)
    const dip = addSauce(home, 'Garlic dip', 1, [{ food: 'Sour cream', amount: 250, unit: 'mL' }])
    const tripId = home.addTrip()
    home.run(home.alex, 'setSauces', { dinnerId: wingsId, plannedId: days[0]!, scope: 'day', sauceIds: [dip] })
    home.run(home.alex, 'setSauces', { dinnerId: wingsId, plannedId: days[0]!, scope: 'all', sauceIds: [dip] })
    expect(amounts(home, tripId)).toEqual({ 'Chicken wings': 4, 'Sour cream': 1000 })
  })

  it('buys the ingredients again when the batch turns out smaller or is gone, and not when that is undone', () => {
    const { home, sauceId } = wings(4)
    const tripId = home.addTrip()
    makeBatch(home, sauceId)
    expect(amounts(home, tripId)).not.toHaveProperty('Peanuts')
    const pantryItemId = read(home.db, home.alex, 'pantry', {}, home.now).items.find((i) => i.name === 'Peanut sauce')!.id
    const { id } = home.run(home.alex, 'setPantryStock', { pantryItemId, dinnersLeft: 0 })
    expect(amounts(home, tripId).Peanuts).toBe(100)
    home.run(home.alex, 'undo', { mutationId: id })
    expect(amounts(home, tripId)).not.toHaveProperty('Peanuts')
    home.run(home.alex, 'removePantryItem', { pantryItemId })
    expect(amounts(home, tripId).Peanuts).toBe(100)
  })
})

describe('undoing "Used up" on a batch', () => {
  it.each([
    ['', false],
    [' when the other person already added it again', true],
  ])('puts an ingredient that left the list back once%s', (_, isAddedAgain) => {
    const home = testHousehold()
    const wingsId = home.addDinner('Wings', [])
    setSauces(home, wingsId, [addSauce(home, 'Peanut sauce', 2, [{ food: 'Peanuts', amount: 100, unit: 'g' }])])
    plan(home, wingsId, '2026-12-05', '2026-12-13')
    const { pantryItemId } = stock(home, 'Peanut sauce', 1).value
    const tripId = home.addTrip()
    home.setNow(NOON + DAY)
    const { id } = home.run(home.alex, 'setPantryStock', { pantryItemId, dinnersLeft: 0 })
    expect(amounts(home, tripId)).toEqual({})
    if (isAddedAgain) home.addItem(tripId, 'Peanuts', { amount: 100, unit: 'g' }, home.sam)
    home.run(home.alex, 'undo', { mutationId: id })
    expect(home.shopping(tripId).items.map((i) => [i.name, i.amount])).toEqual([['Peanuts', 100]])
  })

  it.each([3, 4])('still buys the ingredients when the other person also says %d dinners of it are gone', (atHome) => {
    const { home } = wings(1)
    const { pantryItemId } = stock(home, 'Peanut sauce', atHome).value
    const tripId = home.addTrip()
    home.setNow(NOON + DAY)
    const { id } = home.run(home.alex, 'setPantryStock', { pantryItemId, dinnersLeft: 0 })
    home.setNow(NOON + DAY + 1000)
    home.run(home.sam, 'setPantryStock', { pantryItemId, dinnersLeft: 0 })
    home.run(home.alex, 'undo', { mutationId: id })
    expect(amounts(home, tripId).Peanuts).toBe(400)
  })
})

it('offers to take the ingredients off once ready-made sauce is bought, and leaves the row until then', () => {
  const { home } = wings(1)
  stock(home, 'Peanut sauce', 3)
  const tripId = home.addTrip()
  expect(amounts(home, tripId).Peanuts).toBe(100)
  home.run(home.sam, 'tickItem', { itemId: home.addItem(tripId, 'Peanut sauce'), seen: [] })
  expect(listChangesOf(home.shopping(tripId))?.remove).toEqual(['Peanuts'])
  expect(Object.keys(amounts(home, tripId))).toContain('Peanuts')
})

describe('sauces in the pantry', () => {
  it('takes a batch from its ingredients, then one dinner from the batch each time', () => {
    const { home, sauceId, days } = wings(4)
    stock(home, 'Peanuts', 3)
    stock(home, 'Chicken wings', 2)
    home.setNow(NOON + DAY)
    const batchId = makeBatch(home, sauceId)
    expect(home.pantry()).toEqual({ 'Peanut sauce': 4, Peanuts: 2, 'Chicken wings': 2 })
    expect(read(home.db, home.alex, 'batch', { batchId }, home.now).left.map((l) => [l.name, l.dinnersLeft])).toEqual([['Peanut sauce', 4], ['Peanuts', 2]])
    home.setNow(NOON + 12 * DAY)
    home.run(home.alex, 'markCooked', { plannedId: days[0]! })
    expect(home.pantry()).toEqual({ 'Peanut sauce': 3, Peanuts: 2, 'Chicken wings': 1 })
    expect(read(home.db, home.alex, 'rating', { plannedId: days[0]! }, home.now).left.map((l) => l.name).sort()).toEqual(['Chicken wings', 'Peanut sauce'])
    home.run(home.alex, 'undoCooked', { plannedId: days[0]! })
    home.run(home.alex, 'undoBatch', { batchId })
    expect(home.pantry()).toEqual({ Peanuts: 3, 'Chicken wings': 2 })
  })

  it.each([
    ['one dinner', 1, { Peanuts: 2 }],
    ['several dinners, and keeps the rest', 4, { Peanuts: 2, 'Peanut sauce': 3 }],
  ])('makes a fresh sauce for %s', (_, makes, pantry) => {
    const { home, days } = wings(makes)
    stock(home, 'Peanuts', 3)
    home.setNow(NOON + 12 * DAY)
    home.run(home.alex, 'markCooked', { plannedId: days[0]! })
    expect(home.pantry()).toEqual(pantry)
    home.run(home.alex, 'undoCooked', { plannedId: days[0]! })
    expect(home.pantry()).toEqual({ Peanuts: 3 })
  })

  it.each(['batch', 'dinner'])('takes a fresh sauce’s food off a purchase that syncs after the %s', (kind) => {
    const { home, sauceId, days } = wings(1)
    const tripId = home.addTrip('2026-12-12')
    const itemId = home.addItem(tripId, 'Peanuts')
    home.setNow(NOON + 12 * DAY)
    if (kind === 'batch') makeBatch(home, sauceId)
    else home.run(home.alex, 'markCooked', { plannedId: days[0]! })
    home.setNow(NOON + 13 * DAY)
    home.run(home.sam, 'tickItem', { itemId, seen: [] }, { at: NOON + 11 * DAY, seenAt: NOON + 10 * DAY })
    const needed = home.shopping(tripId).items.find((i) => i.id === itemId)!.covers
    expect(home.pantry().Peanuts ?? 0).toBe(Math.max(1, needed) - 1)
  })

  it.each(['undoBatch', 'undoCooked'] as const)('counts only the batch of something bought before as in stock, and %s makes it low again', (undoing) => {
    const home = testHousehold()
    const sauceId = addSauce(home, 'Garlic butter', 3, [])
    const dinnerId = home.addDinner('Steak', [])
    setSauces(home, dinnerId, [sauceId])
    const [plannedId] = plan(home, dinnerId, '2026-12-02')
    const tripId = home.addTrip()
    for (let i = 0; i < 3; i++) home.run(home.alex, 'tickItem', { itemId: home.addItem(tripId, 'Garlic butter'), seen: [] })
    home.setNow(NOON + DAY / 2)
    const pantryItemId = read(home.db, home.alex, 'pantry', {}, home.now).items[0]!.id
    home.run(home.alex, 'setPantryStock', { pantryItemId, level: 'low' })
    home.setNow(NOON + DAY)
    if (undoing === 'undoBatch') {
      const batchId = makeBatch(home, sauceId)
      expect(home.pantry()).toEqual({ 'Garlic butter': 3 })
      home.run(home.alex, 'undoBatch', { batchId })
    } else {
      home.run(home.alex, 'markCooked', { plannedId: plannedId! })
      expect(home.pantry()).toEqual({ 'Garlic butter': 2 })
      home.run(home.alex, 'undoCooked', { plannedId: plannedId! })
    }
    expect(home.pantry()).toEqual({ 'Garlic butter': 'low' })
  })

  it('keeps the second batch of something that was low when the first is taken back', () => {
    const home = testHousehold()
    const sauceId = addSauce(home, 'Garlic butter', 2, [])
    home.run(home.alex, 'addPantryItem', { name: 'Garlic butter', level: 'low' })
    home.setNow(NOON + DAY)
    const first = makeBatch(home, sauceId)
    home.setNow(NOON + 2 * DAY)
    const second = makeBatch(home, sauceId)
    home.run(home.alex, 'undoBatch', { batchId: first })
    expect(home.pantry()).toEqual({ 'Garlic butter': 2 })
    home.run(home.alex, 'undoBatch', { batchId: second })
    expect(home.pantry()).toEqual({ 'Garlic butter': 'low' })
  })

  it('keeps what the other person counted when a batch of something that was low is taken back', () => {
    const home = testHousehold()
    const sauceId = addSauce(home, 'Garlic butter', 2, [])
    const { pantryItemId } = home.run(home.alex, 'addPantryItem', { name: 'Garlic butter', level: 'low' }).value
    home.setNow(NOON + DAY)
    const batchId = makeBatch(home, sauceId)
    home.setNow(NOON + 2 * DAY)
    home.run(home.sam, 'setPantryStock', { pantryItemId, dinnersLeft: 5 })
    home.run(home.alex, 'undoBatch', { batchId })
    expect(home.pantry()).toEqual({ 'Garlic butter': 5 })
  })

  it('is low again once a batch and a later count are both undone', () => {
    const home = testHousehold()
    const sauceId = addSauce(home, 'Garlic butter', 2, [])
    const { pantryItemId } = home.run(home.alex, 'addPantryItem', { name: 'Garlic butter', level: 'low' }).value
    home.setNow(NOON + DAY)
    const batchId = makeBatch(home, sauceId)
    home.setNow(NOON + 2 * DAY)
    const { id } = home.run(home.sam, 'setPantryStock', { pantryItemId, dinnersLeft: 5 })
    home.run(home.alex, 'undoBatch', { batchId })
    home.run(home.sam, 'undo', { mutationId: id })
    expect(home.pantry()).toEqual({ 'Garlic butter': 'low' })
  })

  it('makes both sauces low again when the dinner they were made for is not cooked after all', () => {
    const home = testHousehold()
    const dinnerId = home.addDinner('Steak', [])
    setSauces(home, dinnerId, ['Garlic butter', 'Chili oil'].map((name) => addSauce(home, name, 3, [])))
    const [plannedId] = plan(home, dinnerId, '2026-12-02')
    for (const name of ['Garlic butter', 'Chili oil']) home.run(home.alex, 'addPantryItem', { name, level: 'low' })
    home.setNow(NOON + DAY)
    home.run(home.alex, 'markCooked', { plannedId: plannedId! })
    home.run(home.alex, 'undoCooked', { plannedId: plannedId! })
    expect(home.pantry()).toEqual({ 'Garlic butter': 'low', 'Chili oil': 'low' })
  })

  it('still finds the batch after the sauce gets a new name, and counts one that sounds like a staple', () => {
    const home = testHousehold()
    const sauceId = addSauce(home, 'Garlic butter', 3, [])
    makeBatch(home, sauceId)
    expect(home.pantry()).toEqual({ 'Garlic butter': 3 })
    home.run(home.alex, 'updateDinner', { dinnerId: sauceId, name: 'Confit' })
    expect(read(home.db, home.alex, 'sauces', {}, home.now)).toMatchObject([{ name: 'Confit', dinnersLeft: 3 }])
  })
})

describe('where sauces show', () => {
  it('is not offered as a dinner, and cannot be planned as one', () => {
    const { home, sauceId } = wings(1)
    expect(read(home.db, home.alex, 'dinners', {}, home.now).map((d) => d.name)).toEqual(['Wings'])
    expect(home.tryRun(home.alex, 'planDinner', { day: '2026-12-20', dinnerId: sauceId })).toMatchObject({ ok: false, code: 'bad-type' })
  })

  it('keeps one day’s own sauces when the dinner’s change', () => {
    const { home, wingsId, sauceId, days } = wings(1)
    const other = addSauce(home, 'Garlic dip', 1, [])
    home.run(home.alex, 'setSauces', { dinnerId: wingsId, plannedId: days[0]!, scope: 'day', sauceIds: [sauceId, other] })
    setSauces(home, wingsId, [])
    const names = (plannedId: string) => read(home.db, home.alex, 'dinner', { plannedId }, home.now).sauces.map((s) => s.name)
    expect([names(days[0]!), names(days[1]!)]).toEqual([['Peanut sauce', 'Garlic dip'], []])
  })

  it('cannot be removed while a dinner uses it', () => {
    const { home, wingsId, sauceId, days } = wings(1)
    expect(home.tryRun(home.alex, 'removeDinner', { dinnerId: sauceId })).toMatchObject({ ok: false, code: 'is-planned' })
    home.run(home.alex, 'setSauces', { dinnerId: wingsId, plannedId: days[0]!, scope: 'day', sauceIds: [sauceId] })
    setSauces(home, wingsId, [])
    expect(home.tryRun(home.alex, 'removeDinner', { dinnerId: sauceId })).toMatchObject({ ok: false, code: 'is-planned' })
    home.run(home.alex, 'setSauces', { dinnerId: wingsId, plannedId: days[0]!, scope: 'day', sauceIds: [] })
    home.run(home.alex, 'removeDinner', { dinnerId: sauceId })
  })
})
