import { describe, expect, it } from 'vitest'
import { allocateAvailable, forecast, splitForGoal, type ForecastInput, type PlanRow, type SpendLine } from './forecast'

const ADVANCE = 'card-a'

function plan(input: Partial<ForecastInput> = {}): ForecastInput {
  return {
    month: '2027-06',
    rows: [],
    limits: { grocery: [null, null], leisure: [null, null], pet: [null, null] },
    lines: [],
    advanceCardId: ADVANCE,
    advanceLenderId: 'bank-a',
    split: { savings: 10000, travel: 0, debt: 0 },
    debtSplit: [],
    overageReductionCents: 0,
    redemptions: [],
    investmentCents: 0,
    openings: { general: 0, investment: 0, travel: 0, pool: null },
    goalCents: null,
    lowCents: null,
    ...input,
  }
}

let next = 0
const row = (kind: PlanRow['kind'], cents: number, half: 1 | 2 = 1, extra: Partial<PlanRow> = {}): PlanRow => ({ id: `row-${next++}`, half, kind, name: kind, day: half === 1 ? 2 : 16, cents, increaseCents: 0, ...extra })
const line = (cents: number, extra: Partial<SpendLine> = {}): SpendLine => ({ receiptId: `r-${next++}`, cents, period: '2027-06-1', boughtOn: '2027-06-03', splitPeriods: 1, role: null, method: 'credit', cardId: ADVANCE, lenderId: 'bank-a', isHomeCharging: false, ...extra })
const groceries = (cents: number, extra: Partial<SpendLine> = {}) => line(cents, { role: 'grocery', ...extra })

describe('the month-end split', () => {
  it.each([
    [0, 0, 400_00, 90_00],
    [50_00, 0, 400_01, 42_49],
    [0, 50_00, 400_01, 42_49],
    [80_00, 60_00, 357_00, 0],
    [200_00, 0, 300_00, 0],
  ])('applies an 80% target with a %i bill and %i receipt', (bill, receipt, goalSavings, debt) => {
    const result = forecast(plan({
      rows: [row('income', 500_00), row('saving', 300_00), row('bill', bill)],
      lines: [line(receipt)],
      goalCents: 500_00,
      split: { savings: 4500, travel: 500, debt: 5000, targetPercent: 80 },
      debtSplit: [{ lenderId: 'bank-a', weight: 10000 }],
    }))
    expect(result.savings.goalSavingsCents).toBe(goalSavings)
    expect(result.savings.netCents).toBe(goalSavings + result.allocation.travel)
    expect(result.allocation.debt).toBe(debt)
    expect(result.allocation.travel).toBe(Math.round(result.availableCents * 0.05))
  })

  it('works through the illustration with invented amounts', () => {
    const result = forecast(plan({
      rows: [row('income', 963_00)],
      limits: { grocery: [100_00, 0], leisure: [null, null], pet: [null, null] },
      lines: [groceries(132_00), line(91_00)],
      split: { savings: 4500, travel: 1500, debt: 4000 },
      debtSplit: [{ lenderId: 'bank-a', weight: 75 }, { lenderId: 'bank-b', weight: 25 }],
    }))
    expect(result.cashCents).toBe(863_00)
    expect(result.overageCents).toBe(32_00)
    expect(result.excessCents).toBe(32_00)
    expect(result.availableCents).toBe(740_00)
    expect(result.allocation).toEqual({ savings: 333_00, travel: 111_00, debt: 296_00 })
    expect(result.lenders).toEqual([
      { lenderId: 'bank-a', purchasesCents: 91_00, redeemedCents: 0, overageCents: 32_00, extraCents: 222_00, totalCents: 345_00 },
      { lenderId: 'bank-b', purchasesCents: 0, redeemedCents: 0, overageCents: 0, extraCents: 74_00, totalCents: 74_00 },
    ])
    expect(result.lenders.reduce((sum, l) => sum + l.totalCents, 0) + result.allocation.savings + result.allocation.travel).toBe(863_00)
  })

  it.each([
    ['nothing is left', 0],
    ['more goes out than comes in', -25_00],
  ])('allocates nothing when %s, and shows any gap', (_, left) => {
    const result = forecast(plan({ rows: [row('income', 100_00), row('bill', 100_00 - left)], split: { savings: 4500, travel: 1500, debt: 4000 }, debtSplit: [{ lenderId: 'bank-a', weight: 1 }] }))
    expect(result.allocation).toEqual({ savings: 0, travel: 0, debt: 0 })
    expect(result.gapCents).toBe(Math.max(0, -left))
    expect(result.lenders.map((l) => l.extraCents)).toEqual([0])
  })

  it('shares odd cents earliest first', () => {
    expect(allocateAvailable(100, { savings: 3333, travel: 3333, debt: 3334 }, [{ lenderId: 'a', weight: 1 }, { lenderId: 'b', weight: 1 }])).toEqual({ savings: 33, travel: 33, debt: 34, lenders: new Map([['a', 17], ['b', 17]]) })
  })
})

describe('advances and overage', () => {
  const limits = { grocery: [150_00, 150_00], leisure: [40_00, 40_00], pet: [5_00, 5_01] } as ForecastInput['limits']

  it('pays each half its own allowances and half of both pet ones', () => {
    const result = forecast(plan({ limits }))
    expect(result.advances).toEqual([195_01, 195_00])
    expect(result.halves.map((h) => h.entries.filter((e) => e.kind === 'advance').map((e) => e.day))).toEqual([[1], [15]])
  })

  it('takes the reduction off and never goes below zero', () => {
    const over = (extra: SpendLine[]) => forecast(plan({ limits, lines: [groceries(363_00), ...extra], overageReductionCents: 17_00 }))
    expect(over([]).overageCents).toBe(46_00)
    expect(over([groceries(8_00)]).overageCents).toBe(54_00)
    const debit = over([groceries(8_00), groceries(8_00, { method: 'debit', cardId: 'bank-card', lenderId: null })])
    expect(debit.overageCents).toBe(54_00)
    expect(debit.debitCents).toEqual([8_00, 0])
    expect(forecast(plan({ limits, lines: [groceries(301_00)], overageReductionCents: 17_00 })).overageCents).toBe(0)
  })

  it('does not net one budget’s spare against another’s excess', () => {
    const result = forecast(plan({ limits, lines: [groceries(310_00), line(10_00, { role: 'leisure' })] }))
    expect(result.overageCents).toBe(10_00)
  })

  it('makes no overage from debit alone', () => {
    const result = forecast(plan({ limits, lines: [groceries(500_00, { method: 'debit', cardId: 'bank-card', lenderId: null })] }))
    expect(result.overageCents).toBe(0)
    expect(result.debitCents).toEqual([500_00, 0])
  })

  it('sends groceries on another card to that card, never to the advance card', () => {
    const result = forecast(plan({ limits, lines: [groceries(400_00, { cardId: 'card-b', lenderId: 'bank-b' })] }))
    expect(result.overageCents).toBe(0)
    expect(result.reserves).toEqual(new Map([['bank-b', 400_00]]))
  })
})

describe('purchases near month-end', () => {
  const may30 = (extra: Partial<SpendLine>) => line(300_00, { boughtOn: '2027-05-30', period: '2027-06-1', ...extra })

  it('reserves the whole credit charge in the assigned month', () => {
    expect(forecast(plan({ lines: [may30({})] })).reserves).toEqual(new Map([['bank-a', 300_00]]))
    expect(forecast(plan({ month: '2027-05', lines: [may30({})] })).reserves).toEqual(new Map())
  })

  it('counts each split share in its own month', () => {
    expect(forecast(plan({ lines: [may30({ splitPeriods: 3 })] })).reserves).toEqual(new Map([['bank-a', 200_00]]))
    expect(forecast(plan({ month: '2027-07', lines: [may30({ splitPeriods: 3 })] })).reserves).toEqual(new Map([['bank-a', 100_00]]))
  })

  it('takes debit from chequing once, on the purchase date', () => {
    const debit = may30({ method: 'debit', cardId: 'bank-card', lenderId: null, splitPeriods: 3 })
    expect(forecast(plan({ month: '2027-05', lines: [debit] })).debitCents).toEqual([0, 300_00])
    expect(forecast(plan({ lines: [debit] })).debitCents).toEqual([0, 0])
    expect(forecast(plan({ lines: [debit] })).reserves).toEqual(new Map())
  })
})

describe('charging', () => {
  it('pays away charging per pay period and card, and nothing for home', () => {
    const result = forecast(plan({
      lines: [
        line(20_00, { role: 'charging', cardId: 'card-c', lenderId: 'bank-c', period: '2027-06-2' }),
        line(15_00, { role: 'charging', cardId: 'card-c', lenderId: 'bank-c', period: '2027-06-2' }),
        line(30_00, { role: 'charging', isHomeCharging: true, method: null, cardId: null, lenderId: null }),
      ],
    }))
    expect(result.chargingPayments).toEqual([{ half: 2, cardId: 'card-c', cents: 35_00 }])
    expect(result.reserves).toEqual(new Map())
    expect(result.incompleteReceiptIds).toEqual([])
    expect(result.cashCents).toBe(-35_00)
  })
})

describe('cash back', () => {
  it.each([[100_00, 100_00], [500_00, 300_00]])('takes %i of cash back off the lender’s purchases, at most what was bought', (cents, applied) => {
    const result = forecast(plan({ rows: [row('income', 1000_00)], lines: [line(300_00)], redemptions: [{ lenderId: 'bank-a', cents }] }))
    expect(result.lenders).toEqual([expect.objectContaining({ lenderId: 'bank-a', purchasesCents: 300_00 - applied, redeemedCents: applied })])
    expect(result.availableCents).toBe(700_00 + applied)
  })
})

describe('chequing and savings', () => {
  it('adds income, reimbursements, corrections and returns, and keeps a running remainder in each half', () => {
    const result = forecast(plan({ rows: [row('income', 2000_00, 1, { increaseCents: 100_00 }), row('bill', 500_00, 1, { day: 5 }), row('reimbursement', 50_00, 2), row('correction', -12_00, 2), row('return', 40_00, 2)] }))
    expect(result.halves[0]!.entries.map((e) => e.remainingCents)).toEqual([2100_00, 1600_00])
    expect(result.halves[1]!.endCents).toBe(78_00)
    expect(result.cashCents).toBe(1678_00)
  })

  it('projects each account’s close from its opening', () => {
    const result = forecast(plan({
      rows: [row('income', 1000_00), row('saving', 300_00), row('return', 50_00, 2)],
      split: { savings: 5000, travel: 5000, debt: 0 },
      investmentCents: 100_00,
      openings: { general: 1000_00, investment: 2000_00, travel: 500_00, pool: null },
      goalCents: 700_00,
      lowCents: 200_00,
    }))
    expect(result.allocation).toEqual({ savings: 375_00, travel: 375_00, debt: 0 })
    expect(result.savings).toEqual({ netCents: 1000_00, goalSavingsCents: 625_00, closes: { general: 1525_00, investment: 2100_00, travel: 875_00, pool: null }, sumCents: 4500_00, tone: 0.85 })
  })

  it('takes money set aside out of chequing into the pool, never into savings', () => {
    const result = forecast(plan({
      rows: [row('income', 1000_00), row('saving', 300_00), row('aside', 200_00), row('fromPool', 80_00, 2)],
      openings: { general: 1000_00, investment: 0, travel: 0, pool: 900_00 },
    }))
    expect(result.cashCents).toBe(580_00)
    expect(result.savings).toMatchObject({ netCents: 300_00 + 580_00, closes: { general: 1000_00 + 300_00 + 580_00, pool: 900_00 + 200_00 - 80_00 }, sumCents: 1880_00 })
  })

  it('leaves the close unknown until an opening is typed', () => {
    const result = forecast(plan({ openings: { general: null, investment: 0, travel: 0, pool: null } }))
    expect(result.savings.closes.general).toBeNull()
    expect(result.savings.sumCents).toBeNull()
  })
})

describe('missing payment details', () => {
  it('lists receipts whose method is missing when they touch the month', () => {
    const missing = line(10_00, { method: null, cardId: null, lenderId: null })
    expect(forecast(plan({ lines: [missing] })).incompleteReceiptIds).toEqual([missing.receiptId])
    expect(forecast(plan({ month: '2027-08', lines: [missing] })).incompleteReceiptIds).toEqual([])
  })
})

describe('reaching the savings goal', () => {
  it.each([
    ['reaches it exactly', 300_00, 1000_00, { split: { savings: 2000, travel: 500, debt: 7500 }, shortCents: 0 }],
    ['rounds up to the smallest share that covers the goal', 300_00, 753_20, { split: { savings: 2656, travel: 500, debt: 6844 }, shortCents: 0 }],
    ['gives the rest to the cards when already over it', 600_00, 1000_00, { split: { savings: 0, travel: 500, debt: 9500 }, shortCents: 0 }],
    ['reports the shortfall when the goal would need the travel money', 0, 500_00, { split: { savings: 9500, travel: 500, debt: 0 }, shortCents: 25_00 }],
  ])('%s', (_, otherSavingsCents, availableCents, expected) => {
    expect(splitForGoal(availableCents, otherSavingsCents, 500, 500_00)).toEqual(expected)
  })

  it('leaves the percentages alone when there is nothing to share', () => {
    expect(splitForGoal(0, 0, 500, 500_00)).toBeNull()
  })
})
