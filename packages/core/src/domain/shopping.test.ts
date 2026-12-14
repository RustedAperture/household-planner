import { describe, expect, it, test } from 'vitest'
import { planList, type DinnerToCook, type PantryStock } from './list'
import { replayStock, type Movement } from './pantry'
import { applyChanges, byDepartment, byStore, checksFor, statusOf, type ListItem, type ShoppingChange, type ShoppingSnapshot } from './shopping'

const listItem = (id: string, name: string, more: Partial<ListItem> = {}): ListItem => ({
  id, name, foodKey: name.toLowerCase(), amount: 1, unit: '', storeId: 's', department: 'Produce', quotedCents: 100, priceSource: '', isOptional: false,
  covers: 1, swappedFrom: null, cheaper: null, position: 1, addedBy: 'me', dinners: [], marks: [], ...more,
})
const snapshot = (items: ListItem[]): ShoppingSnapshot => ({
  databaseId: 'd', rev: 1, serverTime: 0, me: { userId: 'me', name: 'Me', position: 0, memberId: 'm' }, people: [], stores: [],
  trip: { id: 't', shopOn: '2026-12-12', firstDinner: '2026-12-13', lastDinner: '2026-12-25', doneAt: null, budgetCents: 30000 },
  items, checks: [], answered: [],
})
const act = (id: string, name: 'tickItem' | 'clearItem' | 'skipItem', seen: string[] = []): ShoppingChange => ({ id, at: 5, name, input: { itemId: 'a', seen } })
const undo = (id: string, mutationId: string): ShoppingChange => ({ id, at: 6, name: 'undo', input: { mutationId } })
const theirs = { id: 'p', kind: 'purchased', userId: 'them', at: 1 } as const

describe('waiting changes on the phone', () => {
  const status = (marks: ListItem['marks'], ...waiting: ShoppingChange[]) => statusOf(applyChanges(snapshot([listItem('a', 'Eggs', { marks })]), waiting).items[0]!.marks)

  it('keeps a purchase that a skip did not see', () => {
    expect(status([theirs], act('1', 'skipItem'))).toBe('purchased')
    expect(status([theirs], act('1', 'skipItem', ['p']))).toBe('skipped')
  })

  it('cancels a change that was undone before it was sent', () => {
    expect(status([], act('1', 'tickItem'), undo('2', '1'))).toBe('todo')
    expect(status([theirs], act('1', 'clearItem', ['p']), undo('2', '1'))).toBe('purchased')
  })

  it('does not show an item twice when the server already has it', () => {
    const add: ShoppingChange = { id: '9', at: 1, name: 'addItem', input: { tripId: 't', itemId: 'a', name: 'Eggs' } }
    expect(applyChanges(snapshot([listItem('a', 'Eggs')]), [add]).items).toHaveLength(1)
  })
})

test('flags the same food added twice until it is answered', () => {
  const list = snapshot([listItem('a', 'Eggs'), listItem('b', 'Eggs')])
  expect(checksFor(list)).toEqual([expect.objectContaining({ kind: 'duplicate', title: 'Eggs added twice', itemId: 'a', otherId: 'b' })])
  expect(checksFor({ ...list, answered: ['duplicate:a:b'] })).toEqual([])
})

describe('pantry replay', () => {
  const move = (kind: Movement['kind'], amount: number, at: number, level: Movement['level'] = null): Movement => ({ kind, amount, at, level })

  test.each<[string, Movement[], number]>([
    ['a count made after a late tick wins', [move('counted', 2, 18), move('bought', 2, 10)], 2],
    ['cooking after a late tick still takes one', [move('cooked', 1, 18), move('bought', 2, 10)], 1],
    ['stock never goes below zero', [move('bought', 1, 1), move('cooked', 1, 2), move('cooked', 1, 3), move('bought', 2, 4)], 2],
  ])('%s', (_, movements, left) => {
    expect(replayStock(movements).dinnersLeft).toBe(left)
  })

  it('keeps a newer "low" when an older purchase syncs late', () => {
    expect(replayStock([move('level', 0, 18, 'low'), move('bought', 1, 10)]).level).toBe('low')
  })
})

describe('making the list', () => {
  const dinner = (plannedId: string, day: string, ...foods: [string, number | null, string][]): DinnerToCook => ({
    plannedId, day, name: plannedId, ingredients: foods.map(([food, amount, unit], i) => ({ id: `${plannedId}${i}`, food, amount, unit })),
  })
  const stock = (food: string, more: Partial<PantryStock>): PantryStock => ({ foodKeys: [food], trackBy: 'dinners', dinnersLeft: null, level: null, checkedOn: '2026-12-01', ...more })
  const today = '2026-12-12'

  it('counts a food that one dinner names twice as one dinner', () => {
    const twice = dinner('a', '2026-12-13', ['Chicken', 300, 'g'], ['Chicken', 200, 'g'])
    expect(planList([twice], [], today).buy).toMatchObject([{ amount: 500, covers: 1, needs: [{ plannedId: 'a', amount: 500 }] }])
    expect(planList([twice], [stock('chicken', { dinnersLeft: 1 })], today).buy).toEqual([])
  })

  it('adds up one food across dinners and remembers which dinners need it', () => {
    const { buy } = planList([dinner('a', '2026-12-13', ['Green onions', 1, 'bunch']), dinner('b', '2026-12-15', ['Green onion', 2, 'bunch'])], [], today)
    expect(buy).toEqual([expect.objectContaining({ amount: 3, unit: 'bunch', covers: 2, needs: [expect.objectContaining({ plannedId: 'a' }), expect.objectContaining({ plannedId: 'b' })] })])
  })

  it('uses what is at home for the earliest dinners first', () => {
    const plan = planList([dinner('b', '2026-12-15', ['Tofu', 1, 'pack']), dinner('a', '2026-12-13', ['Tofu', 1, 'pack'])], [stock('tofu', { dinnersLeft: 1 })], today)
    expect(plan.atHome).toEqual([{ plannedId: 'a', foodKey: 'tofu' }])
    expect(plan.buy[0]!.needs.map((n) => n.plannedId)).toEqual(['b'])
  })

  test.each<[string, Partial<PantryStock>, 'home' | 'ask' | 'buy']>([
    ['in stock and checked lately', { level: 'in' }, 'home'],
    ['in stock but checked long ago', { level: 'in', checkedOn: '2026-08-01' }, 'ask'],
    ['low', { level: 'low' }, 'ask'],
    ['out', { level: 'out' }, 'buy'],
  ])('a staple that is %s', (_, more, expected) => {
    const plan = planList([dinner('a', '2026-12-13', ['Panko', 1, 'cup'])], [stock('panko', { trackBy: 'level', ...more })], today)
    expect([plan.atHome.length > 0 && 'home', plan.ask.length > 0 && 'ask', plan.buy.length > 0 && 'buy'].filter(Boolean)).toEqual([expected])
  })

  it('leaves the amount blank when amounts cannot be added', () => {
    const { buy } = planList([dinner('a', '2026-12-13', ['Ginger', 20, 'g']), dinner('b', '2026-12-14', ['Ginger', 1, 'piece'])], [], today)
    expect(buy[0]).toMatchObject({ amount: null, covers: 2 })
  })
})

test('items of a department that was taken out join the ones under Other', () => {
  const items = [listItem('a', 'Milk'), listItem('b', 'Soap', { department: 'Household' }), listItem('c', 'Gift', { department: 'Other' })]
  expect(byDepartment(items, ['Other', 'Produce']).map((d) => [d.department, d.items.map((i) => i.id)])).toEqual([['Other', ['b', 'c']], ['Produce', ['a']]])
})

test('puts a department’s items under their stores, with "any store" last', () => {
  const stores = [{ id: 'green', name: 'Green Grocer' }, { id: 'corner', name: 'Corner Market' }, { id: 'empty', name: 'Value Foods' }]
  const items = [listItem('a', 'Basil', { storeId: null }), listItem('b', 'Lemons', { storeId: 'corner' }), listItem('c', 'Limes', { storeId: 'green' }), listItem('d', 'Kale', { storeId: 'closed' })]
  expect(byStore(items, stores).map((s) => [s.name, s.items.map((i) => i.name)])).toEqual([['Green Grocer', ['Limes']], ['Corner Market', ['Lemons']], ['Any store', ['Basil', 'Kale']]])
})
