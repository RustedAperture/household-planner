import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { forecast, type DebtWeight, type ForecastInput, type PlanRow, type Split } from '../domain'
import { RuleError, type Reader } from './change'
import { inputFor, planLine, splitProblem } from './forecast'
import { budgetSplit, cents, id, month, name, percent, signedCents } from './inputs'


/** A change someone is thinking about. Nothing here is saved. */
export const previewInput = z.object({
  month,
  rows: z
    .array(
      z.object({
        rowId: id.optional().describe('Leave out to add a line.'),
        half: z.union([z.literal(1), z.literal(2)]).optional(),
        kind: z.enum(['income', 'reimbursement', 'bill', 'saving', 'aside', 'fromPool', 'correction']).optional(),
        name: name.optional(),
        day: z.int().min(1).max(31).optional(),
        cents: signedCents.optional(),
        increaseCents: cents.optional().describe('A temporary increase on top of usual pay. Only income has one.'),
        isRemoved: z.boolean().optional(),
      }),
    )
    .max(40)
    .default([]),
  split: budgetSplit.optional(),
  debtSplit: z.array(z.object({ lenderId: id, weight: percent })).max(20).optional(),
  overageReductionCents: cents.optional(),
})

const FIELDS = ['half', 'kind', 'name', 'day', 'cents', 'increaseCents'] as const
const fieldsOf = (row: PlanRow, fields: readonly (typeof FIELDS)[number][] = FIELDS) => Object.fromEntries(fields.map((f) => [f, row[f]]))
const percentText = (weight: number) => `${weight / 100}%`
const splitText = (s: Split) => s.targetPercent !== undefined
  ? `Maintain ${s.targetPercent}% of goal, ${percentText(s.travel)} travel`
  : [s.savings, s.travel, s.debt].map(percentText).join(' / ')

/** The figures before and after a proposed change, worked out the same way as the month itself and refused by the same rules as saving it. */
export function previewChange(db: Reader, householdId: string, input: z.output<typeof previewInput>) {
  const found = inputFor(db, householdId, input.month)
  if (!found) throw new RuleError('not-started', 'This month has no plan yet. A person starts it in the app.')
  const before = found.input
  const names = new Map(db.select().from(schema.lender).where(eq(schema.lender.householdId, householdId)).all().map((l) => [l.id, l.name]))
  const debtText = (debtSplit: readonly DebtWeight[]) => debtSplit.map((d) => `${names.get(d.lenderId) ?? 'A removed lender'} ${percentText(d.weight)}`).join(' / ')
  const changes: { what: string; before: unknown; after: unknown }[] = []
  let rows: PlanRow[] = [...before.rows]
  for (const edit of input.rows) {
    const old = rows.find((r) => r.id === edit.rowId)
    if (edit.rowId && !old) throw new RuleError('not-found', 'That line is not in this month.')
    if (old && edit.isRemoved) {
      rows = rows.filter((r) => r !== old)
      changes.push({ what: old.name, before: fieldsOf(old), after: null })
      continue
    }
    if (old) {
      const given = Object.fromEntries(Object.entries(edit).filter(([key, value]) => value !== undefined && key !== 'rowId' && key !== 'isRemoved'))
      const next = planLine({ ...old, ...given } as PlanRow, old)
      const changed = FIELDS.filter((f) => next[f] !== old[f])
      rows = rows.map((r) => (r === old ? next : r))
      if (changed.length > 0) changes.push({ what: old.name, before: fieldsOf(old, changed), after: fieldsOf(next, changed) })
      continue
    }
    if (!edit.half || !edit.kind || !edit.name || !edit.day || edit.cents === undefined) throw new RuleError('bad-input', 'A new line needs a half, kind, name, day and amount.')
    const added = planLine({ id: randomUUID(), half: edit.half, kind: edit.kind, name: edit.name, day: edit.day, cents: edit.cents, increaseCents: edit.increaseCents ?? 0 })
    rows.push(added)
    changes.push({ what: added.name, before: null, after: fieldsOf(added) })
  }
  const split = input.split ?? before.split
  const debtSplit = input.debtSplit ?? before.debtSplit
  if (input.split || input.debtSplit) {
    const problem = splitProblem(db, householdId, split, debtSplit)
    if (problem) throw new RuleError('bad-split', problem)
  }
  if (input.split) changes.push({ what: 'Savings, travel and debt', before: splitText(before.split), after: splitText(input.split) })
  if (input.debtSplit) changes.push({ what: 'Extra debt payments by lender', before: debtText(before.debtSplit), after: debtText(input.debtSplit) })
  if (input.overageReductionCents !== undefined) changes.push({ what: 'Overage reduction', before: before.overageReductionCents, after: input.overageReductionCents })

  const after: ForecastInput = { ...before, rows, split, debtSplit, overageReductionCents: input.overageReductionCents ?? before.overageReductionCents }
  const [was, will] = [forecast(before), forecast(after)]
  const lenderIds = [...new Set([...was.lenders, ...will.lenders].map((l) => l.lenderId))]
  const pair = (a: number, b: number) => ({ before: a, after: b })
  // A valid new split mends a split the set-up flagged; nothing in a preview mends the rest.
  const setupIssues = found.setupIssues.filter((issue) => issue !== 'debt-split' || !(input.split || input.debtSplit))
  return {
    month: input.month,
    changes,
    totals: {
      available: pair(was.availableCents, will.availableCents),
      gap: pair(was.gapCents, will.gapCents),
      savings: pair(was.allocation.savings, will.allocation.savings),
      travel: pair(was.allocation.travel, will.allocation.travel),
      netSavings: pair(was.savings.netCents, will.savings.netCents),
      lenders: lenderIds.map((lenderId) => ({ lenderId, name: names.get(lenderId) ?? 'A removed lender', ...pair(was.lenders.find((l) => l.lenderId === lenderId)?.totalCents ?? 0, will.lenders.find((l) => l.lenderId === lenderId)?.totalCents ?? 0) })),
    },
    /** False when receipts lack how they were paid or the month's set-up is unfinished, so the totals may still change. */
    isFinal: will.incompleteReceiptIds.length === 0 && setupIssues.length === 0,
    setupIssues,
  }
}
