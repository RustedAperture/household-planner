import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { describe, expect, it } from 'vitest'
import { nextReading, read } from '../index'
import { foodKey } from '../domain'
import { DAY, MINUTE, testHousehold } from './household.testing'
import { pricesFor } from './prices'

type Home = ReturnType<typeof testHousehold>
const addStore = (home: Home, name: string) => {
  const storeId = randomUUID()
  home.run(home.alex, 'saveStore', { storeId, name })
  return storeId
}
const receiptOf = (home: Home, receiptId: string) => read(home.db, home.alex, 'receipt', { receiptId }, home.now)
const receiptsOf = (home: Home) => read(home.db, home.alex, 'receipts', {}, home.now)
const toReview = (home: Home) => read(home.db, home.alex, 'home', {}, home.now).toReview

const JAM = 'MAPLE FOODS / JAM 4.00 / SUBTOTAL 4.00 / TOTAL 4.00 / 12/11/2026'

describe('from a photo to a draft', () => {
  it('makes a draft with its store, date, items and total', () => {
    const home = testHousehold()
    const storeId = addStore(home, 'Maple Foods')
    const id = home.readPhoto('MAPLE FOODS / LAMP HMRJ 10.00 / JAM MRJ 4.00 / SUBTOTAL 14.00 / HST 1.30 / TOTAL 15.30 / 12/11/2026')
    expect(receiptOf(home, id)).toMatchObject({ status: 'draft', storeId, boughtOn: '2026-12-11', totalCents: 1530, taxCents: 130, differenceCents: 0, photoId: id, lines: [{ rawText: 'LAMP', cents: 1000, isTaxed: true }, { rawText: 'JAM', cents: 400, isTaxed: false }] })
    expect(receiptsOf(home)).toMatchObject({ readings: [], drafts: [{ id }] })
  })

  it('goes by the day the photo was taken, if the phone kept it', () => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    const text = 'MAPLE FOODS / JAM 4.00 / TOTAL 4.00 / 11/09/2026'
    const [taken, added] = [home.readPhoto(text, { photoId: home.addPhoto('2026-09-20') }), home.readPhoto(text)]
    expect([taken, added].map((id) => receiptOf(home, id).boughtOn)).toEqual(['2026-09-11', '2026-11-09'])
  })

  it('makes one receipt when the same photo is sent twice', () => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    const photoId = home.addPhoto()
    home.run(home.alex, 'addReceiptPhoto', { photoId, addedOn: '2026-12-12' })
    home.readPhoto(JAM, { photoId })
    home.run(home.alex, 'addReceiptPhoto', { photoId, addedOn: '2026-12-12' })
    expect(receiptsOf(home)).toMatchObject({ readings: [], drafts: [{ id: photoId }] })
  })

  it.each([
    ['store', 'CORNER SHOP / JAM 4.00 / TOTAL 4.00 / 12/11/2026', { store: 'CORNER SHOP', boughtOn: '2026-12-11', totalCents: 400 }],
    ['date', 'MAPLE FOODS / JAM 4.00 / TOTAL 4.00', { store: 'Maple Foods', boughtOn: null, totalCents: 400 }],
    ['total', 'MAPLE FOODS / JAM 4.00 / 12/11/2026', { store: 'Maple Foods', boughtOn: '2026-12-11', totalCents: null }],
  ] as const)('asks for the %s when it cannot be read, and makes nothing up', (missing, text, shown) => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    const id = home.readPhoto(text)
    expect(receiptsOf(home)).toMatchObject({ drafts: [], readings: [{ id, status: 'incomplete', missing: [missing], ...shown }] })
    expect(read(home.db, home.alex, 'reading', { readingId: id }, home.now)).toMatchObject({ store: shown.store, missing: [missing], printed: { lines: [{ rawText: 'JAM', cents: 400 }] } })
    expect(home.db.select().from(schema.store).all()).toHaveLength(1)
    expect(toReview(home).count).toBe(1)
  })

  it('does not count a photo as one to review while it is being read', () => {
    const home = testHousehold()
    home.run(home.alex, 'addReceiptPhoto', { photoId: home.addPhoto(), addedOn: '2026-12-12' })
    expect(toReview(home).count).toBe(0)
    expect(receiptsOf(home).readings).toMatchObject([{ status: 'waiting' }])
  })

  it('keeps the items of a half-read receipt when it is filled in, and knows the store next time', () => {
    const home = testHousehold()
    const text = 'CRNR SHP #4 / JAM 4.00 / TOTAL 4.00 / 12/11/2026'
    const id = home.readPhoto(text)
    const { printed } = read(home.db, home.alex, 'reading', { readingId: id }, home.now)
    home.run(home.alex, 'saveReceipt', { receiptId: id, version: 0, store: 'Corner Shop', boughtOn: '2026-12-11', totalCents: 400, lines: printed!.lines.map((l) => ({ ...l, name: l.rawText })) })
    expect(receiptOf(home, id)).toMatchObject({ store: 'Corner Shop', photoId: id, lines: [{ id: printed!.lines[0]!.id, rawText: 'JAM' }] })
    const next = home.readPhoto(text)
    expect(receiptOf(home, next).store).toBe('Corner Shop')
  })

  it.each([
    ['after three failed tries', [null, null, null], ['waiting', 'waiting', 'unreadable']],
    ['at once when there is nothing to read', ['120km\n8%'], ['unreadable']],
  ])('says a photo is unreadable %s', (_, tries, expected) => {
    const home = testHousehold()
    const photoId = home.addPhoto()
    home.run(home.alex, 'addReceiptPhoto', { photoId, addedOn: '2026-12-12' })
    const seen = tries.map((text) => {
      home.run(home.alex, 'finishReading', { readingId: photoId, text })
      return receiptsOf(home).readings[0]!.status
    })
    expect(seen).toEqual(expected)
  })

  it('keeps the photo of an unreadable receipt that is typed in', () => {
    const home = testHousehold()
    const id = home.readPhoto('8%')
    home.run(home.alex, 'saveReceipt', { receiptId: id, version: 0, store: 'Corner Shop', boughtOn: '2026-12-11', totalCents: 400, lines: [{ name: 'Jam', cents: 400 }] })
    expect(receiptOf(home, id)).toMatchObject({ photoId: id, lines: [{ name: 'Jam' }] })
    expect(home.db.select().from(schema.receipt).get()!.isRead).toBe(false)
    expect(receiptsOf(home).readings).toEqual([])
  })

  it('stays away when it is removed while it is read, until that is undone', () => {
    const home = testHousehold()
    const photoId = home.addPhoto()
    home.run(home.alex, 'addReceiptPhoto', { photoId, addedOn: '2026-12-12' })
    const removed = home.run(home.alex, 'removeReading', { readingId: photoId })
    expect(nextReading(home.db)).toBeNull()
    home.run(home.alex, 'finishReading', { readingId: photoId, text: 'JAM 4.00\nTOTAL 4.00' })
    expect(receiptsOf(home)).toMatchObject({ readings: [], drafts: [] })
    home.run(home.alex, 'undo', { mutationId: removed.id })
    expect(receiptsOf(home).readings).toMatchObject([{ id: photoId, status: 'waiting' }])
  })

  it('is not brought back by a form that was still open when it was removed', () => {
    const home = testHousehold()
    const id = home.readPhoto('CORNER SHOP / JAM 4.00 / TOTAL 4.00 / 12/11/2026')
    home.run(home.sam, 'removeReading', { readingId: id })
    expect(home.tryRun(home.alex, 'saveReceipt', { receiptId: id, version: 0, store: 'Corner Shop', boughtOn: '2026-12-11', totalCents: 400, lines: [{ name: 'Jam', cents: 400 }] })).toMatchObject({ ok: false, code: 'not-found' })
    expect(receiptsOf(home)).toMatchObject({ readings: [], drafts: [] })
  })

  it('says so when a photo to remove is a receipt by now', () => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    const id = home.readPhoto(JAM)
    expect(home.tryRun(home.alex, 'removeReading', { readingId: id })).toMatchObject({ ok: false, code: 'changed-since' })
  })

  it('never takes a store the household removed', () => {
    const home = testHousehold()
    home.run(home.alex, 'removeStore', { storeId: addStore(home, 'Maple Foods') })
    expect(receiptsOf(home).drafts).toEqual([])
    home.readPhoto(JAM)
    expect(receiptsOf(home)).toMatchObject({ drafts: [], readings: [{ missing: ['store'] }] })
  })

  it('knows a removed store again once a person picks it, without preferring it', () => {
    const home = testHousehold()
    const storeId = addStore(home, 'Maple Foods')
    home.run(home.alex, 'removeStore', { storeId })
    const typed = { store: 'Maple Foods', boughtOn: '2026-12-11', totalCents: 400, lines: [{ rawText: 'JAM', name: 'Jam', cents: 400 }] }
    home.run(home.alex, 'saveReceipt', { receiptId: home.readPhoto(JAM), version: 0, ...typed })
    const next = home.readPhoto(JAM.replaceAll('4.00', '5.00'))
    expect(receiptsOf(home).drafts).toContainEqual(expect.objectContaining({ id: next, store: 'Maple Foods' }))
    expect(home.db.select().from(schema.store).all()).toMatchObject([{ id: storeId, isPreferred: false }])
  })

  it('reads the oldest photo first, also after the person who sent it left', () => {
    const home = testHousehold()
    const [first, second] = [home.addPhoto(), home.addPhoto()]
    home.run(home.sam, 'addReceiptPhoto', { photoId: first, addedOn: '2026-12-12' })
    home.setNow(home.now + MINUTE)
    home.run(home.alex, 'addReceiptPhoto', { photoId: second, addedOn: '2026-12-12' })
    expect(nextReading(home.db)).toMatchObject({ readingId: first, actor: { userId: home.sam.userId } })
    home.run(home.alex, 'removeMember', { memberId: home.sam.memberId })
    expect(nextReading(home.db)).toMatchObject({ readingId: first, actor: { userId: home.alex.userId } })
  })

  it('saves nothing from the rows about cards and points', () => {
    const home = testHousehold()
    home.readPhoto('CORNER SHOP / MEMBER 98761234 / JAM 4.00 / TOTAL 4.00 / VISA 4111222233334444 / POINTS BALANCE 98761234')
    const everything = JSON.stringify([schema.receiptReading, schema.receipt, schema.receiptLine, schema.changeLog, schema.mutationLog].map((t) => home.db.select().from(t).all()))
    expect(everything).toContain('CORNER SHOP')
    expect(everything).not.toMatch(/98761234|4111222233334444/)
  })
})

/** A receipt from Maple Foods with these rows as its items. */
const maple = (home: Home, items: string, total: number) => home.readPhoto(`MAPLE FOODS / ${items} / TOTAL ${(total / 100).toFixed(2)} / 12/11/2026`)
const addPets = (home: Home) => {
  const categoryId = randomUUID()
  home.run(home.alex, 'addBudget', { categoryId, name: 'Pets', cents: 5000, fromPeriod: '2026-12-1' })
  return categoryId
}
const lineId = (home: Home, receiptId: string, rawText: string) => receiptOf(home, receiptId).lines.find((l) => l.rawText === rawText)!.id
const namesOf = (home: Home, receiptId: string) => Object.fromEntries(receiptOf(home, receiptId).lines.map((l) => [l.rawText, l.name]))
/** What the edit form sends when nothing in it was touched. */
const unchanged = (home: Home, receiptId: string) => {
  const r = receiptOf(home, receiptId)
  return { receiptId, version: r.version, store: r.store, boughtOn: r.boughtOn, totalCents: r.totalCents, taxCents: r.taxCents, discountCents: r.discountCents, lines: r.lines.map(({ id, rawText, name, isNameUnsure, count, cents, isTaxed }) => ({ id, rawText, name, isNameUnsure, count, cents, isTaxed })) }
}

describe('where a name comes from', () => {
  it.each<[string, string, (home: Home, tripId: string) => void, { name: string; nameFrom: string; ask: string | null; isLinked: boolean }]>([
    ['a name fixed before', 'OYSTR MSHRM', (home, tripId) => {
      const id = maple(home, 'OYSTR MSHRM 3.00', 300)
      home.run(home.alex, 'nameLines', { receiptId: id, names: [{ lineId: lineId(home, id, 'OYSTR MSHRM'), name: 'King mushrooms' }] })
      home.addItem(tripId, 'Oyster mushrooms')
    }, { name: 'King mushrooms', nameFrom: 'fixed', ask: null, isLinked: false }],
    ['the list', 'OYSTR MSHRM', (home, tripId) => home.addItem(tripId, 'Oyster mushrooms'), { name: 'Oyster mushrooms', nameFrom: 'match', ask: null, isLinked: true }],
    ['the pantry', 'OYSTR MSHRM', (home) => home.run(home.alex, 'addPantryItem', { name: 'Oyster mushrooms' }), { name: 'Oyster mushrooms', nameFrom: 'match', ask: null, isLinked: false }],
    ['a guess that asks', 'TRKY SOUP', (home, tripId) => home.addItem(tripId, 'Turkey noodle soup'), { name: 'Turkey noodle soup', nameFrom: 'match', ask: 'check', isLinked: true }],
    ['nowhere', 'ZZ BLORP', (home, tripId) => home.addItem(tripId, 'Turkey noodle soup'), { name: 'ZZ BLORP', nameFrom: 'none', ask: 'name', isLinked: false }],
  ])('takes it from %s', (_, rawText, prepare, expected) => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    const tripId = home.addTrip()
    prepare(home, tripId)
    const id = maple(home, `${rawText} 3.00`, 300)
    const [line] = receiptOf(home, id).lines
    const { nameFrom } = home.db.select().from(schema.receiptLine).all().find((l) => l.id === line!.id)!
    expect({ name: line!.name, nameFrom, ask: line!.ask, isLinked: line!.item !== null }).toEqual(expected)
  })

  it.each<[string, (home: Home, id: string) => void]>([
    ['"Name these"', (home, id) => home.run(home.alex, 'nameLines', { receiptId: id, names: [{ lineId: lineId(home, id, 'ZZ BLORP'), name: 'Plum jam' }] })],
    ['the item’s sheet', (home, id) => home.run(home.alex, 'updateReceiptLine', { lineId: lineId(home, id, 'ZZ BLORP'), name: 'Plum jam' })],
    ['"Is this correct?"', (home, id) => home.run(home.alex, 'confirmName', { lineId: lineId(home, id, 'ZZ BLORP'), name: 'Plum jam' })],
    ['the edit form', (home, id) => { const form = unchanged(home, id); home.run(home.alex, 'saveReceipt', { ...form, lines: form.lines.map((l) => ({ ...l, name: 'Plum jam' })) }) }],
  ])('remembers a name given in %s', (_, rename) => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    rename(home, maple(home, 'ZZ BLORP 3.00', 300))
    expect(receiptOf(home, maple(home, 'ZZ BLORP 3.50', 350)).lines[0]).toMatchObject({ name: 'Plum jam', ask: null })
  })

  it('takes a food of exactly that name before one that only starts like it', () => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    home.addItem(home.addTrip(), 'Eggplant')
    home.run(home.alex, 'addPantryItem', { name: 'Eggs' })
    expect(receiptOf(home, maple(home, 'EGGS 4.99', 499)).lines[0]).toMatchObject({ name: 'Eggs', ask: null, item: null })
  })

  it('does not let one phone name over the other', () => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    const id = maple(home, 'ZZ BLORP 3.00 / QQ FNORD 2.00', 500)
    const { version } = receiptOf(home, id)
    const give = (actor: Home['alex'], rawText: string, to: string, seen: number) => home.tryRun(actor, 'nameLines', { receiptId: id, version: seen, names: [{ lineId: lineId(home, id, rawText), name: to }] })
    const first = give(home.alex, 'ZZ BLORP', 'Plum jam', version)
    expect(give(home.sam, 'ZZ BLORP', 'Plum tart', version)).toMatchObject({ ok: false, code: 'changed-since' })
    expect(namesOf(home, id)).toMatchObject({ 'ZZ BLORP': 'Plum jam' })
    expect(first).toMatchObject({ ok: true, value: { version: receiptOf(home, id).version } })
  })

  it('names every line with the same text at once', () => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    const id = maple(home, 'ZZ BLORP 3.00 / ZZ BLORP 3.00', 600)
    home.run(home.alex, 'nameLines', { receiptId: id, names: [{ lineId: receiptOf(home, id).lines[0]!.id, name: 'Plum jam' }] })
    expect(receiptOf(home, id).lines).toMatchObject([{ name: 'Plum jam', ask: null }, { name: 'Plum jam', ask: null }])
  })

  it('still asks a person about a name an agent gave', () => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    const id = maple(home, 'ZZ BLORP 3.00', 300)
    home.run({ ...home.alex, agentId: 'agent' }, 'updateReceiptLine', { lineId: lineId(home, id, 'ZZ BLORP'), name: 'Plum jam' })
    expect(receiptOf(home, id).lines[0]).toMatchObject({ name: 'Plum jam', ask: 'check' })
    expect(home.db.select().from(schema.productAlias).all()).toEqual([])
  })
})

describe('filling in and correcting a read receipt', () => {
  it('works out the names again for another store, and keeps what a person named', () => {
    const home = testHousehold()
    for (const name of ['Maple Foods', 'Corner Shop']) addStore(home, name)
    const atCorner = home.readPhoto('CORNER SHOP / ZZ BLORP 3.00 / TOTAL 3.00 / 12/11/2026')
    home.run(home.alex, 'nameLines', { receiptId: atCorner, names: [{ lineId: lineId(home, atCorner, 'ZZ BLORP'), name: 'Plum jam' }] })
    const id = maple(home, 'ZZ BLORP 3.00 / QQ FNORD 2.00', 500)
    home.run(home.alex, 'nameLines', { receiptId: id, names: [{ lineId: lineId(home, id, 'QQ FNORD'), name: 'Rye bread' }] })
    home.run(home.alex, 'saveReceipt', { ...unchanged(home, id), store: 'Corner Shop' })
    expect(namesOf(home, id)).toEqual({ 'ZZ BLORP': 'Plum jam', 'QQ FNORD': 'Rye bread' })
    const next = home.readPhoto('CORNER SHOP / QQ FNORD 2.00 / TOTAL 2.00 / 12/11/2026')
    expect(namesOf(home, next)).toEqual({ 'QQ FNORD': 'Rye bread' })
  })

  it('moves to the trip and the list of a corrected date', () => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    const [near, far] = [home.addTrip('2026-12-12'), home.addTrip('2026-12-20')]
    home.addItem(near, 'Oyster mushrooms')
    const later = home.addItem(far, 'Oyster crackers')
    const id = maple(home, 'OYSTR MSHRM 3.00 / OYSTR CRCKRS 2.00', 500)
    home.run(home.alex, 'saveReceipt', { ...unchanged(home, id), boughtOn: '2026-12-20' })
    expect(receiptOf(home, id)).toMatchObject({ tripId: far, period: { key: '2026-12-2' }, lines: [{ name: 'Oyster mushrooms', item: null }, { name: 'Oyster crackers', item: { id: later } }] })
  })

  it.each([
    ['the only one its last receipt used', ['Pets', 'Pets'], 'Pets'],
    ['groceries when its last receipt was mixed', ['Pets', 'Groceries'], 'Groceries'],
    ['groceries when there is no earlier one', null, 'Groceries'],
  ])('starts in the budget of its store: %s', (_, before, expected) => {
    const home = testHousehold()
    const budgets = { Pets: addPets(home), Groceries: home.groceries } as Record<string, string>
    addStore(home, 'Maple Foods')
    if (before) home.confirm(home.addReceipt({ store: 'Maple Foods', boughtOn: '2026-12-02', lines: before.map((b) => ({ name: 'Thing', cents: 100, categoryId: budgets[b] })) }))
    expect(receiptOf(home, maple(home, 'JAM 4.00', 400)).categoryId).toBe(budgets[expected])
  })

  it.each([
    ['follows the corrected store', false, 'Pets'],
    ['stays when a person chose it', true, 'Groceries'],
  ])('has a budget that %s', (_, isChosen, expected) => {
    const home = testHousehold()
    const budgets = { Pets: addPets(home), Groceries: home.groceries } as Record<string, string>
    for (const name of ['Maple Foods', 'Pet Barn']) addStore(home, name)
    home.confirm(home.addReceipt({ store: 'Pet Barn', boughtOn: '2026-12-02', categoryId: budgets.Pets, lines: [{ name: 'Litter', cents: 100 }] }))
    const id = maple(home, 'JAM 4.00', 400)
    if (isChosen) home.run(home.alex, 'setReceiptCategory', { receiptId: id, categoryId: home.groceries })
    home.run(home.alex, 'saveReceipt', { ...unchanged(home, id), store: 'Pet Barn' })
    expect(receiptOf(home, id).categoryId).toBe(budgets[expected])
  })

  it('only asks for names of groceries', () => {
    const home = testHousehold()
    const pets = addPets(home)
    addStore(home, 'Maple Foods')
    home.addItem(home.addTrip(), 'Oyster mushrooms')
    const id = maple(home, 'ZZ BLORP 3.00 / OYSTR MSHRM 1.00', 400)
    home.run(home.alex, 'setReceiptCategory', { receiptId: id, categoryId: pets })
    expect(receiptOf(home, id).lines).toMatchObject([{ ask: null }, { ask: null, name: 'OYSTR MSHRM' }])
    home.run(home.alex, 'updateReceipt', { receiptId: id, categoryId: home.groceries })
    expect(receiptOf(home, id).lines).toMatchObject([{ ask: 'name' }, { ask: null, name: 'Oyster mushrooms' }])
  })

  it('tells the second of two people filling in the same receipt that it changed', () => {
    const home = testHousehold()
    const id = home.readPhoto('CORNER SHOP / JAM 4.00 / TOTAL 4.00 / 12/11/2026')
    const form = { receiptId: id, version: 0, store: 'Corner Shop', boughtOn: '2026-12-11', totalCents: 400, lines: [{ name: 'Jam', cents: 400 }] }
    home.run(home.alex, 'saveReceipt', form)
    expect(home.tryRun(home.sam, 'saveReceipt', { ...form, store: 'Corner Store' })).toMatchObject({ ok: false, code: 'changed-since' })
  })

  it('leaves typed receipts as they were', () => {
    const home = testHousehold()
    const pets = addPets(home)
    home.confirm(home.addReceipt({ categoryId: pets, boughtOn: '2026-12-02', lines: [{ name: 'Litter', cents: 100 }] }))
    const id = home.addReceipt({ lines: [{ rawText: 'ZZ BLORP', name: 'Plum', cents: 100, isNameUnsure: true }, { rawText: 'QQ', name: 'QQ', cents: 100 }] })
    expect(receiptOf(home, id)).toMatchObject({ categoryId: home.groceries, lines: [{ ask: 'check' }, { ask: null }] })
    home.run(home.alex, 'updateReceiptLine', { lineId: lineId(home, id, 'QQ'), name: 'Rye bread' })
    expect(home.db.select().from(schema.productAlias).all()).toEqual([])
  })
})

describe('items that do not fit the printed subtotal', () => {
  // The tax row was taken for an item: the total is right, and the tax is missing.
  const TAX_AS_ITEM = 'MAPLE FOODS / LAMP 10.00 / TX H 1.30 / SUBTOTAL 10.00 / TOTAL 11.30 / 12/11/2026'
  const withBadTax = () => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    return { home, id: home.readPhoto(TAX_AS_ITEM) }
  }
  const change = (home: Home, id: string, cents: number[]) => {
    const form = unchanged(home, id)
    home.run(home.alex, 'saveReceipt', { ...form, lines: form.lines.map((l, i) => ({ ...l, cents: cents[i]! })) })
  }

  it('have to be looked at before the receipt is confirmed', () => {
    const { home, id } = withBadTax()
    expect(receiptOf(home, id)).toMatchObject({ differenceCents: 0, isTaxToCheck: true })
    expect(home.tryRun(home.alex, 'confirmReceipt', { receiptId: id, version: receiptOf(home, id).version })).toMatchObject({ ok: false, code: 'check-tax' })
    home.run(home.alex, 'acceptTax', { receiptId: id })
    home.confirm(id)
    expect(receiptOf(home, id).status).toBe('confirmed')
  })

  it('are asked about again after a price changes', () => {
    const { home, id } = withBadTax()
    home.run(home.alex, 'acceptTax', { receiptId: id })
    home.run(home.alex, 'saveReceipt', unchanged(home, id))
    expect(receiptOf(home, id).isTaxToCheck).toBe(false)
    change(home, id, [900, 230])
    expect(receiptOf(home, id).isTaxToCheck).toBe(true)
  })

  it('do not stop a later correction of a confirmed receipt', () => {
    const { home, id } = withBadTax()
    home.run(home.alex, 'acceptTax', { receiptId: id })
    home.confirm(id)
    change(home, id, [900, 230])
    expect(receiptOf(home, id)).toMatchObject({ status: 'confirmed', isTaxToCheck: false, lines: [{ cents: 900 }, { cents: 230 }] })
  })
})

describe('what a read receipt adds to the pantry', () => {
  const name = (home: Home, receiptId: string, rawText: string, to: string) => home.run(home.alex, 'nameLines', { receiptId, names: [{ lineId: lineId(home, receiptId, rawText), name: to }] })
  const tick = (home: Home, itemId: string) => home.run(home.alex, 'tickItem', { itemId, seen: [] })
  const checksOf = (home: Home, tripId: string) => home.shopping(tripId).checks.filter((c) => c.kind === 'not-on-receipt')
  const atMaple = () => {
    const home = testHousehold()
    const storeId = addStore(home, 'Maple Foods')
    home.setNow(Date.parse('2026-12-11T17:00:00Z'))
    return { home, storeId, tripId: home.addTrip('2026-12-11') }
  }

  it('never offers printed text as a food the app knows', () => {
    const home = testHousehold()
    addStore(home, 'Maple Foods')
    home.confirm(maple(home, 'ZZ BLORP 3.00', 300))
    expect(receiptOf(home, maple(home, 'ZZ BLORP 3.50', 350)).lines[0]).toMatchObject({ ask: 'name' })
  })

  it('counts an unnamed line in the budget at once, and in the pantry from its own day once it is named', () => {
    const { home } = atMaple()
    const id = maple(home, 'ZZ BLORP 3.00', 300)
    home.confirm(id)
    const spent = () => read(home.db, home.alex, 'budget', { period: '2026-12-1' }, home.now).categories.find((c) => c.id === home.groceries)!.spentCents
    expect([spent(), home.pantry()]).toEqual([300, {}])
    home.setNow(home.now + 2 * DAY)
    name(home, id, 'ZZ BLORP', 'Lentil curry')
    expect([spent(), home.pantry()]).toEqual([300, { 'Lentil curry': 1 }])
    const [movement] = home.db.select().from(schema.pantryMovement).all()
    expect(new Date(movement!.at).toISOString().slice(0, 10)).toBe('2026-12-11')
  })

  it('counts a guess, and the list item it points to, only after a yes', () => {
    const { home, tripId } = atMaple()
    const itemId = home.addItem(tripId, 'Turkey noodle soup')
    const id = maple(home, 'TRKY SOUP 3.00', 300)
    home.confirm(id)
    expect(home.pantry()).toEqual({})
    home.run(home.alex, 'confirmName', { lineId: lineId(home, id, 'TRKY SOUP'), name: 'Turkey noodle soup' })
    expect(home.pantry()).toEqual({ 'Turkey noodle soup': 1 })
    expect(receiptOf(home, id).lines[0]!.item!.id).toBe(itemId)
  })

  it('keeps counting a ticked item while a line from its store still asks', () => {
    const { home, storeId, tripId } = atMaple()
    tick(home, home.addItem(tripId, 'Beef', { storeId }))
    const id = maple(home, 'ZZ BLORP 3.00', 300)
    home.confirm(id)
    expect([home.pantry(), checksOf(home, tripId)]).toEqual([{ Beef: 1 }, []])
    name(home, id, 'ZZ BLORP', 'Lentil curry')
    expect(home.pantry()).toEqual({ 'Lentil curry': 1 })
    expect(checksOf(home, tripId)).toHaveLength(1)
  })

  it('counts a ticked item again when the receipt turns out to be from another store', () => {
    const { home, storeId, tripId } = atMaple()
    addStore(home, 'Corner Shop')
    tick(home, home.addItem(tripId, 'Beef', { storeId }))
    const id = maple(home, 'ZZ BLORP 3.00', 300)
    home.confirm(id)
    name(home, id, 'ZZ BLORP', 'Lentil curry')
    expect(home.pantry()).toEqual({ 'Lentil curry': 1 })
    home.run(home.alex, 'saveReceipt', { ...unchanged(home, id), store: 'Corner Shop' })
    expect([home.pantry(), checksOf(home, tripId)]).toEqual([{ Beef: 1, 'Lentil curry': 1 }, []])
  })

  it('shows a guess in the trip summary as bought only after a yes', () => {
    const { home, tripId } = atMaple()
    home.addItem(tripId, 'Turkey noodle soup', { quotedCents: 300 })
    const id = maple(home, 'TRKY SOUP 3.00', 300)
    home.confirm(id)
    const kinds = () => read(home.db, home.alex, 'tripSummary', { tripId }, home.now).groups.map((g) => g.kind)
    expect(kinds()).toEqual(['unplanned', 'not-bought'])
    home.run(home.alex, 'confirmName', { lineId: lineId(home, id, 'TRKY SOUP'), name: 'Turkey noodle soup' })
    expect(kinds()).toEqual([])
  })

  it('counts a ticked item once when its line is named', () => {
    const { home, storeId, tripId } = atMaple()
    tick(home, home.addItem(tripId, 'Beef', { storeId }))
    const id = maple(home, 'ZZ BLORP 3.00', 300)
    home.confirm(id)
    name(home, id, 'ZZ BLORP', 'Beef')
    expect([home.pantry(), checksOf(home, tripId)]).toEqual([{ Beef: 1 }, []])
  })

  it('takes off a dinner that was cooked before the line was named', () => {
    const { home } = atMaple()
    const dinnerId = home.addDinner('Curry', [{ food: 'Lentil curry' }])
    const id = maple(home, 'ZZ BLORP 3.00', 300)
    home.confirm(id)
    home.setNow(home.now + DAY)
    const { plannedId } = home.run(home.alex, 'planDinner', { dinnerId, day: '2026-12-12' }).value
    home.run(home.alex, 'markCooked', { plannedId })
    name(home, id, 'ZZ BLORP', 'Lentil curry')
    expect(home.pantry()).toEqual({})
  })

  it('does not show what a guess cost as a past price', () => {
    const { home, tripId } = atMaple()
    home.addItem(tripId, 'Turkey noodle soup')
    const id = maple(home, 'TRKY SOUP 3.00', 300)
    home.confirm(id)
    const prices = () => pricesFor(home.db as never, home.householdId, foodKey('Turkey noodle soup'))
    expect(prices()).toEqual([])
    home.run(home.alex, 'confirmName', { lineId: lineId(home, id, 'TRKY SOUP'), name: 'Turkey noodle soup' })
    expect(prices()).toMatchObject([{ cents: 300 }])
  })
})
