import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { read } from '../index'
import { testHousehold } from './household.testing'

type Home = ReturnType<typeof testHousehold>

const BROWNIES = [
  { food: 'Eggs', amount: 2 },
  { food: 'Flour', amount: 200, unit: 'g' },
  { food: 'Chocolate chips', amount: 1, unit: 'cup' },
]

const addBaking = (home: Home, name = 'Brownies', ingredients: { food: string; amount?: number; unit?: string }[] = BROWNIES) => {
  const bakingId = randomUUID()
  home.run(home.alex, 'addBaking', { bakingId, name, recipe: { ingredients, steps: [] } })
  return bakingId
}

describe('baking recipes', () => {
  it('keeps baking on its own list, never with the dinners', () => {
    const home = testHousehold()
    const bakingId = addBaking(home)
    expect(read(home.db, home.alex, 'baking', {}, home.now)).toEqual([{ id: bakingId, name: 'Brownies', photoId: null }])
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
