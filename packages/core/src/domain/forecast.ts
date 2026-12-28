import { allocate, type Cents } from './money'
import { budgetShares } from './receipts'
import type { PeriodKey } from './periods'

/** Hundredths of a percent, so 4500 is 45%. */
export interface Split {
  targetPercent?: number
  savings: number
  travel: number
  debt: number
}

export interface DebtWeight {
  lenderId: string
  weight: number
}

export type RowKind = 'income' | 'reimbursement' | 'bill' | 'saving' | 'aside' | 'fromPool' | 'correction' | 'return'
export type Role = 'grocery' | 'leisure' | 'pet' | 'charging'
type AdvanceRole = Exclude<Role, 'charging'>
const ADVANCE_ROLES: readonly AdvanceRole[] = ['grocery', 'leisure', 'pet']

export interface PlanRow {
  id: string
  half: 1 | 2
  kind: RowKind
  name: string
  day: number
  /** Only a correction is ever below zero. */
  cents: Cents
  increaseCents: Cents
}

/** One confirmed receipt line, with what decides where its money goes. */
export interface SpendLine {
  receiptId: string
  cents: Cents
  /** The pay period the receipt is assigned to. */
  period: PeriodKey
  boughtOn: string
  splitPeriods: number
  role: Role | null
  /** Null when the receipt has no method, or one nobody has said is debit or credit. */
  method: 'debit' | 'credit' | null
  cardId: string | null
  lenderId: string | null
  isHomeCharging: boolean
}

export interface ForecastInput {
  /** Such as 2027-06. */
  month: string
  rows: readonly PlanRow[]
  /** Each half's own limit, before anything carries over. Null is no budget. */
  limits: Record<AdvanceRole, [Cents | null, Cents | null]>
  lines: readonly SpendLine[]
  advanceCardId: string | null
  advanceLenderId: string | null
  split: Split
  debtSplit: readonly DebtWeight[]
  overageReductionCents: Cents
  /** Cash back redeemed this month, by lender. */
  redemptions: readonly Redemption[]
  investmentCents: Cents
  openings: { general: Cents | null; investment: Cents | null; travel: Cents | null; pool: Cents | null }
  goalCents: Cents | null
  lowCents: Cents | null
}

export type EntryKind = RowKind | 'advance' | 'debit' | 'charging'

export interface Entry {
  kind: EntryKind
  /** The plan row it shows, if any. */
  rowId: string | null
  name: string
  day: number
  /** Money in is above zero, money out below. */
  cents: Cents
  remainingCents: Cents
  cardId: string | null
}

export interface Redemption {
  lenderId: string
  cents: Cents
}

export interface LenderPayment {
  lenderId: string
  /** After any cash back redeemed. */
  purchasesCents: Cents
  redeemedCents: Cents
  overageCents: Cents
  extraCents: Cents
  totalCents: Cents
}

const OUT: Record<RowKind, 1 | -1> = { income: 1, reimbursement: 1, correction: 1, return: 1, fromPool: 1, bill: -1, saving: -1, aside: -1 }

export const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
const sum = (values: Iterable<Cents>) => [...values].reduce((a, b) => a + b, 0)
const add = <K>(map: Map<K, Cents>, key: K, cents: Cents) => map.set(key, (map.get(key) ?? 0) + cents)

/** What is left after the month's reserves, shared by the household's percentages. Each part adds up to it exactly. */
export function allocateAvailable(availableCents: Cents, split: Split, debtSplit: readonly DebtWeight[]) {
  const [savings, travel, debt] = availableCents > 0 ? allocate(availableCents, [split.savings, split.travel, split.debt]) : [0, 0, 0]
  const shares = debt! > 0 ? allocate(debt!, debtSplit.map((d) => d.weight)) : debtSplit.map(() => 0)
  return { savings: savings!, travel: travel!, debt: debt!, lenders: new Map(debtSplit.map((d, i) => [d.lenderId, shares[i]!])) }
}

/** The smallest share that reaches the goal through savings alone, keeping travel's share and giving the rest to debt. Null when there is nothing to share. */
export function splitForGoal(availableCents: Cents, otherSavingsCents: Cents, travel: number, goalCents: Cents) {
  if (availableCents <= 0) return null
  const most = 10000 - travel
  const netAt = (savings: number) => {
    const [toSavings] = allocate(availableCents, [savings, travel, most - savings])
    return otherSavingsCents + toSavings!
  }
  let [low, high] = [0, most]
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (netAt(mid) >= goalCents) high = mid
    else low = mid + 1
  }
  return { split: { savings: low, travel, debt: most - low }, shortCents: Math.max(0, goalCents - netAt(low)) }
}

export function minimumGoalPercent(otherSavingsCents: number, goalCents: number) {
  return goalCents > 0 ? Math.min(100, Math.max(0, Math.ceil(otherSavingsCents * 10 / goalCents) * 10)) : 0
}

/** What goes to savings, travel and each lender at month-end. The screens call it too, to preview a change before it is saved. */
export function settleUp(
  month: { goalCents: number | null; otherSavingsCents: number; cashCents: Cents; reserves: ReadonlyMap<string, Cents>; excessCents: Cents; advanceLenderId: string | null },
  choice: { split: Split; debtSplit: readonly DebtWeight[]; overageReductionCents: Cents; redemptions: readonly Redemption[] },
) {
  const overageCents = Math.max(0, month.excessCents - choice.overageReductionCents)
  // Cash back pays down only what was bought on that lender's cards, so the rest of a large redemption frees nothing this month.
  const redeemed = new Map([...month.reserves].map(([lenderId, cents]) => [lenderId, Math.min(cents, sum(choice.redemptions.filter((r) => r.lenderId === lenderId).map((r) => r.cents)))]))
  const availableCents = month.cashCents - sum(month.reserves.values()) + sum(redeemed.values()) - overageCents
  const { targetPercent, travel } = choice.split
  const targetCents = targetPercent !== undefined && month.goalCents
    ? Math.round(month.goalCents * Math.max(targetPercent, minimumGoalPercent(month.otherSavingsCents, month.goalCents)) / 100) : null
  const split = targetCents === null ? choice.split : splitForGoal(availableCents, month.otherSavingsCents, travel, targetCents)?.split
    ?? { savings: 10000 - travel, travel, debt: 0 }
  const { lenders: extra, ...allocation } = allocateAvailable(availableCents, split, choice.debtSplit)
  const lenderIds = [...new Set([...month.reserves.keys(), ...(overageCents > 0 && month.advanceLenderId ? [month.advanceLenderId] : []), ...choice.debtSplit.map((d) => d.lenderId)])]
  const lenders: LenderPayment[] = lenderIds.map((lenderId) => {
    const redeemedCents = redeemed.get(lenderId) ?? 0
    const purchasesCents = (month.reserves.get(lenderId) ?? 0) - redeemedCents
    const overage = lenderId === month.advanceLenderId ? overageCents : 0
    const extraCents = extra.get(lenderId) ?? 0
    return { lenderId, purchasesCents, redeemedCents, overageCents: overage, extraCents, totalCents: purchasesCents + overage + extraCents }
  })
  return { split, targetCents, goalSavingsCents: month.otherSavingsCents + allocation.savings, overageCents, availableCents, allocation, lenders, gapCents: Math.max(0, -availableCents) }
}

/** Every figure of a month's plan, worked out from its rows and the confirmed receipts. Nothing here is stored. */
export function forecast(input: ForecastInput) {
  const { month, limits } = input
  const lastDay = daysInMonth(month)
  const inMonth = (day: string) => day.slice(0, 7) === month
  const halfOf = (period: PeriodKey): 1 | 2 => (period.endsWith('-1') ? 1 : 2)

  const base = (role: AdvanceRole) => limits[role].map((c) => c ?? 0) as [Cents, Cents]
  const pet = allocate(sum(base('pet')), [1, 1])
  const advances = [0, 1].map((i) => base('grocery')[i]! + base('leisure')[i]! + pet[i]!) as [Cents, Cents]
  const advancedFor = (role: AdvanceRole) => sum(base(role))

  const debitCents: [Cents, Cents] = [0, 0]
  const debitByDay = new Map<number, Cents>()
  const charging = new Map<string, Cents>()
  const spentOnAdvanceCard = new Map<AdvanceRole, Cents>()
  const reserves = new Map<string, Cents>()
  const incomplete = new Set<string>()

  for (const line of input.lines) {
    if (line.isHomeCharging) continue
    const shares = budgetShares(line.cents, line.period, line.splitPeriods).filter((s) => inMonth(s.period))
    if (line.method === null) {
      if (shares.length > 0 || inMonth(line.boughtOn)) incomplete.add(line.receiptId)
      continue
    }
    if (line.method === 'debit') {
      if (!inMonth(line.boughtOn)) continue
      const day = Number(line.boughtOn.slice(8, 10))
      debitCents[day < 15 ? 0 : 1] += line.cents
      add(debitByDay, day, line.cents)
      continue
    }
    for (const share of shares) {
      const role = line.role
      if (role === 'charging') add(charging, `${halfOf(share.period)}|${line.cardId}`, share.cents)
      else if (role && line.cardId === input.advanceCardId) add(spentOnAdvanceCard, role, share.cents)
      else if (line.lenderId) add(reserves, line.lenderId, share.cents)
      else incomplete.add(line.receiptId)
    }
  }

  const excess = sum(ADVANCE_ROLES.map((role) => Math.max(0, (spentOnAdvanceCard.get(role) ?? 0) - advancedFor(role))))
  const chargingPayments = [...charging].map(([key, cents]) => ({ half: Number(key.split('|')[0]) as 1 | 2, cardId: key.split('|')[1]!, cents })).sort((a, b) => a.half - b.half || a.cardId.localeCompare(b.cardId))

  const halves = ([1, 2] as const).map((half) => {
    const end = half === 1 ? 14 : lastDay
    const advance = advances[half - 1]!
    const raw: Omit<Entry, 'remainingCents'>[] = [
      ...input.rows.filter((r) => r.half === half).map((r) => ({ kind: r.kind, rowId: r.id, name: r.name, day: Math.min(r.day, lastDay), cents: OUT[r.kind] * (r.cents + (r.kind === 'income' ? r.increaseCents : 0)), cardId: null })),
      ...(advance > 0 ? [{ kind: 'advance' as const, rowId: null, name: 'Advance', day: half === 1 ? 1 : 15, cents: -advance, cardId: input.advanceCardId }] : []),
      ...[...debitByDay].filter(([day, cents]) => (day < 15) === (half === 1) && cents !== 0).sort(([a], [b]) => a - b).map(([day, cents]) => ({ kind: 'debit' as const, rowId: null, name: 'Debit spending', day, cents: -cents, cardId: null })),
      ...chargingPayments.filter((c) => c.half === half).map((c) => ({ kind: 'charging' as const, rowId: null, name: 'Away charging', day: end, cents: -c.cents, cardId: c.cardId })),
    ]
    let remaining = 0
    const entries = raw.map((e, i) => ({ e, i })).sort((a, b) => a.e.day - b.e.day || a.i - b.i).map(({ e }) => ({ ...e, remainingCents: (remaining += e.cents) }))
    return { half, entries, endCents: remaining }
  })

  const cashCents = halves[0]!.endCents + halves[1]!.endCents

  const ofKind = (kind: RowKind) => sum(input.rows.filter((r) => r.kind === kind).map((r) => r.cents))
  const [automatic, returned] = [ofKind('saving'), ofKind('return')]
  const { overageCents, availableCents, allocation, lenders, gapCents, goalSavingsCents } = settleUp({ cashCents, reserves, excessCents: excess, advanceLenderId: input.advanceLenderId, goalCents: input.goalCents, otherSavingsCents: automatic - returned }, input)
  const { openings } = input
  const closes = {
    general: openings.general === null ? null : openings.general + automatic - input.investmentCents + allocation.savings - returned,
    investment: openings.investment === null ? null : openings.investment + input.investmentCents,
    travel: openings.travel === null ? null : openings.travel + allocation.travel,
    // Money set aside for bills to come is already spoken for, so it stays out of net savings and their sum.
    pool: openings.pool === null ? null : openings.pool + ofKind('aside') - ofKind('fromPool'),
  }
  const netCents = goalSavingsCents + allocation.travel
  const low = input.lowCents ?? 0
  const tone = input.goalCents === null ? null : input.goalCents <= low ? Number(goalSavingsCents >= input.goalCents) : Math.min(1, Math.max(0, (goalSavingsCents - low) / (input.goalCents - low)))

  return {
    halves,
    advances,
    debitCents,
    chargingPayments,
    /** Before the reduction, so a screen can preview a new one. */
    excessCents: excess,
    overageCents,
    reserves,
    cashCents,
    availableCents,
    allocation,
    lenders,
    gapCents,
    savings: { netCents, goalSavingsCents, closes, sumCents: closes.general === null || closes.investment === null || closes.travel === null ? null : closes.general + closes.investment + closes.travel, tone },
    incompleteReceiptIds: [...incomplete],
  }
}

export type Forecast = ReturnType<typeof forecast>
