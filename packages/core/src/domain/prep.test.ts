import { describe, expect, it } from 'vitest'
import { instantAt } from './dates'
import { clockText, prepFromSteps, prepLabel, prepSendAt, type PrepAhead } from './prep'

const ZONE = 'America/Toronto'
const OVERNIGHT: PrepAhead = { kind: 'overnight' }
const hours = (count: number): PrepAhead => ({ kind: 'hours', hours: count })

it.each([
  ['2026-12-10', 720, Date.parse('2026-12-10T17:00:00Z')],
  ['2027-03-14', 420, Date.parse('2027-03-14T11:00:00Z')],
])('instantAt Toronto %s at %i minutes', (day, minutes, expected) => {
  expect(instantAt(ZONE, day, minutes)).toBe(expected)
})

describe('prepFromSteps', () => {
  it.each<[string, (string | { text: string; minutes: number })[], PrepAhead | null]>([
    ['overnight', ['Marinate the chicken overnight.'], OVERNIGHT],
    ['night before', ['Make the dough the night before.'], OVERNIGHT],
    ['hours', ['Chill at least 4 hours.'], hours(4)],
    ['range takes the lower number', ['Marinate 4 to 6 hours.'], hours(4)],
    ['number word', ['Chill for four hours.'], hours(4)],
    ['hyphenated unit', ['Start a 4-hour marinade.'], hours(4)],
    ['minutes over an hour', ['Rest 90 minutes.'], hours(1.5)],
    ['days', ['Brine for 2 days.'], hours(48)],
    ['exactly one hour', ['Bake for 1 hour.'], null],
    ['short minutes', ['Simmer 30 minutes.'], null],
    ['step timer', [{ text: 'Braise.', minutes: 180 }], hours(3)],
    ['a day or more beats overnight', ['Marinate overnight.', 'Brine 24 hours.'], hours(24)],
    ['shorter hours lose to overnight', ['Marinate overnight.', 'Chill 4 hours.'], OVERNIGHT],
    ['ingredient tokens are ignored', ['Brown {i:3e5c} onions for 2 minutes.'], null],
    ['capped', ['Rest 100 hours.'], hours(72)],
  ])('%s', (_name, steps, expected) => {
    expect(prepFromSteps(steps.map((step) => (typeof step === 'string' ? { text: step } : step)))).toEqual(expected)
  })
})

describe('prepSendAt', () => {
  it.each<[string, PrepAhead, string, number, number]>([
    ['overnight is 8 pm the day before', OVERNIGHT, '2026-12-10', 1080, instantAt(ZONE, '2026-12-09', 1200)],
    ['hours before dinner', hours(4), '2026-12-10', 1080, instantAt(ZONE, '2026-12-10', 840)],
    ['small hours move to 8 pm the day before', hours(16), '2026-12-10', 1080, instantAt(ZONE, '2026-12-09', 1200)],
    ['late evening moves to 8 pm the same day', hours(1.5), '2026-12-10', 1430, instantAt(ZONE, '2026-12-10', 1200)],
    ['crossing a clock change', hours(4), '2027-03-14', 660, Date.parse('2027-03-14T11:00:00Z')],
    ['more than a day ahead', hours(30), '2026-12-10', 1080, instantAt(ZONE, '2026-12-09', 720)],
  ])('%s', (_name, prep, day, dinner, expected) => {
    expect(prepSendAt(prep, day, dinner, ZONE)).toBe(expected)
  })

  it('keeps 8 pm local across a clock change', () => {
    const local = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' }).format(
      prepSendAt(OVERNIGHT, '2027-03-14', 1080, ZONE),
    )
    expect(local).toBe('2027-03-13, 20:00')
  })
})

it.each<[PrepAhead, string]>([
  [OVERNIGHT, 'Overnight'],
  [hours(4), '4 h ahead'],
  [hours(1.5), '1.5 h ahead'],
])('prepLabel %j is %s', (prep, label) => {
  expect(prepLabel(prep)).toBe(label)
})

it.each([
  [1080, '6:00 pm'],
  [750, '12:30 pm'],
  [0, '12:00 am'],
])('clockText %i is %s', (minutes, text) => {
  expect(clockText(minutes)).toBe(text)
})
