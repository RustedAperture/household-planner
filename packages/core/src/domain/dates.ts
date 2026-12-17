/** A calendar day, YYYY-MM-DD. It has no time or time zone. */
export type Day = string

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
export type Weekday = (typeof WEEKDAYS)[number]
export const WEEK: readonly Weekday[] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

const DAY_MS = 86_400_000

export function isDay(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && toDay(Date.parse(`${text}T00:00:00Z`)) === text
}

function toDay(ms: number): Day {
  return Number.isNaN(ms) ? '' : new Date(ms).toISOString().slice(0, 10)
}

const utc = (day: Day) => Date.parse(`${day}T00:00:00Z`)

export const addDays = (day: Day, count: number): Day => toDay(utc(day) + count * DAY_MS)
export const daysBetween = (from: Day, to: Day): number => Math.round((utc(to) - utc(from)) / DAY_MS)
export const weekday = (day: Day): Weekday => WEEKDAYS[new Date(utc(day)).getUTCDay()]!
/** The latest `day` or earlier that falls on `on`. */
export const lastWeekday = (day: Day, on: Weekday): Day => addDays(day, -((WEEKDAYS.indexOf(weekday(day)) - WEEKDAYS.indexOf(on) + 7) % 7))
export const dayOfMonth = (day: Day): number => Number(day.slice(8))
export const monthName = (day: Day): string => MONTHS[Number(day.slice(5, 7)) - 1]!

export function daysFrom(first: Day, count: number): Day[] {
  return Array.from({ length: count }, (_, i) => addDays(first, i))
}

/** The household's day at a moment in time. */
export function dayIn(timeZone: string, at: number): Day {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

/** Saturday, December 12 */
export const longDate = (day: Day): string => `${weekday(day)}, ${monthName(day)} ${dayOfMonth(day)}`
/** Sat, Dec 12 */
export const shortDate = (day: Day): string => `${weekday(day).slice(0, 3)}, ${monthName(day).slice(0, 3)} ${dayOfMonth(day)}`
/** December 12 */
export const monthDay = (day: Day): string => `${monthName(day)} ${dayOfMonth(day)}`
/** Sat 12 */
export const weekdayNumber = (day: Day): string => `${weekday(day).slice(0, 3)} ${dayOfMonth(day)}`

/** December 12 to 25, or December 26 to January 8 */
export function dayRange(first: Day, last: Day): string {
  const isSameMonth = first.slice(0, 7) === last.slice(0, 7)
  return `${monthDay(first)} to ${isSameMonth ? dayOfMonth(last) : monthDay(last)}`
}

function offsetMinutes(timeZone: string, at: number): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at)
  const part = (type: string) => Number(parts.find((p) => p.type === type)!.value)
  const local = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'))
  return (local - Math.floor(at / 1000) * 1000) / 60_000
}

/** Epoch ms of a local wall-clock time. A time skipped by a clock change resolves an hour earlier than written. */
export function instantAt(timeZone: string, day: Day, minutes: number): number {
  const guess = utc(day) + minutes * 60_000
  const first = guess - offsetMinutes(timeZone, guess) * 60_000
  return guess - offsetMinutes(timeZone, first) * 60_000
}
