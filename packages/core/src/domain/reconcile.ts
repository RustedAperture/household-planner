import { allocate, type Cents } from './money'
import { countOf, type LineKind, type PlannedItem } from './receipts'

export interface SummaryLine {
  id: string
  name: string
  store: string
  /** Before tax, after discounts. */
  cents: Cents
  taxCents: Cents
  count: number
  itemId: string | null
  kind: LineKind
  /** How many the person picked as extra, or null to follow the suggestion. */
  extraCount: number | null
}

export interface SummaryItem extends PlannedItem {
  quotedCents: Cents | null
}

export type GroupKind = 'unplanned' | 'stock-up' | 'extra' | 'substitution' | 'tax' | 'price' | 'no-quote' | 'not-bought'

export interface SummaryGroup {
  kind: GroupKind
  cents: Cents
  entries: { name: string; insteadOf?: string; cents: Cents; lineId?: string; itemId?: string }[]
}

export interface ExtraChoice {
  itemId: string
  name: string
  extra: number
  lines: { id: string; name: string; store: string; cents: Cents; count: number; extraCount: number }[]
}

export interface TripSummary {
  plannedCents: Cents
  spentCents: Cents
  groups: SummaryGroup[]
  /** Items where more was bought than planned, so the person can pick which ones were extra. */
  choices: ExtraChoice[]
}

const ORDER: GroupKind[] = ['unplanned', 'stock-up', 'extra', 'substitution', 'no-quote', 'tax', 'price', 'not-bought']

/**
 * Explains the difference between the original plan and what was spent. Each cent lands in exactly
 * one group, so the planned total plus every group is always what was spent.
 */
export function summarizeTrip(planned: readonly SummaryItem[], lines: readonly SummaryLine[]): TripSummary {
  const groups = new Map<GroupKind, SummaryGroup>()
  const add = (kind: GroupKind, cents: Cents, entry: Omit<SummaryGroup['entries'][number], 'cents'>) => {
    const group = groups.get(kind) ?? { kind, cents: 0, entries: [] }
    group.cents += cents
    group.entries.push({ ...entry, cents })
    groups.set(kind, group)
  }
  const choices: ExtraChoice[] = []
  const plannedIds = new Set(planned.map((p) => p.id))

  for (const line of lines) {
    if (line.kind === 'unplanned' || line.itemId === null || !plannedIds.has(line.itemId)) {
      add('unplanned', line.cents, { name: line.name, lineId: line.id })
    }
  }

  for (const item of planned) {
    const matched = lines.filter((l) => l.itemId === item.id && l.kind !== 'unplanned')
    const quoted = item.quotedCents ?? 0
    if (matched.length === 0) {
      if (quoted !== 0) add('not-bought', -quoted, { name: item.name, itemId: item.id })
      continue
    }

    const wanted = countOf(item)
    const bought = matched.reduce((sum, l) => sum + l.count, 0)
    // A stock-up is one planned purchase in a bigger size, so its count is never extra.
    const isCounted = wanted !== null && matched.every((l) => l.kind !== 'stock-up')
    const extra = isCounted ? Math.max(0, bought - wanted) : 0
    const extras = pickExtras(matched, extra)
    if (extra > 0) {
      choices.push({
        itemId: item.id,
        name: item.name,
        extra,
        lines: matched.map((l) => ({ id: l.id, name: l.name, store: l.store, cents: l.cents, count: l.count, extraCount: extras.get(l.id)! })),
      })
    }

    const paid = matched.reduce((sum, l) => sum + l.cents, 0)
    const missing = isCounted && isPartBought(paid, quoted, bought / wanted) ? wanted - bought : 0
    const kept = matched.map((l) => l.count - extras.get(l.id)!)
    const quotes = allocate(quoted, [...kept, missing])
    if (quotes.at(-1) !== 0) add('not-bought', -quotes.at(-1)!, { name: item.name, itemId: item.id })

    matched.forEach((line, i) => {
      const extraHere = extras.get(line.id)!
      const [keptCents, extraCents] = allocate(line.cents, [kept[i]!, extraHere]) as [Cents, Cents]
      if (extraHere > 0) add('extra', extraCents, { name: line.name, lineId: line.id, itemId: item.id })
      if (kept[i] === 0) return
      const difference = keptCents - quotes[i]!
      const entry = { name: line.name, lineId: line.id, itemId: item.id }
      if (line.kind === 'substitution') add('substitution', difference, { ...entry, insteadOf: item.name })
      else if (line.kind === 'stock-up') add('stock-up', difference, entry)
      else if (item.quotedCents === null) add('no-quote', difference, entry)
      else if (difference !== 0) add('price', difference, entry)
    })
  }

  const tax = lines.reduce((sum, l) => sum + l.taxCents, 0)
  if (tax !== 0) add('tax', tax, { name: 'Sales tax' })

  return {
    plannedCents: planned.reduce((sum, p) => sum + (p.quotedCents ?? 0), 0),
    spentCents: lines.reduce((sum, l) => sum + l.cents + l.taxCents, 0),
    groups: ORDER.flatMap((kind) => groups.get(kind) ?? []),
    choices,
  }
}

/**
 * One pack of 6 tortillas is one thing on a receipt but 6 on the list. So buying fewer only means some
 * were left out when the price is also closer to a part than to the whole.
 */
const isPartBought = (paid: Cents, quoted: Cents, share: number): boolean => share < 1 && Math.abs(paid - quoted * share) < Math.abs(paid - quoted)

/** Uses the person's picks when they add up to the extra count. Otherwise suggests the last ones bought. */
function pickExtras(lines: readonly SummaryLine[], extra: number): Map<string, number> {
  const chosen = new Map(lines.map((l) => [l.id, Math.min(l.extraCount ?? 0, l.count)]))
  if (extra === 0) return new Map(lines.map((l) => [l.id, 0]))
  if ([...chosen.values()].reduce((a, b) => a + b, 0) === extra) return chosen
  let left = extra
  const suggested = new Map<string, number>()
  for (const line of [...lines].reverse()) {
    const take = Math.min(left, line.count)
    suggested.set(line.id, take)
    left -= take
  }
  return suggested
}
