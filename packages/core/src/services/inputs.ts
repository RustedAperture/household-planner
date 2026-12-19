import { z } from 'zod'
import { isDay, isPeriodKey } from '../domain'

export const id = z.uuid()
export const day = z.string().refine(isDay, 'Use a real date, written YYYY-MM-DD.')
export const periodKey = z.string().refine(isPeriodKey, 'Use a pay period such as 2026-12-1.')
export const month = z.string().refine((text) => isPeriodKey(`${text}-1`), 'Use a month such as 2026-12.')
export const name = z.string().trim().min(1).max(120)
export const note = z.string().trim().max(4000)
export const cents = z.int().min(0).max(100_000_00)
export const signedCents = z.int().min(-100_000_00).max(100_000_00)
export const amount = z.number().positive().max(100_000).nullable()
export const unit = z.string().trim().max(40)
export const servings = z.number().min(0.5).max(50)
export const department = z.string().trim().min(1).max(40)
export const tags = z.array(z.string().trim().min(1).max(40)).max(12)
export const webAddress = z.union([z.literal(''), z.url({ protocol: /^https?$/ }).max(2000)])
export const prepAhead = z
  .discriminatedUnion('kind', [z.object({ kind: z.literal('overnight') }), z.object({ kind: z.literal('hours'), hours: z.number().gt(1).max(72).multipleOf(0.5) })])
  .nullable()

/** Allocation shares use hundredths of a percent. The goal slider uses whole percentages. */
export const percent = z.int().min(0).max(10000)
export const budgetSplit = z.object({
  savings: percent,
  travel: percent,
  debt: percent,
  targetPercent: z.int().min(0).max(100).multipleOf(10).optional(),
})
