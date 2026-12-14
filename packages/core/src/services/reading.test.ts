import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { describe, expect, it } from 'vitest'
import { nextReading, read } from '../index'
import { MINUTE, testHousehold } from './household.testing'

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
    expect(read(home.db, home.alex, 'reading', { readingId: id }, home.now).printed!.lines).toMatchObject([{ rawText: 'JAM', cents: 400 }])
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
