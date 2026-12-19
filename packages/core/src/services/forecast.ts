import { schema } from '@planner/database'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { dayIn, forecast, monthDay, type DebtWeight, type ForecastInput, type PlanRow, type Role, type RowKind, type SpendLine, type Split } from '../domain'
import { findRow, RuleError, type Reader } from './change'
import { receiptsWhere } from './budget'
import { budgetFor, householdOf, loadPeriods } from './periods'
import { costedLines } from './receipts'

const { budgetCategory, budgetMonth, budgetRow, paymentCard, store } = schema

export const monthOf = (db: Reader, householdId: string, month: string) => findRow(db, householdId, 'budgetMonth', month)

/** The month the household's current pay period belongs to. */
export const currentMonth = (db: Reader, householdId: string, now: number) => loadPeriods(db, householdId).containing(dayIn(householdOf(db, householdId).timeZone, now)).slice(0, 7)

/** Started months that are not over yet. Earlier ones are history and keep what they had. */
export const openPlans = (db: Reader, householdId: string, now: number) => {
  const current = currentMonth(db, householdId, now)
  return db.select().from(budgetMonth).where(eq(budgetMonth.householdId, householdId)).all().filter((m) => m.id >= current).sort((a, b) => a.id.localeCompare(b.id))
}

export const rowsOf = (db: Reader, householdId: string, month: string) =>
  db.select().from(budgetRow).where(and(eq(budgetRow.householdId, householdId), eq(budgetRow.month, month), isNull(budgetRow.removedAt))).orderBy(asc(budgetRow.half), asc(budgetRow.day), asc(budgetRow.position)).all()

export function liveLender(db: Reader, householdId: string, lenderId: string) {
  const found = findRow(db, householdId, 'lender', lenderId)
  return found?.removedAt === null ? found : undefined
}

/** A credit method still offered, paid back to a lender the household still has: the only kind advances and charging payments can go to. */
export function payableCard(db: Reader, householdId: string, cardId: string) {
  const card = findRow(db, householdId, 'paymentCard', cardId)
  if (!card || card.removedAt !== null || card.kind !== 'credit' || !card.lenderId) return undefined
  return liveLender(db, householdId, card.lenderId) ? card : undefined
}

/** Why a savings, travel and debt split cannot be saved, or null when it can. The app and a chat preview ask the same. */
export function splitProblem(db: Reader, householdId: string, split: Split, debtSplit: readonly DebtWeight[]): string | null {
  const total = (values: number[]) => values.reduce((a, b) => a + b, 0)
  if (total([split.savings, split.travel, split.debt]) !== 10000) return 'Savings, travel and debt have to add up to 100%.'
  if (new Set(debtSplit.map((d) => d.lenderId)).size !== debtSplit.length) return 'Give each lender one share.'
  if (debtSplit.some((d) => !liveLender(db, householdId, d.lenderId))) return 'A lender in the debt split was removed. Give its share to another.'
  if ((split.debt > 0 || split.targetPercent !== undefined) && total(debtSplit.map((d) => d.weight)) !== 10000) return 'The lenders have to add up to 100%.'
  return null
}

/** Set-up the figures depend on. Until it is fixed, the month's totals are not final. */
export type SetupIssue = 'no-advance-card' | 'advance-card-unusable' | 'charging-card-unusable' | 'debt-split'

function setupIssuesOf(db: Reader, householdId: string, plan: NonNullable<ReturnType<typeof monthOf>>): SetupIssue[] {
  return [
    ...(!plan.advanceCardId ? ['no-advance-card' as const] : payableCard(db, householdId, plan.advanceCardId) ? [] : ['advance-card-unusable' as const]),
    ...(plan.chargingCardId && !payableCard(db, householdId, plan.chargingCardId) ? ['charging-card-unusable' as const] : []),
    ...(splitProblem(db, householdId, plan.split, plan.debtSplit) ? ['debt-split' as const] : []),
  ]
}

/** Every confirmed line with what decides where its money goes. The receipts are read as they are now, never copied. */
export function spendLines(db: Reader, householdId: string): (SpendLine & { title: string })[] {
  const categories = new Map(db.select().from(budgetCategory).where(eq(budgetCategory.householdId, householdId)).all().map((c) => [c.id, c]))
  const cards = new Map(db.select().from(paymentCard).where(eq(paymentCard.householdId, householdId)).all().map((c) => [c.id, c]))
  const stores = new Map(db.select().from(store).where(eq(store.householdId, householdId)).all().map((s) => [s.id, s]))
  return receiptsWhere(db, householdId, 'confirmed').flatMap((row) => {
    const card = row.cardId ? cards.get(row.cardId) : undefined
    const place = stores.get(row.storeId)!
    return costedLines(db, row).map((line) => {
      const role = (categories.get(line.categoryId ?? row.categoryId)?.role ?? null) as Role | null
      return {
        receiptId: row.id,
        title: `${place.name}, ${monthDay(row.boughtOn)}`,
        cents: line.cost.totalCents,
        period: row.period,
        boughtOn: row.boughtOn,
        splitPeriods: line.splitPeriods,
        role,
        method: card?.kind ?? null,
        cardId: row.cardId,
        lenderId: card?.kind === 'credit' ? card.lenderId : null,
        // Only the charging is on the utility bill. Anything else bought there is paid as usual.
        isHomeCharging: place.isHomeCharger && role === 'charging',
      }
    })
  })
}

function limitsOf(db: Reader, householdId: string, month: string) {
  const roles = db.select().from(budgetCategory).where(and(eq(budgetCategory.householdId, householdId), isNull(budgetCategory.removedAt))).all()
  const halves = (role: Role) => {
    const category = roles.find((c) => c.role === role)
    return [1, 2].map((half) => (category ? budgetFor(db, householdId, category.id, `${month}-${half}`) : null)) as [number | null, number | null]
  }
  return { grocery: halves('grocery'), leisure: halves('leisure'), pet: halves('pet') }
}

/** What the forecast of a started month is worked out from. Null before it is started. */
export function inputFor(db: Reader, householdId: string, month: string) {
  const plan = monthOf(db, householdId, month)
  if (!plan) return null
  const rows = rowsOf(db, householdId, month)
  const lines = spendLines(db, householdId)
  const advanceCard = plan.advanceCardId ? findRow(db, householdId, 'paymentCard', plan.advanceCardId) : undefined
  const input: ForecastInput = {
    month,
    rows: rows.map((r): PlanRow => ({ id: r.id, half: r.half as 1 | 2, kind: r.kind, name: r.name, day: r.day, cents: r.cents, increaseCents: r.increaseCents })),
    limits: limitsOf(db, householdId, month),
    lines,
    advanceCardId: plan.advanceCardId,
    // Never a guess: with no credit card for advances, any overage has no lender until a person chooses one.
    advanceLenderId: advanceCard?.kind === 'credit' ? advanceCard.lenderId : null,
    split: plan.split,
    debtSplit: plan.debtSplit,
    overageReductionCents: plan.overageReductionCents,
    redemptions: plan.redemptions,
    investmentCents: plan.investmentCents,
    openings: { ...plan.openings, pool: plan.openings.pool ?? null },
    goalCents: plan.goalCents,
    lowCents: plan.lowCents,
  }
  return { plan, rows, lines, input, setupIssues: setupIssuesOf(db, householdId, plan) }
}

/** A started month's figures, worked out from its rows and today's confirmed receipts. Null before it is started. */
export function forecastFor(db: Reader, householdId: string, month: string) {
  const found = inputFor(db, householdId, month)
  if (!found) return null
  const { plan, rows, lines, setupIssues } = found
  const result = forecast(found.input)
  const titles = new Map(lines.map((l) => [l.receiptId, l.title]))
  const incomplete = result.incompleteReceiptIds.map((receiptId) => ({ receiptId, title: titles.get(receiptId)! }))
  return { plan, rows, forecast: result, incomplete, setupIssues, isFinal: incomplete.length === 0 && setupIssues.length === 0 }
}

/** A plan line as it is saved. Saving it and previewing it in a chat follow the same rules. */
export function planLine<T extends { kind: RowKind; cents: number; increaseCents: number }>(row: T, before?: { kind: RowKind }): T {
  if (before?.kind === 'return' || row.kind === 'return') throw new RuleError('bad-input', 'Money back from savings is only recorded once it is moved. Remove it instead.')
  if (row.cents < 0 && row.kind !== 'correction') throw new RuleError('bad-input', 'Only a bank correction can be below zero.')
  return { ...row, increaseCents: row.kind === 'income' ? row.increaseCents : 0 }
}
