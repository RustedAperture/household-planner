import { schema } from '@planner/database'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { forecast, monthDay, type ForecastInput, type PlanRow, type Role, type SpendLine } from '../domain'
import { findRow, type Reader } from './change'
import { receiptsWhere } from './budget'
import { budgetFor } from './periods'
import { costedLines } from './receipts'

const { budgetCategory, budgetRow, paymentCard, store } = schema

export const monthOf = (db: Reader, householdId: string, month: string) => findRow(db, householdId, 'budgetMonth', month)

export const rowsOf = (db: Reader, householdId: string, month: string) =>
  db.select().from(budgetRow).where(and(eq(budgetRow.householdId, householdId), eq(budgetRow.month, month), isNull(budgetRow.removedAt))).orderBy(asc(budgetRow.half), asc(budgetRow.day), asc(budgetRow.position)).all()

/** Every confirmed line with what decides where its money goes. The receipts are read as they are now, never copied. */
export function spendLines(db: Reader, householdId: string): (SpendLine & { title: string })[] {
  const categories = new Map(db.select().from(budgetCategory).where(eq(budgetCategory.householdId, householdId)).all().map((c) => [c.id, c]))
  const cards = new Map(db.select().from(paymentCard).where(eq(paymentCard.householdId, householdId)).all().map((c) => [c.id, c]))
  const stores = new Map(db.select().from(store).where(eq(store.householdId, householdId)).all().map((s) => [s.id, s]))
  return receiptsWhere(db, householdId, 'confirmed').flatMap((row) => {
    const card = row.cardId ? cards.get(row.cardId) : undefined
    const place = stores.get(row.storeId)!
    return costedLines(db, row).map((line) => ({
      receiptId: row.id,
      title: `${place.name}, ${monthDay(row.boughtOn)}`,
      cents: line.cost.totalCents,
      period: row.period,
      boughtOn: row.boughtOn,
      splitPeriods: line.splitPeriods,
      role: (categories.get(line.categoryId ?? row.categoryId)?.role ?? null) as Role | null,
      method: card?.kind ?? null,
      cardId: row.cardId,
      lenderId: card?.kind === 'credit' ? card.lenderId : null,
      isHomeCharging: place.isHomeCharger,
    }))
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
    advanceLenderId: advanceCard?.lenderId ?? null,
    split: plan.split,
    debtSplit: plan.debtSplit,
    overageReductionCents: plan.overageReductionCents,
    investmentCents: plan.investmentCents,
    openings: plan.openings,
    goalCents: plan.goalCents,
    lowCents: plan.lowCents,
  }
  return { plan, rows, lines, input }
}

/** A started month's figures, worked out from its rows and today's confirmed receipts. Null before it is started. */
export function forecastFor(db: Reader, householdId: string, month: string) {
  const found = inputFor(db, householdId, month)
  if (!found) return null
  const { plan, rows, lines } = found
  const result = forecast(found.input)
  const titles = new Map(lines.map((l) => [l.receiptId, l.title]))
  return { plan, rows, forecast: result, incomplete: result.incompleteReceiptIds.map((receiptId) => ({ receiptId, title: titles.get(receiptId)! })) }
}
