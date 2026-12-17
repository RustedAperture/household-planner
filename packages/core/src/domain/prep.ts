import { NUMBER_PATTERN, parseNumber } from './amounts'
import { addDays, type Day, instantAt } from './dates'

export type PrepAhead = { kind: 'overnight' } | { kind: 'hours'; hours: number }

const MAX_HOURS = 72
const MIN_HOURS_EXCLUSIVE = 1
const NIGHT_START = 20 * 60
const LATEST_SEND = 22 * 60
const EARLIEST_SEND = 7 * 60

const WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
const COUNT = `(?:${NUMBER_PATTERN}|${WORDS.join('|')})`
const DURATION = new RegExp(`(?<![\\w.])(?:(${COUNT})\\s*(?:[-‐‑–—]|to|or)\\s*)?(${COUNT})[\\s‐‑-]*(hours?|hrs?|minutes?|mins?|days?)\\b`, 'gi')
const OVERNIGHT = /\b(?:overnight|night before|day before)\b/i
const TOKEN = /\{i:[^}]*\}/g

const countOf = (text: string): number | null => {
  const word = WORDS.indexOf(text.toLowerCase())
  return word >= 0 ? word + 1 : parseNumber(text)
}

function hoursIn(text: string): number[] {
  return [...text.replace(TOKEN, '').matchAll(DURATION)].flatMap(([, low, high, unit]) => {
    const count = countOf(low ?? high!)
    if (count === null) return []
    const kind = unit!.toLowerCase()[0]
    if (kind === 'm') return count > 60 ? [count / 60] : []
    return [kind === 'd' ? count * 24 : count]
  })
}

/** How long ahead the steps say to start: overnight, or more than an hour. Null when nothing needs prep ahead. */
export function prepFromSteps(steps: readonly { text: string; minutes?: number | null }[]): PrepAhead | null {
  const isOvernight = steps.some((step) => OVERNIGHT.test(step.text))
  const timers = steps.map((step) => (step.minutes && step.minutes > 60 ? step.minutes / 60 : 0))
  const longest = Math.max(0, ...steps.flatMap((step) => hoursIn(step.text)), ...timers)
  const hours = Math.min(MAX_HOURS, Math.round(longest * 2) / 2)
  if (isOvernight && hours < 24) return { kind: 'overnight' }
  return hours > MIN_HOURS_EXCLUSIVE ? { kind: 'hours', hours } : null
}

export const prepLabel = (prep: PrepAhead): string => (prep.kind === 'overnight' ? 'Overnight' : `${prep.hours} h ahead`)

/** 6:00 pm */
export function clockText(minutes: number): string {
  const hour = Math.floor(minutes / 60)
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}`
}

/** When to remind, as epoch ms. Reminders never land in the small hours: they wait for 8 pm. */
export function prepSendAt(prep: PrepAhead, day: Day, dinnerMinutes: number, timeZone: string): number {
  if (prep.kind === 'overnight') return instantAt(timeZone, addDays(day, -1), NIGHT_START)
  const wanted = dinnerMinutes - prep.hours * 60
  const sendDay = addDays(day, Math.floor(wanted / 1440))
  const minutes = wanted - Math.floor(wanted / 1440) * 1440
  if (minutes >= LATEST_SEND) return instantAt(timeZone, sendDay, NIGHT_START)
  if (minutes < EARLIEST_SEND) return instantAt(timeZone, addDays(sendDay, -1), NIGHT_START)
  return instantAt(timeZone, sendDay, minutes)
}
