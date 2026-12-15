import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { describe, expect, it } from 'vitest'
import { read, type MutationInputs } from '../index'
import { DAY, NOON, testHousehold } from './household.testing'

type Home = ReturnType<typeof testHousehold>
const budgetOf = (home: Home, period?: string) => read(home.db, home.alex, 'budget', period ? { period } : {}, home.now).categories

describe('what a receipt adds to the pantry', () => {
  const steps = {
    tick: (home: Home, itemId: string) => home.run(home.alex, 'tickItem', { itemId, seen: [] }),
    confirm: (home: Home, _: string, receiptId: string) => home.confirm(receiptId),
  }

  it.each([
    ['before', ['tick', 'confirm']],
    ['after', ['confirm', 'tick']],
  ] as const)('counts an item once when it is ticked %s the receipt is confirmed', (_, order) => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Chicken thighs', { amount: 2, unit: 'packs' })
    const receiptId = home.addReceipt({ tripId, lines: [{ name: 'Chicken thighs', count: 2, cents: 2000 }] })
    for (const step of order) steps[step](home, itemId, receiptId)
    expect(home.pantry()).toEqual({ 'Chicken thighs': 1 })
  })

  it.each([
    ['the next one is a new row', false],
    ['the same row is ticked again', true],
  ])('counts one purchase after "Not bought" when %s', (_, isSameRow) => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const storeId = randomUUID()
    home.run(home.alex, 'saveStore', { storeId, name: 'Corner Market' })
    const first = home.addItem(tripId, 'Beef', { storeId })
    steps.tick(home, first)
    home.confirm(home.addReceipt({ tripId, boughtOn: '2026-12-01', lines: [{ name: 'Eggs', cents: 399 }] }))
    const check = () => home.shopping(tripId).checks.find((c) => c.kind === 'not-on-receipt')
    home.run(home.alex, 'answerCheck', { tripId, key: check()!.key, answer: 'no' })
    expect(home.pantry()).toEqual({ Eggs: 'in' })
    home.setNow(NOON + DAY)
    if (isSameRow) home.run(home.alex, 'clearItem', { itemId: first, seen: home.shopping(tripId).items[0]!.marks.map((m) => m.id) })
    steps.tick(home, isSameRow ? first : home.addItem(tripId, 'Beef', { storeId }))
    expect(home.pantry()).toEqual({ Eggs: 'in', Beef: 1 })
    home.confirm(home.addReceipt({ tripId, boughtOn: '2026-12-02', lines: [{ name: 'Beef', cents: 1000 }] }))
    expect(home.pantry()).toEqual({ Eggs: 'in', Beef: 1 })
  })

  it('gives two rows a line each when they were ticked after the receipt was typed in', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const storeId = randomUUID()
    home.run(home.alex, 'saveStore', { storeId, name: 'Corner Market' })
    const rows = [home.addItem(tripId, 'Beef', { storeId }), home.addItem(tripId, 'Beef')]
    const receiptId = home.addReceipt({ tripId, lines: [{ name: 'Beef', cents: 1000 }, { name: 'Beef', cents: 1200 }] })
    for (const row of rows) steps.tick(home, row)
    home.confirm(receiptId)
    expect(home.pantry()).toEqual({ Beef: 2 })
  })

  it('keeps two foods apart after a swap that was undone', () => {
    const home = testHousehold()
    home.run(home.alex, 'addEasyDinner', { dinnerId: randomUUID(), name: 'Frozen pizza', keepOnHand: 1, atHome: 0 })
    const tripId = home.addTrip()
    const itemId = home.shopping(tripId).items[0]!.id
    const { id } = home.run(home.alex, 'swapItem', { itemId, name: 'Ravioli' })
    home.run(home.alex, 'undo', { mutationId: id })
    steps.tick(home, itemId)
    home.run(home.alex, 'planDinner', { day: '2026-12-14', dinnerId: home.addDinner('Ravioli night', [{ food: 'Ravioli' }]) })
    home.remake(tripId)
    expect(home.shopping(tripId).items.map((i) => i.name)).toEqual(['Frozen pizza', 'Ravioli'])
  })

  it('counts the same food bought on two days twice', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    for (const boughtOn of ['2026-12-12', '2026-12-13']) {
      steps.tick(home, home.addItem(tripId, 'Beef'))
      home.confirm(home.addReceipt({ tripId, boughtOn, lines: [{ name: 'Beef', cents: 1000 }] }))
      home.setNow(home.now + DAY)
    }
    expect(home.pantry()).toEqual({ Beef: 2 })
    expect(home.shopping(tripId).checks).toEqual([])
  })

  it.each([
    ['cooked, then synced', ['cook', 'tick']],
    ['synced, then cooked', ['tick', 'cook']],
  ])('ends with the same stock when shopping was %s', (_, order) => {
    const home = testHousehold()
    const dinnerId = home.addDinner('Curry', [{ food: 'Chicken thighs', amount: 500, unit: 'g' }])
    const plan = ['2026-12-13', '2026-12-14'].map((day) => home.run(home.alex, 'planDinner', { day, dinnerId }).value.plannedId as string)
    const tripId = home.addTrip()
    const [item] = home.shopping(tripId).items
    home.run(home.alex, 'setPantryStock', { pantryItemId: home.run(home.alex, 'addPantryItem', { name: 'Chicken thighs' }).value.pantryItemId, dinnersLeft: 1 })
    home.setNow(NOON + 12.5 * DAY)
    for (const step of order) {
      if (step === 'cook') home.run(home.alex, 'markCooked', { plannedId: plan[0]! })
      else home.run(home.sam, 'tickItem', { itemId: item!.id, seen: [] }, { at: NOON + 11 * DAY })
    }
    expect(home.pantry()).toEqual({ 'Chicken thighs': 2 })
  })

  it.each([
    ['cooked, then synced', ['cook', 'tick']],
    ['synced, then cooked', ['tick', 'cook']],
  ])('leaves nothing when the only pack was used and shopping was %s', (_, order) => {
    const home = testHousehold()
    const { plannedId } = home.run(home.alex, 'planDinner', { day: '2026-12-13', dinnerId: home.addDinner('Curry', [{ food: 'Chicken thighs', amount: 500, unit: 'g' }]) }).value
    const tripId = home.addTrip()
    const [item] = home.shopping(tripId).items
    home.setNow(NOON + 12.5 * DAY)
    for (const step of order) {
      if (step === 'cook') home.run(home.alex, 'markCooked', { plannedId })
      else home.run(home.sam, 'tickItem', { itemId: item!.id, seen: [] }, { at: NOON + 11 * DAY })
    }
    expect(home.pantry()).toEqual({})
    home.run(home.alex, 'undoCooked', { plannedId })
    expect(home.pantry()).toEqual({ 'Chicken thighs': 1 })
  })

  it('takes a dinner out when it is cooked and puts it back when that is undone', () => {
    const home = testHousehold()
    const { pantryItemId } = home.run(home.alex, 'addPantryItem', { name: 'Chicken thighs', dinnersLeft: 3 }).value
    const { plannedId } = home.run(home.alex, 'planDinner', { day: '2026-12-01', dinnerId: home.addDinner('Curry', [{ food: 'chicken thighs', amount: 500, unit: 'g' }]) }).value
    home.run(home.alex, 'markCooked', { plannedId })
    expect(home.pantry()).toEqual({ 'Chicken thighs': 2 })
    home.run(home.alex, 'undoCooked', { plannedId })
    expect(home.pantry()).toEqual({ 'Chicken thighs': 3 })
    expect(pantryItemId).toBeTruthy()
  })

  it.each([
    ['the tick', 1],
    ['nothing better than the day', 0],
  ])('dates an afternoon purchase by %s', (_, left) => {
    const home = testHousehold()
    const HOUR = DAY / 24
    const tripId = home.addTrip('2026-12-01')
    const itemId = home.addItem(tripId, 'Chicken thighs')
    const { pantryItemId } = home.run(home.alex, 'addPantryItem', { name: 'Chicken thighs', dinnersLeft: 1 }).value
    home.setNow(NOON + 2 * HOUR)
    home.run(home.alex, 'setPantryStock', { pantryItemId, dinnersLeft: 0 })
    // A tick from the next day is someone catching up, so it says nothing about when it was bought.
    home.setNow(NOON + (left ? 3 : 24) * HOUR)
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    home.setNow(NOON + 25 * HOUR)
    home.confirm(home.addReceipt({ tripId, boughtOn: '2026-12-01', lines: [{ name: 'Chicken thighs', cents: 1000 }] }))
    expect(home.pantry()).toEqual(left ? { 'Chicken thighs': left } : {})
  })

  it('matches a purchase that the other person had taken off the list', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Chicken thighs')
    home.setNow(NOON + DAY)
    home.run(home.sam, 'removeItem', { itemId })
    home.run(home.alex, 'tickItem', { itemId, seen: [] }, { at: NOON + DAY / 2 })
    home.confirm(home.addReceipt({ tripId, boughtOn: '2026-12-01', lines: [{ name: 'Chicken thighs', cents: 1000 }] }))
    expect(home.pantry()).toEqual({ 'Chicken thighs': 1 })
    expect(read(home.db, home.alex, 'tripSummary', { tripId }, home.now).groups.map((g) => g.kind)).toEqual(['no-quote'])
  })

  it('adds the dinners a person typed on one line to what the other line makes', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    home.addItem(tripId, 'Chicken thighs')
    const receiptId = home.addReceipt({ tripId, lines: [{ name: 'Chicken thighs', cents: 1000 }, { name: 'Chicken thighs', cents: 3000 }] })
    home.run(home.alex, 'updateReceiptLine', { lineId: read(home.db, home.alex, 'receipt', { receiptId }, home.now).lines[1]!.id, covers: 3 })
    home.confirm(receiptId)
    expect(home.pantry()).toEqual({ 'Chicken thighs': 4 })
  })

  it.each([
    ['the line is given the item’s name', (home: Home, receiptId: string) => home.run(home.alex, 'updateReceiptLine', { lineId: read(home.db, home.alex, 'receipt', { receiptId }, home.now).lines[0]!.id, name: 'Chicken thighs' }), 'Poulet', true],
    ['the item arrives from a phone after the receipt', (home: Home, _: string, tripId: string) => home.run(home.sam, 'tickItem', { itemId: home.addItem(tripId, 'Chicken thighs'), seen: [] }), 'Chicken thighs', false],
  ] as const)('counts a purchase once when %s', (_, act, printed, isOnList) => {
    const home = testHousehold()
    const tripId = home.addTrip()
    if (isOnList) home.run(home.alex, 'tickItem', { itemId: home.addItem(tripId, 'Chicken thighs'), seen: [] })
    const receiptId = home.addReceipt({ tripId, lines: [{ name: printed, cents: 1000 }] })
    act(home, receiptId, tripId)
    home.confirm(receiptId)
    expect(home.pantry()).toEqual({ 'Chicken thighs': 1 })
  })

  it.each([
    ['before', ['tick', 'confirm']],
    ['after', ['confirm', 'tick']],
  ])('counts a removed item once when its tick syncs %s a receipt with a longer name', (_, order) => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Chicken thighs')
    home.run(home.sam, 'removeItem', { itemId })
    for (const step of order) {
      if (step === 'tick') home.run(home.alex, 'tickItem', { itemId, seen: [] })
      else home.confirm(home.addReceipt({ tripId, lines: [{ name: 'Boneless chicken thighs', cents: 1000 }] }))
    }
    expect(Object.values(home.pantry())).toEqual([1])
  })

  it.each([
    ['the same food', 'Chicken thighs', 'Boneless skinless thighs', { 'Chicken thighs': 1 }],
    ['a cut of the same food', 'Chicken', 'Chicken thighs', { Chicken: 1 }],
    ['another food', 'Chicken thighs', 'Chicken broth', { 'Chicken thighs': 1, 'Chicken broth': 1 }],
    ['another food that starts the same', 'Chicken', 'Chicken broth', { Chicken: 1, 'Chicken broth': 1 }],
    ['another food that ends the same', 'Chicken', 'Canned chicken', { Chicken: 1, 'Canned chicken': 1 }],
  ])('after a matched line is renamed to %s, counts what was bought', (_, listed, name, pantry) => {
    const home = testHousehold()
    const tripId = home.addTrip()
    home.run(home.alex, 'tickItem', { itemId: home.addItem(tripId, listed), seen: [] })
    const receiptId = home.addReceipt({ tripId, lines: [{ name: listed, cents: 1000 }] })
    home.run(home.alex, 'updateReceiptLine', { lineId: read(home.db, home.alex, 'receipt', { receiptId }, home.now).lines[0]!.id, name })
    home.confirm(receiptId)
    expect(home.pantry()).toEqual(pantry)
  })

  it.each([
    ['sounds like it', 'Chicken salad', { 'Chicken salad': 1, Chicken: 1 }],
    ['was bought again', 'Chicken', { Chicken: 2 }],
  ])('does not give an earlier day’s line to a new item that %s', (_, name, pantry) => {
    const home = testHousehold()
    const tripId = home.addTrip('2026-12-01')
    home.confirm(home.addReceipt({ tripId, boughtOn: '2026-12-01', lines: [{ name, cents: 600 }] }))
    home.setNow(NOON + DAY)
    home.run(home.alex, 'tickItem', { itemId: home.addItem(tripId, 'Chicken'), seen: [] })
    expect(home.pantry()).toEqual(pantry)
  })

  it('dates each purchase of one item by its own day', () => {
    const home = testHousehold()
    const tripId = home.addTrip('2026-12-01')
    home.addItem(tripId, 'Chicken thighs', { amount: 2, unit: 'packs' })
    const buy = (boughtOn: string) => home.confirm(home.addReceipt({ tripId, boughtOn, lines: [{ name: 'Chicken thighs', cents: 1000, count: 2 }] }))
    home.setNow(NOON + DAY / 4)
    buy('2026-12-01')
    const { id } = read(home.db, home.alex, 'pantry', {}, home.now).items[0]!
    home.run(home.alex, 'setPantryStock', { pantryItemId: id, dinnersLeft: 0 })
    home.setNow(NOON + DAY)
    buy('2026-12-02')
    expect(home.pantry()).toEqual({ 'Chicken thighs': 1 })
  })

  it('keeps the food when the item on a confirmed receipt is merged into another', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const other = home.addItem(tripId, 'Chicken thighs')
    home.confirm(home.addReceipt({ tripId, lines: [{ name: 'Chicken thighs', cents: 1000 }] }))
    const kept = home.addItem(tripId, 'Boneless chicken')
    home.run(home.alex, 'mergeItems', { itemId: kept, otherId: other })
    expect(Object.values(home.pantry())).toEqual([1])
    expect(read(home.db, home.alex, 'tripSummary', { tripId }, home.now).groups.flatMap((g) => g.entries)).toHaveLength(1)
  })

  it('does not bring back food someone took out of the pantry when an old receipt is corrected', () => {
    const home = testHousehold()
    const receiptId = home.addReceipt({ lines: [{ name: 'Salmon', cents: 900 }, { name: 'Milk', cents: 500 }] })
    home.confirm(receiptId)
    const salmon = read(home.db, home.alex, 'pantry', {}, home.now).items.find((i) => i.name === 'Salmon')!
    home.run(home.alex, 'removePantryItem', { pantryItemId: salmon.id })
    home.run(home.alex, 'updateReceipt', { receiptId, note: 'Checked' })
    expect(home.pantry()).toEqual({ Milk: 'in' })
  })

  it('adds nothing for a ticked item that is not on the confirmed receipt, until someone says it was bought', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    home.run(home.alex, 'saveStore', { storeId: randomUUID(), name: 'Corner Market' })
    const storeId = read(home.db, home.alex, 'settings', {}, home.now).stores[0]!.id
    const itemId = home.addItem(tripId, 'Salmon', { storeId })
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    home.confirm(home.addReceipt({ tripId, lines: [{ name: 'Milk', cents: 500 }] }))
    expect(home.pantry()).toEqual({ Milk: 'in' })
    const check = home.shopping(tripId).checks.find((c) => c.kind === 'not-on-receipt')!
    home.run(home.alex, 'answerCheck', { tripId, key: check.key, answer: 'yes' })
    expect(home.pantry()).toEqual({ Milk: 'in', Salmon: 1 })
  })
})

describe('confirming a receipt', () => {
  it('is refused until the items add up', () => {
    const home = testHousehold()
    const receiptId = home.addReceipt({ totalCents: 1000, lines: [{ name: 'Milk', cents: 900 }] })
    expect(home.tryRun(home.alex, 'confirmReceipt', { receiptId, version: 1 })).toMatchObject({ ok: false, code: 'does-not-add-up', details: { differenceCents: 100 } })
    expect(budgetOf(home).flatMap((c) => c.stores)).toEqual([])
  })

  it('is refused for a likely copy until a person says they are two receipts', () => {
    const home = testHousehold()
    const lines = [{ name: 'Milk', cents: 900 }]
    const first = home.addReceipt({ lines })
    home.confirm(first)
    const second = home.addReceipt({ lines })
    expect(home.tryRun(home.alex, 'confirmReceipt', { receiptId: second, version: 1 })).toMatchObject({ ok: false, code: 'maybe-duplicate', details: { receiptId: first } })
    home.run(home.alex, 'notDuplicate', { receiptId: second, otherId: first })
    home.confirm(second)
  })

  it.each([
    ['category', (home: Home) => {
      const categoryId = randomUUID()
      home.run(home.alex, 'addBudget', { categoryId, name: 'Treats', cents: 5000, fromPeriod: '2026-12-1' })
      return { categoryId }
    }],
    ['trip', () => ({ tripId: null })],
    ['pay period', () => ({ period: '2026-11-2' })],
  ] as const)('is refused when its %s changed after it was opened', (_, patch) => {
    const home = testHousehold()
    const receiptId = home.addReceipt({ tripId: home.addTrip(), lines: [{ name: 'Milk', cents: 500 }] })
    const { version } = read(home.db, home.alex, 'receipt', { receiptId }, home.now)
    home.run(home.sam, 'updateReceipt', { receiptId, ...patch(home) })
    expect(home.tryRun(home.alex, 'confirmReceipt', { receiptId, version })).toMatchObject({ ok: false, code: 'changed-since' })
  })

  it('shows a swap made just before the first tick as a substitution', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Bread', { quotedCents: 300 })
    home.setNow(NOON + DAY)
    home.run(home.alex, 'swapItem', { itemId, name: 'Bagels' })
    home.run(home.alex, 'updateItem', { itemId, quotedCents: 500 })
    home.setNow(NOON + DAY + 1000)
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    home.confirm(home.addReceipt({ tripId, lines: [{ name: 'Bagels', cents: 400 }] }))
    expect(read(home.db, home.alex, 'tripSummary', { tripId }, home.now)).toMatchObject({ plannedCents: 300, groups: [{ kind: 'substitution', cents: 100 }] })
  })

  it.each([
    ['before', ['tick', 'confirm']],
    ['after', ['confirm', 'tick']],
  ])('calls a purchase the same when its tick syncs %s the receipt is confirmed', (_, order) => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Olive oil', { amount: 500, unit: 'mL' })
    home.setNow(NOON + DAY)
    home.run(home.sam, 'updateItem', { itemId, amount: 3, unit: 'L' })
    for (const step of order) {
      if (step === 'tick') home.run(home.alex, 'tickItem', { itemId, seen: [] }, { at: NOON + DAY / 2 })
      else home.confirm(home.addReceipt({ tripId, lines: [{ name: 'Olive oil', amount: 3, unit: 'L', cents: 4000 }] }))
    }
    expect(read(home.db, home.alex, 'tripSummary', { tripId }, home.now).groups.map((g) => g.kind)).toEqual(['stock-up'])
  })

  it('shows a swap that is written down after the receipt as a substitution', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const itemId = home.addItem(tripId, 'Bread', { quotedCents: 300 })
    home.setNow(NOON + DAY)
    home.run(home.alex, 'tickItem', { itemId, seen: [] })
    home.confirm(home.addReceipt({ tripId, lines: [{ name: 'Bagels', cents: 400 }] }))
    home.run(home.alex, 'swapItem', { itemId, name: 'Bagels' })
    expect(read(home.db, home.alex, 'tripSummary', { tripId }, home.now).groups.map((g) => g.kind)).toEqual(['substitution'])
  })

  it('compares with the plan from before shopping, not with a later edit', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const milk = home.addItem(tripId, 'Milk', { amount: 1, unit: 'L' })
    home.setNow(NOON + DAY)
    home.run(home.alex, 'tickItem', { itemId: milk, seen: [] })
    const kindOf = (receiptId: string) => read(home.db, home.alex, 'receipt', { receiptId }, home.now).lines[0]!.kind
    expect(kindOf(home.addReceipt({ tripId, lines: [{ name: 'Milk', amount: 3, unit: 'L', cents: 1500 }] }))).toBe('stock-up')
    home.run(home.alex, 'updateItem', { itemId: milk, amount: 3 })
    expect(kindOf(home.addReceipt({ tripId, boughtOn: '2026-12-11', lines: [{ name: 'Milk', amount: 3, unit: 'L', cents: 1500 }] }))).toBe('stock-up')
  })

  it('is refused when the receipt changed after it was opened', () => {
    const home = testHousehold()
    const receiptId = home.addReceipt({ lines: [{ name: 'Milk', cents: 900 }] })
    const { version, lines } = read(home.db, home.alex, 'receipt', { receiptId }, home.now)
    home.run(home.sam, 'updateReceiptLine', { lineId: lines[0]!.id, splitPeriods: 2 })
    expect(home.tryRun(home.alex, 'confirmReceipt', { receiptId, version })).toMatchObject({ ok: false, code: 'changed-since' })
  })

  it('remembers what a store’s short text means', () => {
    const home = testHousehold()
    const receiptId = home.addReceipt({ lines: [{ rawText: 'ORG PNT BTR', name: 'ORG PNT BTR', isNameUnsure: true, cents: 900 }] })
    const [line] = read(home.db, home.alex, 'receipt', { receiptId }, home.now).lines
    home.run(home.alex, 'confirmName', { lineId: line!.id, name: 'Peanut butter' })
    const next = home.addReceipt({ boughtOn: '2026-12-20', lines: [{ rawText: 'org pnt btr', name: '?', isNameUnsure: true, cents: 950 }] })
    expect(read(home.db, home.alex, 'receipt', { receiptId: next }, home.now).lines[0]).toMatchObject({ name: 'Peanut butter', isNameUnsure: false })
  })
})

describe('a shop just before a pay period starts', () => {
  it('asks which period each receipt is for', () => {
    const home = testHousehold()
    const [groceries, game] = [{ name: 'Rice', cents: 900 }, { name: 'Game', cents: 4000 }].map((line) => home.addReceipt({ boughtOn: '2026-11-28', lines: [line] })) as [string, string]
    const asked = (receiptId: string) => read(home.db, home.alex, 'receipt', { receiptId }, home.now).periodsToAsk?.map((p) => p.key)
    expect(asked(groceries)).toEqual(['2026-11-2', '2026-12-1'])
    home.run(home.alex, 'updateReceipt', { receiptId: groceries, period: '2026-12-1' })
    home.run(home.alex, 'updateReceipt', { receiptId: game, period: '2026-11-2' })
    expect([asked(groceries), asked(game)]).toEqual([undefined, undefined])
    home.confirm(groceries)
    home.confirm(game)
    expect(['2026-11-2', '2026-12-1'].map((period) => budgetOf(home, period)[0]!.spentCents)).toEqual([4000, 900])
  })

  it('has the budget of the period it is for', () => {
    const home = testHousehold()
    home.run(home.alex, 'setBudgets', { fromPeriod: '2026-12-1', amounts: [{ categoryId: home.groceries, cents: 300_00 }] })
    const tripId = home.addTrip('2026-11-28')
    expect(read(home.db, home.alex, 'shopping', { tripId }, home.now).trip.budgetCents).toBe(300_00)
  })
})

describe('budget totals', () => {
  it('share a split line over later pay periods and follow the receipt’s category and tax', () => {
    const home = testHousehold()
    home.run(home.alex, 'setBudgets', { fromPeriod: '2026-12-1', amounts: [{ categoryId: home.groceries, cents: 300_00 }] })
    const petId = randomUUID()
    home.run(home.alex, 'addBudget', { categoryId: petId, name: 'Pets', cents: 50_00, fromPeriod: '2026-12-1' })
    const receiptId = home.addReceipt({ boughtOn: '2026-12-05', taxCents: 130, lines: [{ name: 'Rice', cents: 900 }, { name: 'Pet food', cents: 1000, isTaxed: true, categoryId: petId }] })
    const pet = read(home.db, home.alex, 'receipt', { receiptId }, home.now).lines[1]!
    home.run(home.alex, 'updateReceiptLine', { lineId: pet.id, splitPeriods: 3 })
    home.confirm(receiptId)
    const spent = (period: string) => budgetOf(home, period).map((c) => [c.name, c.spentCents])
    expect(spent('2026-12-1')).toEqual([['Groceries', 900], ['Pets', 377]])
    expect(spent('2026-12-2')).toEqual([['Groceries', 0], ['Pets', 377]])
    expect(spent('2027-01-1')).toEqual([['Groceries', 0], ['Pets', 376]])
    expect(spent('2027-01-2')).toEqual([['Groceries', 0], ['Pets', 0]])
  })

  it('move what the first half left, or went over by, to the second half but not to the next month', () => {
    const home = testHousehold()
    home.run(home.alex, 'setBudgets', { fromPeriod: '2026-12-1', amounts: [{ categoryId: home.groceries, cents: 300_00 }] })
    const allowance = (period: string) => {
      const { limitCents, carriedCents, monthLeftCents } = budgetOf(home, period)[0]!
      return [limitCents, carriedCents, monthLeftCents]
    }
    home.confirm(home.addReceipt({ boughtOn: '2026-12-05', lines: [{ name: 'Rice', cents: 297_00 }] }))
    expect(allowance('2026-12-1')).toEqual([300_00, 0, 303_00])
    expect(allowance('2026-12-2')).toEqual([303_00, 3_00, 303_00])

    home.confirm(home.addReceipt({ boughtOn: '2026-12-06', lines: [{ name: 'Beans', cents: 8_00 }] }))
    home.confirm(home.addReceipt({ boughtOn: '2026-12-20', lines: [{ name: 'Beef', cents: 95_00 }] }))
    expect(allowance('2026-12-1')).toEqual([300_00, 0, 200_00])
    expect(allowance('2026-12-2')).toEqual([295_00, -5_00, 200_00])
    expect(allowance('2027-01-1')).toEqual([300_00, 0, 600_00])
  })

  it('add both halves together for the month', () => {
    const home = testHousehold()
    const giftsId = randomUUID()
    home.run(home.alex, 'setBudgets', { fromPeriod: '2026-12-1', amounts: [{ categoryId: home.groceries, cents: 300_00 }] })
    home.run(home.alex, 'addBudget', { categoryId: giftsId, name: 'Gifts', cents: 80_00, fromPeriod: '2026-12-2' })
    home.confirm(home.addReceipt({ boughtOn: '2026-12-05', lines: [{ name: 'Rice', cents: 297_00 }] }))
    home.confirm(home.addReceipt({ boughtOn: '2026-12-20', lines: [{ name: 'Beef', cents: 95_00 }, { name: 'Scarf', cents: 30_00, categoryId: giftsId }] }))
    const { categories, label, range } = read(home.db, home.alex, 'budgetMonth', { month: '2026-12' }, home.now)
    expect([label, range]).toEqual(['December', 'December 1 to 31'])
    expect(categories.map((c) => [c.name, c.limitCents, c.spentCents, c.leftCents, c.halfCents])).toEqual([
      ['Groceries', 600_00, 392_00, 208_00, [297_00, 95_00]],
      ['Gifts', 80_00, 30_00, 50_00, [0, 30_00]],
    ])
    expect(categories[0]!.stores).toMatchObject([{ cents: 392_00 }])
  })

  it('list what a note says apart from the rest of that store, only in the category it was written for', () => {
    const home = testHousehold()
    const otherId = randomUUID()
    home.run(home.alex, 'addBudget', { categoryId: otherId, name: 'Other', cents: null, fromPeriod: '2026-12-1' })
    const receiptId = home.addReceipt({ boughtOn: '2026-12-05', lines: [{ name: 'Rice', cents: 900 }, { name: 'Scarf', cents: 3000, categoryId: otherId }, { name: 'Gift card', cents: 2500, categoryId: otherId }, { name: 'Batteries', cents: 1800, categoryId: otherId }] })
    home.run(home.alex, 'setBudgetNote', { receiptId, categoryId: otherId, note: 'Christmas' })
    home.run(home.alex, 'updateReceiptLine', { lineId: read(home.db, home.alex, 'receipt', { receiptId }, home.now).lines[3]!.id, budgetNote: 'Batteries' })
    home.confirm(receiptId)
    expect(budgetOf(home, '2026-12-1').map((c) => [c.name, c.spentCents, c.stores.map((s) => [s.note, s.cents])])).toEqual([['Groceries', 900, [['', 900]]], ['Other', 7300, [['Christmas', 5500], ['Batteries', 1800]]]])
  })

  it('show Home what is left of the pay period and of the whole month', () => {
    const home = testHousehold()
    home.run(home.alex, 'setBudgets', { fromPeriod: '2026-12-1', amounts: [{ categoryId: home.groceries, cents: 300_00 }] })
    home.confirm(home.addReceipt({ boughtOn: '2026-12-01', lines: [{ name: 'Rice', cents: 120_00 }] }))
    const { month, left } = read(home.db, home.alex, 'home', {}, home.now)
    expect(month).toBe('December')
    expect(left.map((c) => [c.name, c.limitCents, c.spentCents, c.monthLimitCents, c.monthLeftCents])).toEqual([['Groceries', 300_00, 120_00, 600_00, 480_00]])
  })

  it('carry nothing from a first half that had no budget', () => {
    const home = testHousehold()
    home.run(home.alex, 'setBudgets', { fromPeriod: '2026-12-2', amounts: [{ categoryId: home.groceries, cents: 300_00 }] })
    home.confirm(home.addReceipt({ boughtOn: '2026-12-05', lines: [{ name: 'Rice', cents: 50_00 }] }))
    expect(budgetOf(home, '2026-12-2')[0]).toMatchObject({ limitCents: 300_00, carriedCents: 0, monthLeftCents: null })
  })

  it('change only after a person agrees to exactly the receipts that would move', () => {
    const home = testHousehold()
    const receiptId = home.addReceipt({ boughtOn: '2026-12-13', lines: [{ name: 'Rice', cents: 900 }] })
    home.confirm(receiptId)
    const input: MutationInputs['setPeriodStarts'] = { starts: [{ period: '2026-12-2', startsOn: '2026-12-12' }] }
    const refused = home.tryRun(home.alex, 'setPeriodStarts', input)
    expect(refused).toMatchObject({ ok: false, code: 'receipts-move', details: { receipts: [{ id: receiptId }] } })
    expect(budgetOf(home, '2026-12-1')[0]!.spentCents).toBe(900)
    home.run(home.alex, 'setPeriodStarts', { ...input, moving: [receiptId] })
    expect(budgetOf(home, '2026-12-2')[0]!.spentCents).toBe(900)
  })
})

describe('how a receipt was paid', () => {
  it.each([
    ['not set', null],
    ['not yet debit or credit', 'unclassified'],
  ] as const)('refuses to confirm while the method is %s', (_, method) => {
    const home = testHousehold()
    const cardId = randomUUID()
    if (method) home.run(home.alex, 'saveCard', { cardId, name: 'Green card' })
    const receiptId = home.addReceipt({ cardId: method ? cardId : null, lines: [{ name: 'Milk', cents: 500 }] })
    expect(home.tryRun(home.alex, 'confirmReceipt', { receiptId, version: 1 })).toMatchObject({ ok: false, code: 'classify-method', details: { cardId: method ? cardId : null } })
    home.run(home.alex, 'saveCard', { cardId, name: 'Green card', kind: 'debit' })
    home.run(home.alex, 'updateReceipt', { receiptId, cardId })
    home.confirm(receiptId)
  })

  it('moves a confirmed receipt only to a method that is debit or credit', () => {
    const home = testHousehold()
    const receiptId = home.addReceipt({ lines: [{ name: 'Milk', cents: 500 }] })
    home.confirm(receiptId)
    const cardId = randomUUID()
    home.run(home.alex, 'saveCard', { cardId, name: 'Green card' })
    expect(home.tryRun(home.alex, 'updateReceipt', { receiptId, cardId })).toMatchObject({ ok: false, code: 'classify-method' })
    expect(home.tryRun(home.alex, 'updateReceipt', { receiptId, cardId: null })).toMatchObject({ ok: false, code: 'classify-method' })
  })

  it('shows what stays unpaid after the month for a split credit line', () => {
    const home = testHousehold()
    const receiptId = home.addReceipt({ boughtOn: '2027-05-30', lines: [{ name: 'Freezer', cents: 300_00 }] })
    home.run(home.alex, 'updateReceipt', { receiptId, period: '2027-06-1' })
    const [line] = read(home.db, home.alex, 'receipt', { receiptId }, home.now).lines
    home.run(home.alex, 'updateReceiptLine', { lineId: line!.id, splitPeriods: 3 })
    expect(read(home.db, home.alex, 'receipt', { receiptId }, home.now).unpaidAfterMonthCents).toBe(100_00)
  })

  it('leaves nothing unpaid after the month for debit', () => {
    const home = testHousehold()
    const cardId = randomUUID()
    home.run(home.alex, 'saveCard', { cardId, name: 'Bank card', kind: 'debit' })
    const receiptId = home.addReceipt({ cardId, lines: [{ name: 'Freezer', cents: 300_00 }] })
    const [line] = read(home.db, home.alex, 'receipt', { receiptId }, home.now).lines
    home.run(home.alex, 'updateReceiptLine', { lineId: line!.id, splitPeriods: 4 })
    expect(read(home.db, home.alex, 'receipt', { receiptId }, home.now).unpaidAfterMonthCents).toBe(0)
  })
})
