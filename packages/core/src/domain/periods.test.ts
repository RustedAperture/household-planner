import { describe, expect, it, test } from 'vitest'
import { Periods, shiftPeriod } from './periods'

const usual = { firstDay: 1, secondDay: 15 }
const december = new Periods(usual, [
  { key: '2026-12-1', startsOn: '2026-11-28' },
  { key: '2026-12-2', startsOn: '2026-12-12' },
])

test.each([
  ['2026-12-2', 1, '2027-01-1'],
  ['2027-01-1', -1, '2026-12-2'],
  ['2026-03-1', -5, '2025-12-2'],
])('%s moved by %i is %s', (key, count, expected) => {
  expect(shiftPeriod(key, count)).toBe(expected)
})

describe('pay periods', () => {
  it('ends each period the day before the next one starts', () => {
    expect(december.get('2026-11-2')).toMatchObject({ startsOn: '2026-11-15', endsOn: '2026-11-27' })
    expect(december.get('2026-12-1')).toMatchObject({ startsOn: '2026-11-28', endsOn: '2026-12-11', label: 'December, first half' })
    expect(december.get('2026-12-2')).toMatchObject({ endsOn: '2026-12-31', range: 'December 12 to 31' })
  })

  test.each([
    ['2026-11-27', '2026-11-2'],
    ['2026-11-28', '2026-12-1'],
    ['2026-12-11', '2026-12-1'],
    ['2026-12-12', '2026-12-2'],
    ['2027-01-01', '2027-01-1'],
  ])('%s is in %s', (day, key) => {
    expect(december.containing(day)).toBe(key)
  })

  test.each([
    ['2026-11-26', '2026-11-2'],
    ['2026-11-27', '2026-12-1'],
    ['2026-12-03', '2026-12-1'],
    ['2026-12-10', '2026-12-1'],
    ['2026-12-11', '2026-12-2'],
    ['2026-12-28', '2027-01-1'],
  ])('a trip on %s is for %s', (day, key) => {
    expect(new Periods(usual, []).ofTrip(day)).toBe(key)
  })

  it('refuses a start outside its neighbours', () => {
    expect(december.canStartOn('2026-12-2', '2026-11-28')).toBe(false)
    expect(december.canStartOn('2026-12-2', '2026-12-31')).toBe(true)
    expect(december.canStartOn('2026-12-2', '2027-01-01')).toBe(false)
  })
})
