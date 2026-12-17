import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { checksFor, listChangesOf, parseAmount, statusOf } from '../domain'
import { read } from '../index'
import { DAY, MINUTE, NOON, testHousehold } from './household.testing'

const statusIn = (home: ReturnType<typeof testHousehold>, tripId: string, itemId: string) => statusOf(home.shopping(tripId).items.find((i) => i.id === itemId)!.marks)

describe('sending the same change again', () => {
  it('gives the first answer and does nothing twice', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const input = { tripId, itemId: randomUUID(), name: 'Milk' }
    const id = randomUUID()
    const first = home.tryRun(home.alex, 'addItem', input, { id })
    expect(home.tryRun(home.alex, 'addItem', input, { id })).toEqual(first)
    expect(home.shopping(tripId).items).toHaveLength(1)
  })

  it('refuses an id that was used for another change or by another person', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const input = { tripId, itemId: randomUUID(), name: 'Milk' }
    const { id } = home.run(home.alex, 'addItem', input)
    expect(home.tryRun(home.alex, 'addItem', { ...input, name: 'Bread' }, { id })).toMatchObject({ ok: false, code: 'id-reused' })
    expect(home.tryRun(home.sam, 'addItem', input, { id })).toMatchObject({ ok: false, code: 'id-reused' })
  })
})

describe('two people acting on one item', () => {
  it.each([
    ['the tick syncs first', ['tick', 'skip']],
    ['the skip syncs first', ['skip', 'tick']],
  ])('Purchased wins over Skip when %s', (_, order) => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Milk')
    for (const step of order) {
      if (step === 'tick') home.run(home.alex, 'tickItem', { itemId, seen: [] }, { at: NOON + 5 * MINUTE })
      else home.run(home.sam, 'skipItem', { itemId, seen: [] }, { at: NOON + 6 * MINUTE })
    }
    expect(statusIn(home, tripId, itemId)).toBe('purchased')
  })

  it.each([
    ['tickItem', 'purchased'],
    ['skipItem', 'skipped'],
  ] as const)('%s from a phone with no signal brings back a trip the other person deleted', (name, status) => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Milk')
    home.setNow(NOON + 60 * MINUTE)
    home.run(home.sam, 'removeTrip', { tripId })
    const { id } = home.run(home.alex, name, { itemId, seen: [] }, { at: NOON + 5 * MINUTE })
    expect(statusIn(home, tripId, itemId)).toBe(status)
    home.run(home.sam, 'addItem', { tripId, itemId: randomUUID(), name: 'Bread' })
    home.run(home.alex, 'undo', { mutationId: id })
    expect(home.shopping(tripId).items).toHaveLength(2)
  })

  it('stays put back when both put it back and one of them undoes that', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Milk')
    const tick = home.run(home.alex, 'tickItem', { itemId, seen: [] }).id
    const mine = home.run(home.alex, 'clearItem', { itemId, seen: [tick] }).id
    home.run(home.sam, 'clearItem', { itemId, seen: [tick] })
    home.run(home.alex, 'undo', { mutationId: mine })
    expect(statusIn(home, tripId, itemId)).toBe('todo')
  })

  it('unticking removes only the tick that person saw', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Milk')
    const mine = home.run(home.alex, 'tickItem', { itemId, seen: [] }).id
    home.run(home.sam, 'tickItem', { itemId, seen: [] })
    home.run(home.alex, 'clearItem', { itemId, seen: [mine] })
    expect(statusIn(home, tripId, itemId)).toBe('purchased')
  })

  it('keeps an item that one person ticked while the other removed it', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Milk')
    home.run(home.sam, 'removeItem', { itemId })
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    expect(home.shopping(tripId).items.map((i) => i.name)).toEqual(['Milk'])
  })

  it('moves a late tick to the item that a duplicate was merged into', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const kept = home.addItem(tripId, 'Milk')
    const copy = home.addItem(tripId, 'milk', {}, home.sam)
    home.run(home.sam, 'mergeItems', { itemId: kept, otherId: copy })
    home.run(home.alex, 'tickItem', { itemId: copy, seen: [] })
    expect(home.shopping(tripId).items).toHaveLength(1)
    expect(statusIn(home, tripId, kept)).toBe('purchased')
  })
})

describe('undo', () => {
  it('takes back my tick and brings back the skip it replaced', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Milk')
    const skip = home.run(home.alex, 'skipItem', { itemId, seen: [] }).id
    const tick = home.run(home.alex, 'tickItem', { itemId, seen: [skip] }).id
    home.run(home.alex, 'undo', { mutationId: tick })
    expect(statusIn(home, tripId, itemId)).toBe('skipped')
  })

  it('leaves a newer change by someone else and says whose it is', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Milk', { quotedCents: 500 })
    const mine = home.run(home.alex, 'updateItem', { itemId, quotedCents: 600 }).id
    home.run(home.sam, 'updateItem', { itemId, quotedCents: 700 })
    expect(home.run(home.alex, 'undo', { mutationId: mine }).value).toEqual({ changedBy: 'Sam' })
    expect(home.shopping(tripId).items[0]!.quotedCents).toBe(700)
  })

  it('never undoes another person’s change', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Milk')
    const { id } = home.run(home.sam, 'tickItem', { itemId, seen: [] })
    expect(home.tryRun(home.alex, 'undo', { mutationId: id })).toMatchObject({ ok: false, code: 'not-yours' })
  })
})

describe('a value that someone else replaced', () => {
  it('tells the first person and lets them put it back', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Milk')
    const { rev } = home.run(home.alex, 'updateItem', { itemId, quotedCents: 600 })
    home.run(home.sam, 'updateItem', { itemId, quotedCents: 700 })
    const [notice] = read(home.db, home.alex, 'replacedSince', { rev })
    expect(notice!.text).toBe('Sam changed the price of Milk')
    home.run(home.alex, 'restoreValue', { seq: notice!.seq })
    expect(home.shopping(tripId).items[0]!.quotedCents).toBe(600)
  })
})

describe('the original plan', () => {
  const summaryOf = (home: ReturnType<typeof testHousehold>, tripId: string) => {
    home.confirm(home.addReceipt({ tripId, lines: [{ name: 'Milk', cents: 500 }, { name: 'Bread', cents: 400 }, { name: 'Gum', cents: 100 }] }))
    return read(home.db, home.alex, 'tripSummary', { tripId }, home.now)
  }

  it.each([
    ['the first tick syncs first', [0, 1]],
    ['the first tick syncs last', [1, 0]],
  ])('is the same when %s', (_, order) => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const milk = home.addItem(tripId, 'Milk', { quotedCents: 500 })
    const bread = home.addItem(tripId, 'Bread', { quotedCents: 400 })
    home.setNow(NOON + 30 * MINUTE)
    home.addItem(tripId, 'Gum', { quotedCents: 100 })
    home.setNow(NOON + 60 * MINUTE)
    const ticks = [
      () => home.run(home.alex, 'tickItem', { itemId: milk, seen: [] }, { at: NOON + 5 * MINUTE }),
      () => home.run(home.sam, 'tickItem', { itemId: bread, seen: [] }, { at: NOON + 40 * MINUTE }),
    ]
    for (const i of order) ticks[i]!()
    expect(summaryOf(home, tripId).plannedCount).toBe(2)
  })

  it('leaves out an item added to the list just before the first tick', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const milk = home.addItem(tripId, 'Milk', { quotedCents: 500 })
    home.setNow(NOON + 60 * MINUTE)
    home.addItem(tripId, 'Gum', { quotedCents: 100 })
    home.setNow(NOON + 62 * MINUTE)
    home.run(home.alex, 'tickItem', { itemId: milk, seen: [] })
    expect(summaryOf(home, tripId).plannedCount).toBe(1)
  })

  it('is the same after an item typed just before shopping is removed later', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const milk = home.addItem(tripId, 'Milk', { quotedCents: 500 })
    home.setNow(NOON + 60 * MINUTE)
    const gum = home.addItem(tripId, 'Gum', { quotedCents: 100 })
    home.setNow(NOON + 61 * MINUTE)
    home.addItem(tripId, 'Bread', { quotedCents: 400 })
    home.setNow(NOON + 62 * MINUTE)
    home.run(home.alex, 'tickItem', { itemId: milk, seen: [] })
    home.setNow(NOON + 63 * MINUTE)
    home.run(home.alex, 'removeItem', { itemId: gum })
    expect(summaryOf(home, tripId).plannedCount).toBe(1)
  })

  it('keeps a price that was typed between an extra item and the first tick', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const milk = home.addItem(tripId, 'Milk')
    home.setNow(NOON + 60 * MINUTE)
    home.addItem(tripId, 'Gum', { quotedCents: 100 })
    home.setNow(NOON + 61 * MINUTE)
    home.run(home.alex, 'updateItem', { itemId: milk, quotedCents: 500 })
    home.setNow(NOON + 62 * MINUTE)
    home.run(home.alex, 'tickItem', { itemId: milk, seen: [] })
    expect(summaryOf(home, tripId)).toMatchObject({ plannedCount: 1, plannedCents: 500 })
  })

  it('does not start from a tick that was taken back', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const milk = home.addItem(tripId, 'Milk', { quotedCents: 500 })
    home.setNow(NOON + MINUTE)
    const tick = home.run(home.alex, 'tickItem', { itemId: milk, seen: [] }).id
    home.run(home.alex, 'clearItem', { itemId: milk, seen: [tick] })
    home.setNow(NOON + 60 * MINUTE)
    home.addItem(tripId, 'Bread', { quotedCents: 400 })
    home.setNow(NOON + 120 * MINUTE)
    home.run(home.alex, 'tickItem', { itemId: milk, seen: [] })
    expect(summaryOf(home, tripId).plannedCount).toBe(2)
  })

  it('cannot start before the person had seen the list', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Milk')
    home.setNow(NOON + 60 * MINUTE)
    const { id } = home.run(home.alex, 'tickItem', { itemId, seen: [] }, { at: 0, seenAt: NOON + 30 * MINUTE })
    expect(home.db.select().from(schema.itemMark).where(eq(schema.itemMark.id, id)).get()!.at).toBe(NOON + 30 * MINUTE)
  })
})

describe('making the list from the dinners', () => {
  it('adds up what two dinners need, and changes with them only when told to', () => {
    const home = testHousehold()
    const soup = home.addDinner('Tomato soup', [{ food: 'Tomatoes', amount: 800, unit: 'g' }])
    const pasta = home.addDinner('Pasta', [{ food: 'Tomatoes', amount: 200, unit: 'g' }, { food: 'Spaghetti', amount: 250, unit: 'g' }])
    const { plannedId } = home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: soup }).value
    home.run(home.alex, 'planDinner', { day: '2026-12-14', dinnerId: pasta })
    const tripId = home.addTrip()
    const tomatoes = () => home.shopping(tripId).items.find((i) => i.name === 'Tomatoes')!
    expect(tomatoes()).toMatchObject({ amount: 1000, unit: 'g', covers: 2 })
    home.run(home.alex, 'setDayServings', { plannedId, servings: 4 })
    expect(tomatoes().amount).toBe(1000)
    expect(listChangesOf(home.shopping(tripId))).toMatchObject({ change: ['Tomatoes'] })
    home.remake(tripId)
    expect(tomatoes().amount).toBe(1800)
  })

  it('does not bring back an item that a person removed, or change an amount they typed', () => {
    const home = testHousehold()
    home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: home.addDinner('Pasta', [{ food: 'Tomatoes', amount: 200, unit: 'g' }, { food: 'Spaghetti', amount: 250, unit: 'g' }]) })
    const tripId = home.addTrip()
    const [tomatoes, spaghetti] = ['Tomatoes', 'Spaghetti'].map((n) => home.shopping(tripId).items.find((i) => i.name === n)!.id)
    home.run(home.alex, 'removeItem', { itemId: tomatoes! })
    home.run(home.alex, 'updateItem', { itemId: spaghetti!, amount: 900 })
    home.run(home.alex, 'planDinner', { day: '2026-12-15', dinnerId: home.addDinner('Bolognese', [{ food: 'Spaghetti', amount: 250, unit: 'g' }]) })
    home.remake(tripId)
    expect(home.shopping(tripId).items.map((i) => [i.name, i.amount, i.covers])).toEqual([['Spaghetti', 900, 2]])
  })

  it('adds an item for a new dinner that someone typed and took off before any dinner needed it', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    home.run(home.alex, 'removeItem', { itemId: home.addItem(tripId, 'Beef') })
    home.run(home.alex, 'planDinner', { day: '2026-12-14', dinnerId: home.addDinner('Tacos', [{ food: 'Beef', amount: 500, unit: 'g' }]) })
    home.remake(tripId)
    expect(home.shopping(tripId).items.map((i) => i.name)).toEqual(['Beef'])
  })

  it('brings an item back when the plan changes back', () => {
    const home = testHousehold()
    const tacos = home.addDinner('Tacos', [{ food: 'Beef', amount: 500, unit: 'g' }])
    const pasta = home.addDinner('Pasta', [{ food: 'Penne', amount: 500, unit: 'g' }])
    home.run(home.alex, 'planDinner', { day: '2026-12-14', dinnerId: tacos })
    const tripId = home.addTrip()
    const names = () => home.shopping(tripId).items.map((i) => i.name)
    home.run(home.alex, 'planDinner', { day: '2026-12-14', dinnerId: pasta })
    home.remake(tripId)
    expect(names()).toEqual(['Penne'])
    home.run(home.alex, 'planDinner', { day: '2026-12-14', dinnerId: tacos })
    home.remake(tripId)
    expect(names()).toEqual(['Beef'])
  })

  it('offers what a later dinner needs, and only that when told to', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: home.addDinner('Pasta', [{ food: 'Spaghetti', amount: 250, unit: 'g' }]) })
    const changes = () => listChangesOf(home.shopping(tripId))
    expect(changes()).toMatchObject({ add: ['Spaghetti'], change: [], remove: [] })
    for (const key of changes()!.keys) home.run(home.alex, 'answerCheck', { tripId, key, answer: 'ignore' })
    expect(changes()).toBeNull()
    home.run(home.alex, 'planDinner', { day: '2026-12-14', dinnerId: home.addDinner('Tacos', [{ food: 'Beef', amount: 500, unit: 'g' }]) })
    expect(changes()).toMatchObject({ add: ['Beef'] })
    home.run(home.alex, 'remakeList', { tripId, keys: changes()!.keys })
    expect(home.shopping(tripId).items.map((i) => i.name)).toEqual(['Beef'])
  })

  it('makes only the changes that were shown, not one that came after', () => {
    const home = testHousehold()
    const tacos = home.addDinner('Tacos', [{ food: 'Beef', amount: 500, unit: 'g' }])
    const { plannedId } = home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: tacos }).value
    const tripId = home.addTrip()
    const beef = () => home.shopping(tripId).items[0]!.amount
    home.run(home.alex, 'setDayServings', { plannedId, servings: 4 })
    const { keys } = listChangesOf(home.shopping(tripId))!
    home.run(home.sam, 'setDayServings', { plannedId, servings: 6 })
    expect(() => home.run(home.alex, 'remakeList', { tripId, keys })).toThrow('changed again')
    expect(beef()).toBe(500)
    home.run(home.alex, 'remakeList', { tripId, keys: listChangesOf(home.shopping(tripId))!.keys })
    expect(beef()).toBe(1500)
  })

  it('offers to take an item off again after "Not now", once other dinners need it and then do not', () => {
    const home = testHousehold()
    const [tacos, chili] = ['Tacos', 'Chili'].map((n, i) => home.addDinner(n, [{ food: 'Beef', amount: 500 + i, unit: 'g' }]))
    const pasta = home.addDinner('Pasta', [])
    const planOn = (dinnerId: string) => home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId })
    const changes = () => listChangesOf(home.shopping(tripId))
    planOn(tacos!)
    const tripId = home.addTrip()
    planOn(pasta)
    expect(changes()).toMatchObject({ remove: ['Beef'] })
    for (const key of changes()!.keys) home.run(home.alex, 'answerCheck', { tripId, key, answer: 'ignore' })
    expect(changes()).toBeNull()
    planOn(chili!)
    home.remake(tripId)
    planOn(pasta)
    expect(changes()).toMatchObject({ remove: ['Beef'] })
  })

  it.each(['', ' and the item was swapped'])('offers to take an item off again after "Not now" when the reason is another one%s', (swapped) => {
    const home = testHousehold()
    const planOn = (name: string, foods: { food: string }[]) => home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: home.addDinner(name, foods) })
    planOn('Tacos', [{ food: 'Beef' }])
    const tripId = home.addTrip()
    const name = swapped ? 'Tofu' : 'Beef'
    if (swapped) home.run(home.alex, 'swapItem', { itemId: home.shopping(tripId).items[0]!.id, name })
    const changes = () => listChangesOf(home.shopping(tripId))
    const { pantryItemId } = home.run(home.alex, 'addPantryItem', { name: 'Beef', dinnersLeft: 1 }).value
    for (const key of changes()!.keys) home.run(home.alex, 'answerCheck', { tripId, key, answer: 'ignore' })
    expect(changes()).toBeNull()
    home.run(home.alex, 'setPantryStock', { pantryItemId, dinnersLeft: 0 })
    home.run(home.alex, 'planEatingOut', { day: '2026-12-13' })
    expect(changes()).toMatchObject({ remove: [name] })
  })

  it('offers more of something in the cart only for a dinner it was not bought for', () => {
    const home = testHousehold()
    const planOn = (day: string, amount = 500) => home.run(home.alex, 'planDinner', { day, dinnerId: home.addDinner('Tacos', [{ food: 'Beef', amount, unit: 'g' }]) })
    planOn('2026-12-14')
    // Tonight's dinner comes before this trip, and takes the beef that nobody counted.
    planOn('2026-12-12')
    const tripId = home.addTrip()
    home.run(home.alex, 'tickItem', { itemId: home.shopping(tripId).items[0]!.id, seen: [] })
    expect(listChangesOf(home.shopping(tripId))).toBeNull()
    planOn('2026-12-13', 200)
    expect(listChangesOf(home.shopping(tripId))).toMatchObject({ add: ['Beef'] })
    home.remake(tripId)
    const list = home.shopping(tripId)
    expect(list.items.map((i) => [i.name, i.amount, statusOf(i.marks)])).toEqual([['Beef', 500, 'purchased'], ['Beef', 200, 'todo']])
    expect(checksFor(list).filter((c) => c.kind === 'duplicate')).toEqual([])
    expect(listChangesOf(list)).toBeNull()
  })

  it('offers something missing from the receipt again only after "Not bought"', () => {
    const home = testHousehold()
    home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: home.addDinner('Tacos', [{ food: 'Beef' }]) })
    home.run(home.alex, 'planDinner', { day: '2026-12-20', dinnerId: home.addDinner('Stew', [{ food: 'Beef' }]) })
    home.run(home.alex, 'addPantryItem', { name: 'Beef', dinnersLeft: 1 })
    const tripId = home.addTrip()
    const itemId = home.shopping(tripId).items[0]!.id
    const storeId = randomUUID()
    home.run(home.alex, 'saveStore', { storeId, name: 'Corner Market' })
    home.run(home.alex, 'updateItem', { itemId, storeId })
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    home.confirm(home.addReceipt({ tripId, lines: [{ name: 'Eggs', cents: 399 }] }))
    const check = home.shopping(tripId).checks.find((c) => c.kind === 'not-on-receipt')!
    expect(listChangesOf(home.shopping(tripId))).toBeNull()
    home.run(home.alex, 'answerCheck', { tripId, key: check.key, answer: 'no' })
    expect(listChangesOf(home.shopping(tripId))).toMatchObject({ add: ['Beef'] })
  })

  it('uses a swapped food for the dinner it was bought for, and for no other', () => {
    const home = testHousehold()
    const planOn = (day: string, name: string) => home.run(home.alex, 'planDinner', { day, dinnerId: home.addDinner(name, [{ food: 'Chicken' }]) }).value.plannedId as string
    const curry = planOn('2026-12-13', 'Curry')
    const tripId = home.addTrip()
    const itemId = home.shopping(tripId).items[0]!.id
    home.run(home.alex, 'swapItem', { itemId, name: 'Beef' })
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    expect(home.pantry()).toEqual({ Beef: 1 })
    expect(read(home.db, home.alex, 'dinner', { plannedId: curry }, home.now).recipes[0]!.ingredients[0]).toMatchObject({ isAtHome: true, boughtInstead: 'Beef' })
    expect(listChangesOf(home.shopping(tripId))).toBeNull()
    planOn('2026-12-14', 'Chicken soup')
    expect(listChangesOf(home.shopping(tripId))).toMatchObject({ add: ['Chicken'] })
    home.setNow(NOON + 12 * DAY)
    home.run(home.alex, 'markCooked', { plannedId: curry })
    expect(home.pantry()).toEqual({})
  })

  /** Beef on the 13th and chicken on the 14th, with the chicken swapped for beef. */
  const swappedToBeef = () => {
    const home = testHousehold()
    const planOn = (day: string, food: string, amount: number) => home.run(home.alex, 'planDinner', { day, dinnerId: home.addDinner(`${food} night`, [{ food, amount, unit: 'g' }]) }).value.plannedId as string
    const beefNight = planOn('2026-12-13', 'Beef', 300)
    planOn('2026-12-14', 'Chicken', 500)
    const tripId = home.addTrip()
    const [beef, chicken] = ['Beef', 'Chicken'].map((name) => home.shopping(tripId).items.find((i) => i.name === name)!.id)
    home.run(home.alex, 'swapItem', { itemId: chicken!, name: 'Beef' })
    return { home, planOn, beefNight, tripId, beef, chicken, changes: () => listChangesOf(home.shopping(tripId)), amounts: () => home.shopping(tripId).items.map((i) => [i.name, i.amount, i.covers]) }
  }

  it('keeps both amounts when another dinner needs the food it was swapped to', () => {
    const { home, beefNight, tripId, beef, chicken, changes, amounts } = swappedToBeef()
    expect(changes()).toBeNull()
    home.run(home.alex, 'mergeItems', { itemId: beef!, otherId: chicken! })
    expect(amounts()).toEqual([['Beef', 800, 2]])
    home.run(home.alex, 'setDayServings', { plannedId: beefNight, servings: 4 })
    home.remake(tripId)
    expect(amounts()).toEqual([['Beef', 1100, 2]])
  })

  it('counts only what was in the cart when one of two merged rows was bought', () => {
    const { home, tripId, beef, chicken, changes } = swappedToBeef()
    home.run(home.alex, 'tickItem', { itemId: beef!, seen: [] })
    home.run(home.alex, 'mergeItems', { itemId: beef!, otherId: chicken! })
    expect(home.pantry()).toEqual({ Beef: 1 })
    expect(changes()).toMatchObject({ add: ['Beef'] })
    home.remake(tripId)
    expect(home.shopping(tripId).items.map((i) => [i.name, i.amount])).toEqual([['Beef', 300], ['Beef', 500]])
  })

  it('keeps a swap when its row is merged into one that was not swapped', () => {
    const { home, planOn, beef, chicken, changes } = swappedToBeef()
    home.run(home.alex, 'mergeItems', { itemId: beef!, otherId: chicken! })
    home.run(home.alex, 'tickItem', { itemId: beef!, seen: [] })
    expect(home.pantry()).toEqual({ Beef: 2 })
    planOn('2026-12-15', 'Chicken', 500)
    expect(changes()).toMatchObject({ add: ['Chicken'] })
  })

  it.each(['list', 'receipt'])('offers the rest when the %s says it is for fewer dinners than need it', (where) => {
    const home = testHousehold()
    for (const day of ['2026-12-13', '2026-12-14']) home.run(home.alex, 'planDinner', { day, dinnerId: home.addDinner('Stew', [{ food: 'Beef', amount: 500, unit: 'g' }]) })
    const tripId = home.addTrip()
    const itemId = home.shopping(tripId).items[0]!.id
    if (where === 'list') home.run(home.alex, 'updateItem', { itemId, covers: 1 })
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    if (where === 'receipt') {
      const receiptId = home.addReceipt({ tripId, boughtOn: '2026-12-01', lines: [{ name: 'Beef', cents: 1000 }] })
      home.run(home.alex, 'updateReceiptLine', { lineId: read(home.db, home.alex, 'receipt', { receiptId }, home.now).lines[0]!.id, covers: 1 })
      home.confirm(receiptId)
    }
    home.remake(tripId)
    expect(home.shopping(tripId).items.map((i) => [i.name, i.amount])).toEqual([['Beef', 1000], ['Beef', 500]])
  })

  it('takes a swapped food off once when its tick syncs after the cooking', () => {
    const home = testHousehold()
    const { plannedId } = home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: home.addDinner('Curry', [{ food: 'Chicken' }]) }).value
    const tripId = home.addTrip()
    const itemId = home.shopping(tripId).items[0]!.id
    home.run(home.alex, 'swapItem', { itemId, name: 'Beef' })
    home.run(home.alex, 'addPantryItem', { name: 'Chicken', dinnersLeft: 1 })
    home.setNow(NOON + 12 * DAY)
    home.run(home.alex, 'markCooked', { plannedId })
    home.setNow(NOON + 13 * DAY)
    home.run(home.sam, 'tickItem', { itemId, seen: [] }, { at: NOON + 11 * DAY })
    expect(home.pantry()).toEqual({ Chicken: 1 })
    expect(read(home.db, home.alex, 'rating', { plannedId }, home.now).left).toMatchObject([{ name: 'Beef', dinnersLeft: 0 }])
  })

  it('does not offer the first food again when someone takes a swapped one off', () => {
    const home = testHousehold()
    home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: home.addDinner('Curry', [{ food: 'Chicken' }]) })
    const tripId = home.addTrip()
    const itemId = home.shopping(tripId).items[0]!.id
    home.run(home.alex, 'swapItem', { itemId, name: 'Beef' })
    home.run(home.alex, 'removeItem', { itemId })
    expect(listChangesOf(home.shopping(tripId))).toBeNull()
  })

  it('does not offer a household item again once it is in the cart', () => {
    const home = testHousehold()
    home.run(home.alex, 'savePreferredItem', { preferredItemId: randomUUID(), name: 'Toilet paper', keepOnHand: 1 })
    const tripId = home.addTrip()
    home.run(home.alex, 'tickItem', { itemId: home.shopping(tripId).items[0]!.id, seen: [] })
    expect(listChangesOf(home.shopping(tripId))).toBeNull()
  })

  it('leaves a list alone once shopping is done', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: home.addDinner('Tacos', [{ food: 'Beef' }]) })
    const { keys } = listChangesOf(home.shopping(tripId))!
    home.run(home.sam, 'finishTrip', { tripId, isDone: true })
    expect(() => home.run(home.alex, 'remakeList', { tripId, keys })).toThrow('Shopping is done')
  })

  it('offers a food that is no longer optional, unless a person chose that', () => {
    const home = testHousehold()
    const dinnerId = home.addDinner('Tacos', [{ food: 'Limes', amount: 2, isOptional: true }])
    home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId })
    const tripId = home.addTrip()
    const limes = () => home.shopping(tripId).items[0]!
    const setOptional = (isOptional: boolean) => {
      const { recipes, rev } = read(home.db, home.alex, 'dinner', { dinnerId }, home.now)
      const { recipeId, ingredients } = recipes[0]!
      home.run(home.alex, 'editRecipe', { recipeId, plannedId: null, scope: 'all', servings: 2, seenRev: rev, recipe: { ingredients: ingredients.map((i) => ({ id: i.id, food: i.food, unit: i.unit, amount: i.amount, isOptional })), steps: [] } })
    }
    setOptional(false)
    expect(listChangesOf(home.shopping(tripId))).toMatchObject({ change: ['Limes'] })
    home.remake(tripId)
    expect(limes()).toMatchObject({ amount: 2, isOptional: false })
    home.run(home.alex, 'updateItem', { itemId: limes().id, isOptional: true })
    expect(listChangesOf(home.shopping(tripId))).toBeNull()
  })

  it('asks about a staple and buys it only after "no"', () => {
    const home = testHousehold()
    home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: home.addDinner('Pasta', [{ food: 'Olive oil', amount: 2, unit: 'tbsp' }]) })
    const tripId = home.addTrip()
    const [ask] = home.shopping(tripId).checks
    expect(ask).toMatchObject({ kind: 'ask', title: 'Still have olive oil?' })
    expect(home.shopping(tripId).items).toEqual([])
    home.run(home.alex, 'answerCheck', { tripId, key: ask!.key, answer: 'no' })
    expect(home.shopping(tripId).items.map((i) => i.name)).toEqual(['Olive oil'])
    expect(home.shopping(tripId).checks).toEqual([])
    home.run(home.alex, 'tickItem', { itemId: home.shopping(tripId).items[0]!.id, seen: [] })
    expect(() => home.run(home.sam, 'answerCheck', { tripId, key: ask!.key, answer: 'no' })).toThrow('already answered')
    expect(home.pantry()).toEqual({ 'Olive oil': 'in' })
  })
})

describe('a lower price at another store', () => {
  const sized = (here: string, ...there: { cents: number; count?: number; size?: string; boughtOn: string }[]) => {
    const home = testHousehold()
    home.confirm(home.addReceipt({ store: 'Corner Market', boughtOn: '2026-12-05', lines: [{ name: 'Mushrooms', cents: 399, ...parseAmount(here) }] }))
    for (const { boughtOn, size = '', ...line } of there) home.confirm(home.addReceipt({ store: 'Green Grocer', boughtOn, lines: [{ name: 'Mushrooms', ...line, ...parseAmount(size) }] }))
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Mushrooms', { amount: 2 })
    const corner = home.db.select().from(schema.store).where(eq(schema.store.name, 'Corner Market')).get()!
    home.run(home.alex, 'updateItem', { itemId, storeId: corner.id, quotedCents: 798 })
    return home.shopping(tripId).items[0]!.cheaper
  }
  const withPrices = (...there: Parameters<typeof sized> extends [string, ...infer T] ? T : never) => sized('', ...there)

  it.each([
    ['500 g', '1 kg', 598, true],
    ['500 g', '1 kg', 898, false],
    ['1 kg', '200 g', 199, false],
    ['500 g', '', 199, false],
    ['500 g', '2 L', 199, false],
  ])('compares %s at $3.99 with %s at %d cents: %s', (here, size, cents, isCheaper) => {
    expect(sized(here, { cents, size, boughtOn: '2026-12-02' }) !== null).toBe(isCheaper)
  })

  it.each([
    ['a typed price is for the size on the list', { amount: 1, unit: 'kg', quotedCents: 400 }, {}, { cents: 500, amount: 500, unit: 'g' }],
    ['nobody knows what size the price was for', { amount: 2, quotedCents: 800, priceSource: 'Flyer' }, {}, { cents: 199 }],
    ['ours was sold by weight', { amount: 2 }, { weightGrams: 900 }, { cents: 199 }],
  ])('says nothing when %s', (_, item, ours, theirs) => {
    const home = testHousehold()
    home.confirm(home.addReceipt({ store: 'Corner Market', boughtOn: '2026-12-05', lines: [{ name: 'Mushrooms', cents: 399, ...ours }] }))
    home.confirm(home.addReceipt({ store: 'Green Grocer', boughtOn: '2026-12-02', lines: [{ name: 'Mushrooms', ...theirs }] }))
    const tripId = home.addTrip()
    home.run(home.alex, 'addFoods', { tripId, foods: ['Mushrooms'] })
    const itemId = home.shopping(tripId).items[0]!.id
    home.run(home.alex, 'updateItem', { itemId, ...item })
    expect(home.shopping(tripId).items[0]).toMatchObject({ cheaper: null, quotedCents: expect.any(Number) })
  })

  it('compares the price of one', () => {
    expect(withPrices({ cents: 598, count: 2, boughtOn: '2026-12-02' })).toMatchObject({ store: 'Green Grocer', cents: 299, boughtOn: '2026-12-02' })
  })

  it('goes by that store’s latest price', () => {
    expect(withPrices({ cents: 199, boughtOn: '2026-11-01' }, { cents: 499, boughtOn: '2026-12-02' })).toBeNull()
  })
})

describe('food to use soon', () => {
  const tomatoesToUse = () => {
    const home = testHousehold()
    const { pantryItemId } = home.run(home.alex, 'addPantryItem', { name: 'Tomatoes' }).value
    home.run(home.alex, 'updatePantryItem', { pantryItemId, isUseSoon: true })
    home.setNow(NOON + 60 * MINUTE)
    const isUseSoon = () => read(home.db, home.alex, 'pantry', {}, home.now).items[0]!.isUseSoon
    return { home, pantryItemId, isUseSoon }
  }

  it('is fresh again after running out, until that is taken back', () => {
    const { home, pantryItemId, isUseSoon } = tomatoesToUse()
    const { id } = home.run(home.alex, 'setPantryStock', { pantryItemId, dinnersLeft: 0 })
    home.setNow(NOON + 90 * MINUTE)
    home.run(home.alex, 'setPantryStock', { pantryItemId, dinnersLeft: 2 })
    expect(isUseSoon()).toBe(false)
    home.run(home.alex, 'undo', { mutationId: id })
    expect(isUseSoon()).toBe(true)
  })

  it('stays marked after a receipt for an earlier day', () => {
    const { home, isUseSoon } = tomatoesToUse()
    home.confirm(home.addReceipt({ store: 'Corner Market', boughtOn: '2026-11-20', lines: [{ name: 'Tomatoes', cents: 399 }] }))
    expect(isUseSoon()).toBe(true)
  })

  it('is fresh again once more is bought, until that is taken back', () => {
    const { home, pantryItemId, isUseSoon } = tomatoesToUse()
    home.run(home.alex, 'setPantryStock', { pantryItemId, dinnersLeft: 2 })
    expect(isUseSoon()).toBe(true)
    const itemId = home.addItem(home.addTrip(), 'Tomatoes')
    const { id } = home.run(home.alex, 'tickItem', { itemId, seen: [] })
    expect(isUseSoon()).toBe(false)
    home.run(home.alex, 'undo', { mutationId: id })
    expect(isUseSoon()).toBe(true)
  })
})

describe('an item typed for the next list that arrives late', () => {
  const add = (home: ReturnType<typeof testHousehold>, tripId: string, isForNextList?: boolean) => home.run(home.alex, 'addItem', { tripId, itemId: randomUUID(), name: 'Milk', isForNextList })
  const names = (home: ReturnType<typeof testHousehold>, tripId: string) => home.shopping(tripId).items.map((i) => i.name)

  it.each([
    ['finished', (home: ReturnType<typeof testHousehold>, tripId: string) => home.run(home.sam, 'finishTrip', { tripId, isDone: true })],
    ['deleted', (home: ReturnType<typeof testHousehold>, tripId: string) => home.run(home.sam, 'removeTrip', { tripId })],
  ])('goes on the one after it when that trip was %s', (_, close) => {
    const home = testHousehold()
    const [first, second] = [home.addTrip('2026-12-12'), home.addTrip('2026-12-19')]
    close(home, first)
    add(home, first, true)
    expect(names(home, second)).toEqual(['Milk'])
  })

  it('stays where it was typed when there is no other list, or when it was typed on that list', () => {
    const home = testHousehold()
    const first = home.addTrip('2026-12-12')
    home.run(home.sam, 'finishTrip', { tripId: first, isDone: true })
    add(home, first, true)
    home.addTrip('2026-12-19')
    add(home, first)
    expect(names(home, first)).toEqual(['Milk', 'Milk'])
  })
})

it('takes a name in any alphabet', () => {
  const home = testHousehold()
  const tripId = home.addTrip()
  for (const name of ['豆腐', '김치', 'กุ้ง', 'กั้ง', 'चीनी', 'चना', 'Jalapeño']) home.addItem(tripId, name)
  const duplicates = () => checksFor(home.shopping(tripId)).flatMap((c) => (c.kind === 'duplicate' ? c.title : []))
  expect(duplicates()).toEqual([])
  for (const name of ['Jalapenos', '豆腐 ❤️']) home.addItem(tripId, name)
  expect(duplicates()).toEqual(['Jalapenos added twice', '豆腐 ❤️ added twice'])
})

describe('departments the household chose', () => {
  const withDepartments = (...names: string[]) => {
    const home = testHousehold()
    const set = (...departments: { name: string; isFood?: boolean }[]) => home.run(home.alex, 'setDepartments', { departments: [...departments, { name: 'Other' }] })
    set(...names.map((name) => ({ name })))
    return { home, set, settings: () => read(home.db, home.alex, 'settings', {}, home.now) }
  }

  it.each([
    [true, { 'Soy sauce': 'in' }],
    [false, {}],
  ])('puts what is bought in an added one into the pantry only if it holds food: %s', (isFood, pantry) => {
    const { home, set } = withDepartments()
    set({ name: 'Corner aisle', isFood })
    home.run(home.alex, 'tickItem', { itemId: home.addItem(home.addTrip(), 'Soy sauce', { department: 'Corner aisle' }), seen: [] })
    expect(home.pantry()).toEqual(pantry)
  })

  it.each([
    ['is open', () => {}],
    ['is finished', (home: ReturnType<typeof testHousehold>, tripId: string) => home.run(home.sam, 'finishTrip', { tripId, isDone: true })],
    ['was deleted', (home: ReturnType<typeof testHousehold>, tripId: string) => home.run(home.sam, 'removeTrip', { tripId })],
  ])('finds the last choice for a food when a newer list with it %s', (_, close) => {
    const { home } = withDepartments('Produce', 'Salad bar')
    const older = home.addItem(home.addTrip('2026-12-12'), 'Spinach')
    home.setNow(NOON + DAY)
    const newer = home.addTrip('2026-12-14')
    home.addItem(newer, 'Spinach')
    close(home, newer)
    home.run(home.alex, 'updateItem', { itemId: older, department: 'Salad bar' })
    home.setNow(NOON + 2 * DAY)
    const next = home.addTrip('2026-12-15')
    home.run(home.alex, 'swapItem', { itemId: home.addItem(next, 'Lettuce'), name: 'Spinach' })
    home.setNow(NOON + 3 * DAY)
    const itemId = home.addItem(next, 'Spinach')
    expect(home.shopping(next).items.find((i) => i.id === itemId)!.department).toBe('Salad bar')
  })

  it('finds the last choice for a food that was typed twice and merged', () => {
    const { home } = withDepartments('Produce', 'Salad bar')
    const tripId = home.addTrip('2026-12-12')
    const itemId = home.addItem(tripId, 'Spinach')
    home.setNow(NOON + DAY)
    home.run(home.alex, 'mergeItems', { itemId, otherId: home.addItem(tripId, 'Spinach') })
    home.run(home.alex, 'updateItem', { itemId, department: 'Salad bar' })
    home.setNow(NOON + 2 * DAY)
    const next = home.addTrip('2026-12-15')
    home.addItem(next, 'Spinach')
    expect(home.shopping(next).items[0]!.department).toBe('Salad bar')
  })

  it('remembers the last department someone chose for a food', () => {
    const { home } = withDepartments('Produce', 'Salad bar')
    home.addItem(home.addTrip(), 'Spinach')
    home.setNow(NOON + DAY)
    const latest = home.addTrip('2026-12-14')
    home.run(home.alex, 'updateItem', { itemId: home.addItem(latest, 'Spinach'), department: 'Salad bar' })
    home.setNow(NOON + 2 * DAY)
    const next = home.addTrip('2026-12-15')
    home.addItem(next, 'Spinach')
    expect(home.shopping(next).items[0]!.department).toBe('Salad bar')
  })

  it('brings a hidden one back with its items, however it is typed', () => {
    const { home, set, settings } = withDepartments('Pet shop')
    const tripId = home.addTrip()
    home.addItem(tripId, 'Dog treats', { department: 'Pet shop' })
    set()
    expect(settings().hiddenDepartments).toContain('Pet shop')
    set({ name: 'pet shop' }, { name: 'frozen' })
    expect(settings().departments).toEqual(['Pet shop', 'Frozen', 'Other'])
    expect(home.shopping(tripId).items[0]!.department).toBe('Pet shop')
  })

  it.each([
    ['without Other', [{ name: 'Produce' }]],
    ['with one named twice', [{ name: 'Pharmacy' }, { name: 'pharmacy' }, { name: 'Other' }]],
  ])('refuses a list %s', (_, departments) => {
    const home = testHousehold()
    expect(home.tryRun(home.alex, 'setDepartments', { departments })).toMatchObject({ ok: false, code: 'bad-input' })
  })

  it('refuses to put an item in one that is not there', () => {
    const { home } = withDepartments('Produce')
    const itemId = home.addItem(home.addTrip(), 'Milk')
    expect(home.tryRun(home.alex, 'updateItem', { itemId, department: 'Pharmacy' })).toMatchObject({ ok: false, code: 'bad-department' })
  })
})
