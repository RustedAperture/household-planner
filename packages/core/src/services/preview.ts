import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { forecast, type ForecastInput, type PlanRow, type Split } from '../domain'
import { RuleError, type Reader } from './change'
import { inputFor } from './forecast'
import { cents, id, month, name, signedCents } from './inputs'

const percent = z.int().min(0).max(10000)

/** A change someone is thinking about. Nothing here is saved. */
export const previewInput = z.object({
  month,
  rows: z
    .array(
      z.object({
        rowId: id.optional().describe('Leave out to add a line.'),
        half: z.union([z.literal(1), z.literal(2)]).optional(),
        kind: z.enum(['income', 'reimbursement', 'bill', 'saving', 'correction']).optional(),
        name: name.optional(),
        day: z.int().min(1).max(31).optional(),
        cents: signedCents.optional(),
        increaseCents: cents.optional(),
        isRemoved: z.boolean().optional(),
      }),
    )
    .max(40)
    .default([]),
  split: z.object({ savings: percent, travel: percent, debt: percent }).optional(),
  debtSplit: z.array(z.object({ lenderId: id, weight: percent })).max(20).optional(),
  overageReductionCents: cents.optional(),
})

const splitText = (s: Split) => [s.savings, s.travel, s.debt].map((p) => `${p / 100}%`).join(' / ')

/** The figures before and after a proposed change, worked out the same way as the month itself. */
export function previewChange(db: Reader, householdId: string, input: z.output<typeof previewInput>) {
  const found = inputFor(db, householdId, input.month)
  if (!found) throw new RuleError('not-started', 'This month has no plan yet. A person starts it in the app.')
  const before = found.input
  const changes: { what: string; before: unknown; after: unknown }[] = []
  let rows: PlanRow[] = [...before.rows]
  for (const edit of input.rows) {
    const old = rows.find((r) => r.id === edit.rowId)
    if (edit.rowId && !old) throw new RuleError('not-found', 'That line is not in this month.')
    if (old && edit.isRemoved) {
      rows = rows.filter((r) => r !== old)
      changes.push({ what: old.name, before: old.cents, after: null })
      continue
    }
    if (old) {
      const next = { ...old, ...Object.fromEntries(Object.entries(edit).filter(([key, value]) => value !== undefined && key !== 'rowId' && key !== 'isRemoved')) } as PlanRow
      rows = rows.map((r) => (r === old ? next : r))
      changes.push({ what: old.name, before: old.cents, after: next.cents })
      continue
    }
    if (!edit.half || !edit.kind || !edit.name || !edit.day || edit.cents === undefined) throw new RuleError('bad-input', 'A new line needs a half, kind, name, day and amount.')
    rows.push({ id: randomUUID(), half: edit.half, kind: edit.kind, name: edit.name, day: edit.day, cents: edit.cents, increaseCents: edit.increaseCents ?? 0 })
    changes.push({ what: edit.name, before: null, after: edit.cents })
  }
  if (input.split) changes.push({ what: 'Savings, travel and debt', before: splitText(before.split), after: splitText(input.split) })
  if (input.debtSplit) changes.push({ what: 'Extra debt payments by lender', before: before.debtSplit, after: input.debtSplit })
  if (input.overageReductionCents !== undefined) changes.push({ what: 'Overage reduction', before: before.overageReductionCents, after: input.overageReductionCents })

  const after: ForecastInput = { ...before, rows, split: input.split ?? before.split, debtSplit: input.debtSplit ?? before.debtSplit, overageReductionCents: input.overageReductionCents ?? before.overageReductionCents }
  const [was, will] = [forecast(before), forecast(after)]
  const names = new Map(db.select().from(schema.lender).where(eq(schema.lender.householdId, householdId)).all().map((l) => [l.id, l.name]))
  const lenderIds = [...new Set([...was.lenders, ...will.lenders].map((l) => l.lenderId))]
  const pair = (a: number, b: number) => ({ before: a, after: b })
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
  }
}
