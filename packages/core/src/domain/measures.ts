import type { Measures } from '@planner/database'
import { formatAmount, formatNumber, normalUnit, unitLabel, type Amount } from './amounts'

export type { Measures }

type Unit = 'cup' | 'tbsp' | 'tsp'
interface Measure {
  unit: Unit
  value: number
  tsp: number
  scoops: number
}

const TSP_PER: Record<Unit, number> = { cup: 48, tbsp: 3, tsp: 1 }
const MAX_SPOON_SCOOPS = 3
const EPSILON = 1e-9

const measure = (unit: Unit, value: number): Measure => ({ unit, value, tsp: value * TSP_PER[unit], scoops: Math.ceil(value - EPSILON) })
const times = (count: number) => Array.from({ length: count }, (_, at) => at)
const isWhole = (m: Measure) => Math.abs(m.value - Math.round(m.value)) < EPSILON
const isSpoon = (m: Measure) => m.scoops <= MAX_SPOON_SCOOPS

const CUP_FRACTIONS = [0, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4]
const SPOON_SIZES: Record<'tbsp' | 'tsp', number[]> = { tbsp: [0, 1 / 2], tsp: [0, 1 / 8, 1 / 4, 1 / 2, 3 / 4] }

const cups = (total: number): Measure[] =>
  times(Math.ceil(total / TSP_PER.cup) + 1).flatMap((whole) => CUP_FRACTIONS.map((f) => measure('cup', whole + f))).filter((m) => m.value > 0)

const spoons = (unit: 'tbsp' | 'tsp'): Measure[] =>
  times(MAX_SPOON_SCOOPS + 1).flatMap((whole) => SPOON_SIZES[unit].map((f) => measure(unit, whole + f))).filter((m) => m.value > 0 && isSpoon(m))

const SPOON_MEASURES = [...spoons('tbsp'), ...spoons('tsp')]
const TSP_MEASURES = spoons('tsp')

const text = ({ unit, value }: Measure) => `${formatNumber(value)} ${unitLabel(unit, value)}`
const off = (shown: number, total: number) => Math.abs(shown - total) / total

function nearest(options: readonly Measure[], total: number, within: number): Measure | undefined {
  let best: Measure | undefined
  for (const m of options) {
    if (off(m.tsp, total) > within + EPSILON) continue
    if (!best || off(m.tsp, total) < off(best.tsp, total) - EPSILON || (Math.abs(off(m.tsp, total) - off(best.tsp, total)) <= EPSILON && (m.scoops < best.scoops || (m.scoops === best.scoops && isWhole(m) && !isWhole(best))))) best = m
  }
  return best
}

/** The largest cup measure that fits and is a whole number of the given part of a cup. Quarters are whole tablespoons, so a pair can finish with spoons. */
const largestCupAtMost = (total: number, partsPerCup: 3 | 4) =>
  cups(total).filter((m) => (m.value * partsPerCup) % 1 < EPSILON && m.tsp <= total + EPSILON).reduce<Measure | undefined>((a, m) => (!a || m.tsp > a.tsp ? m : a), undefined)

const largestTspAtMost = (total: number) => TSP_MEASURES.filter((m) => m.tsp <= total + EPSILON).reduce<Measure | undefined>((a, m) => (!a || m.tsp > a.tsp ? m : a), undefined)

function pairFor(total: number): string | undefined {
  const isCupPair = total >= TSP_PER.cup / 4
  const wholeTbsp = Math.floor(total / TSP_PER.tbsp + EPSILON)
  const spoonBase = wholeTbsp >= 1 ? measure('tbsp', wholeTbsp) : largestTspAtMost(total)
  const bases = isCupPair ? [largestCupAtMost(total, 4), largestCupAtMost(total, 3)] : [spoonBase]
  for (const base of bases) {
    if (!base) continue
    const rest = nearest(isCupPair ? SPOON_MEASURES : TSP_MEASURES, total - base.tsp, Infinity)
    if (!rest || off(base.tsp + rest.tsp, total) > 0.05 + EPSILON) continue
    const sum = base.tsp + rest.tsp
    const single = [...cups(sum), ...SPOON_MEASURES].find((m) => Math.abs(m.tsp - sum) < EPSILON)
    return single ? text(single) : `${text(base)} + ${text(rest)}`
  }
  return undefined
}

/** Whether an amount's unit is one that Exact and Loose change. */
export const isMeasuredUnit = (unit: string) => normalUnit(unit) in TSP_PER

/** Shows cups and spoons as sizes that exist in a kitchen. Display only: other units and missing amounts read as `formatAmount` does. */
export function measureText(amount: Amount, measures: Measures): string {
  const unit = normalUnit(amount.unit)
  if (amount.amount === null || !isMeasuredUnit(unit)) return formatAmount(amount)
  const total = amount.amount * TSP_PER[unit as Unit]
  if (total < 1 / 8) return formatAmount(amount)
  const all = [...cups(total), ...SPOON_MEASURES]
  const single = nearest(all, total, measures === 'exact' ? 0.02 : 0.15)
  if (single) return text(single)
  return pairFor(total) ?? formatAmount(amount)
}
