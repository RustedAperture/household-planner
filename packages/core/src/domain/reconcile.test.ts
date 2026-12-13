import { describe, expect, it, test } from 'vitest'
import { lineCosts, receiptDifference, suggestKind, suggestMatch, budgetShares } from './receipts'
import { summarizeTrip, type GroupKind, type SummaryItem, type SummaryLine, type TripSummary } from './reconcile'

const item = (id: string, name: string, amount: number | null, unit: string, quotedCents: number | null): SummaryItem => ({ id, name, amount, unit, quotedCents, storeId: 's' })
const line = (id: string, name: string, cents: number, itemId: string | null, more: Partial<SummaryLine> = {}): SummaryLine => ({
  id, name, cents, itemId, store: 'Safeway', taxCents: 0, count: 1, kind: itemId ? 'planned' : 'unplanned', extraCount: null, ...more,
})
const cents = (s: TripSummary, kind: GroupKind) => s.groups.find((g) => g.kind === kind)?.cents ?? 0

const plan = [
  item('chips', 'Potato chips', 2, 'bag', 598),
  item('fries', 'Frozen fries', 2, 'bag', 1000),
  item('bread', 'Bread', 1, 'loaf', 400),
  item('oil', 'Olive oil', 500, 'mL', 799),
  item('cream', 'Cooking cream', 500, 'mL', 488),
]
const bought = [
  line('c1', 'Lay’s', 299, 'chips'),
  line('c2', 'Irrésistible', 199, 'chips'),
  line('c3', 'Cheese & onion', 275, 'chips', { taxCents: 36 }),
  line('c4', 'Smokey bacon', 275, 'chips', { taxCents: 36 }),
  line('f', 'Frozen fries', 899, 'fries', { count: 2 }),
  line('b', 'Everything bagels', 300, 'bread', { kind: 'substitution' }),
  line('o', 'Olive oil', 3600, 'oil', { kind: 'stock-up' }),
  line('w', '35% whipping cream', 350, 'cream', { kind: 'substitution' }),
  line('n', 'Navel oranges', 359, null),
]

describe('the December 12 trip', () => {
  const summary = summarizeTrip(plan, bought)

  it('counts two chip bags as planned and two as extra', () => {
    expect(summary.choices).toEqual([expect.objectContaining({ name: 'Potato chips', extra: 2 })])
    expect(cents(summary, 'extra')).toBe(550)
  })

  it('uses the bags the person picked', () => {
    const picked = bought.map((l) => ({ ...l, extraCount: l.itemId === 'chips' ? (l.id === 'c1' || l.id === 'c2' ? 1 : 0) : null }))
    expect(cents(summarizeTrip(plan, picked), 'extra')).toBe(498)
  })

  it('treats fries as fully planned, with only a price difference', () => {
    expect(summary.groups.find((g) => g.kind === 'price')!.entries).toContainEqual(expect.objectContaining({ lineId: 'f', cents: -101 }))
    expect(summary.groups.filter((g) => g.entries.some((e) => e.lineId === 'f')).map((g) => g.kind)).toEqual(['price'])
  })

  it('shows bagels and whipping cream as planned substitutions', () => {
    expect(summary.groups.find((g) => g.kind === 'substitution')).toMatchObject({
      cents: 300 - 400 + (350 - 488),
      entries: [{ name: 'Everything bagels', insteadOf: 'Bread' }, { name: '35% whipping cream', insteadOf: 'Cooking cream' }],
    })
  })

  it('shows olive oil as a stock-up, never as unplanned or extra', () => {
    expect(cents(summary, 'stock-up')).toBe(3600 - 799)
    expect(cents(summary, 'unplanned')).toBe(359)
  })

  it('explains every cent between planned and spent', () => {
    expect(summary.plannedCents + summary.groups.reduce((sum, g) => sum + g.cents, 0)).toBe(summary.spentCents)
  })
})

test('part of an item bought leaves the rest as not bought', () => {
  const summary = summarizeTrip([plan[1]!], [line('f', 'Frozen fries', 450, 'fries')])
  expect([cents(summary, 'price'), cents(summary, 'not-bought')]).toEqual([-50, -500])
})

test('one pack of six tortillas is the whole item, not a sixth of it', () => {
  const summary = summarizeTrip([item('t', 'Corn tortillas', 6, '', 350)], [line('x', 'Corn tortillas', 375, 't')])
  expect([cents(summary, 'price'), cents(summary, 'not-bought')]).toEqual([25, 0])
})

test('one receipt line of four splits its own price between planned and extra', () => {
  const summary = summarizeTrip([plan[0]!], [line('c', 'Chips', 1001, 'chips', { count: 4 })])
  expect([cents(summary, 'extra'), cents(summary, 'price')]).toEqual([500, 501 - 598])
})

test('an item with no quote is not called a price difference', () => {
  const summary = summarizeTrip([item('b', 'Bread', 1, 'loaf', null)], [line('x', 'Bread', 300, 'b')])
  expect(summary.groups.map((g) => g.kind)).toEqual(['no-quote'])
})

describe('receipt sums', () => {
  const lines = [
    { cents: 399, isTaxed: false },
    { cents: 252, isTaxed: true },
    { cents: 333, isTaxed: true },
  ]

  it('shares tax over taxed lines and discount over all, to the cent', () => {
    const receipt = { taxCents: 73, discountCents: 100, totalCents: 957 }
    const costs = lineCosts(lines, receipt)
    expect(costs[0]!.taxCents).toBe(0)
    expect(costs.reduce((sum, c) => sum + c.totalCents, 0)).toBe(957)
    expect(receiptDifference(lines, receipt)).toBe(0)
  })

  it('says how far off a receipt is instead of adjusting it', () => {
    expect(receiptDifference(lines, { totalCents: 1000, taxCents: 0, discountCents: 0 })).toBe(16)
  })

  it('splits a bulk cost over pay periods without losing a cent', () => {
    expect(budgetShares(1000, '2026-12-2', 3).map((s) => [s.period, s.cents])).toEqual([['2026-12-2', 334], ['2027-01-1', 333], ['2027-01-2', 333]])
  })
})

describe('matching lines to the list', () => {
  const items = [
    { id: 'cream', name: 'Cooking cream', amount: 500, unit: 'mL', storeId: 'a' },
    { id: 'sour', name: 'Sour cream', amount: 1, unit: '', storeId: 'a' },
    { id: 'legs', name: 'Chicken legs', amount: 1, unit: 'pack', storeId: 'b' },
    { id: 'oil', name: 'Olive oil', amount: 500, unit: 'mL', storeId: 'a' },
    { id: 'turkey', name: 'Turkey', amount: 1, unit: '', storeId: 'b' },
    { id: 'peas', name: 'Peas', amount: 1, unit: '', storeId: 'b' },
    { id: 'tomatoes', name: 'Tomatoes', amount: 1, unit: '', storeId: 'b' },
  ]
  const bought = (name: string, amount: number | null = null, unit = '') => ({ name, count: 1, amount, unit })

  test.each([
    ['Chicken leg', 'legs'],
    ['Organic chicken legs', 'legs'],
    ['Cream', null],
    ['35% whipping cream', null],
    ['Navel oranges', null],
    ['Ground turkey', 'turkey'],
    ['Turkey breast with broth', 'turkey'],
    ['Tomatoes on the vine', 'tomatoes'],
    ['Whole peeled tomatoes in tomato juice', null],
    ['Turkey gravy sauce', null],
    ['Frozen peas', 'peas'],
  ])('%s', (name, id) => {
    expect(suggestMatch(bought(name), 'b', items)?.id ?? null).toBe(id)
  })

  test.each([
    [3, 'L', 'stock-up'],
    [500, 'mL', 'planned'],
    [750, 'mL', 'planned'],
  ])('%d %s of olive oil is %s', (amount, unit, kind) => {
    expect(suggestKind(bought('Olive oil', amount, unit), items[3]!)).toBe(kind)
  })
})
