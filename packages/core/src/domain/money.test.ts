import { describe, expect, it, test } from 'vitest'
import { allocate, formatMoney, formatSigned, parseMoney, splitEqually } from './money'

describe('splitting money', () => {
  test.each([
    [1000, 3, [334, 333, 333]],
    [1001, 3, [334, 334, 333]],
    [3600, 4, [900, 900, 900, 900]],
    [-1000, 3, [-334, -333, -333]],
    [2, 4, [1, 1, 0, 0]],
  ])('%i cents over %i shares', (total, shares, expected) => {
    expect(splitEqually(total, shares)).toEqual(expected)
  })

  it('gives leftover cents to the largest remainders and keeps the total', () => {
    const parts = allocate(100, [1, 1, 4])
    expect(parts).toEqual([17, 16, 67])
    expect(parts.reduce((a, b) => a + b)).toBe(100)
  })
})

test.each([
  ['$1,234.50', 123450],
  ['12.5', 1250],
  ['.99', 99],
  ['-3', -300],
  ['', null],
  ['12.345', null],
  ['about 5', null],
  ['1,23', null],
])('reads %j as %j', (text, cents) => {
  expect(parseMoney(text)).toBe(cents)
})

test('formats', () => {
  expect(formatMoney(123456)).toBe('$1,234.56')
  expect(formatMoney(-5)).toBe('-$0.05')
  expect([formatSigned(550), formatSigned(-100)]).toEqual(['+$5.50', '−$1.00'])
})
