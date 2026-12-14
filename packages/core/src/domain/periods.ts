import { addDays, dayRange, monthName, type Day } from './dates'

/** Year, month and half: 2026-12-1 is December's first half. Keys sort in time order. */
export type PeriodKey = string

export interface PeriodSettings {
  firstDay: number
  secondDay: number
}

export interface PeriodStart {
  key: PeriodKey
  startsOn: Day
}

export interface Period {
  key: PeriodKey
  startsOn: Day
  endsOn: Day
  label: string
  range: string
}

/** Groceries bought this many days before a period starts can already be for that period. */
const EARLY_DAYS = 4

export const isPeriodKey = (text: string): boolean => /^\d{4}-(0[1-9]|1[0-2])-[12]$/.test(text)

export function shiftPeriod(key: PeriodKey, count: number): PeriodKey {
  const [year, month, half] = key.split('-').map(Number) as [number, number, number]
  const index = (year * 12 + month - 1) * 2 + (half - 1) + count
  const months = Math.floor(index / 2)
  return `${Math.floor(months / 12)}-${String((months % 12) + 1).padStart(2, '0')}-${(index % 2) + 1}`
}

export function usualStart(key: PeriodKey, settings: PeriodSettings): Day {
  const day = key.endsWith('-1') ? settings.firstDay : settings.secondDay
  return `${key.slice(0, 7)}-${String(day).padStart(2, '0')}`
}

export class Periods {
  private readonly changed: Map<PeriodKey, PeriodStart>

  constructor(
    private readonly settings: PeriodSettings,
    changed: readonly PeriodStart[],
  ) {
    this.changed = new Map(changed.map((s) => [s.key, s]))
  }

  startOf(key: PeriodKey): Day {
    return this.changed.get(key)?.startsOn ?? usualStart(key, this.settings)
  }

  get(key: PeriodKey): Period {
    const startsOn = this.startOf(key)
    const endsOn = addDays(this.startOf(shiftPeriod(key, 1)), -1)
    return { key, startsOn, endsOn, label: periodLabel(key), range: dayRange(startsOn, endsOn) }
  }

  /** The period whose dates contain this day. */
  containing(day: Day): PeriodKey {
    let key = shiftPeriod(`${day.slice(0, 7)}-2`, 2)
    while (this.startOf(key) > day) key = shiftPeriod(key, -1)
    return key
  }

  /** The period a shopping trip is for: the next one when it is about to start. */
  ofTrip(tripDay: Day): PeriodKey {
    return this.containing(addDays(tripDay, EARLY_DAYS))
  }

  /** A start has to stay between its neighbours, or periods would overlap. */
  canStartOn(key: PeriodKey, day: Day): boolean {
    return this.startOf(shiftPeriod(key, -1)) < day && day < this.startOf(shiftPeriod(key, 1))
  }

}

export function periodLabel(key: PeriodKey): string {
  return `${monthName(`${key.slice(0, 7)}-01`)}, ${key.endsWith('-1') ? 'first' : 'second'} half`
}
