import { z } from 'zod'
import { DEPARTMENTS, foodKey, guessDepartment, PLACES } from '../../domain'
import { RuleError, type Change } from '../change'
import { id, name, note } from '../inputs'
import { mutation } from '../runner'
import { householdOf } from '../periods'
import { countMovement, levelMovement, pantryItemFor, refreshPantryItem, setMovement } from '../stock'

const left = z.number().min(0).max(99)
const level = z.enum(['in', 'low', 'out'])

/** Only a batch counts part of a serving. Anything else is counted in whole dinners. */
export function refuseParts(item: { recipeId: string | null; mealSize: number | null }, dinnersLeft: number) {
  if (item.recipeId === null && !Number.isInteger(dinnersLeft * (item.mealSize ? 2 : 1))) throw new RuleError('bad-input', item.mealSize ? 'Count this in half-meals.' : 'Count this in whole dinners.')
}

function setStock(change: Change, itemId: string, input: { dinnersLeft?: number; level?: 'in' | 'low' | 'out' }) {
  const item = change.need('pantryItem', itemId)
  const isCounted = item.trackBy === 'dinners'
  if (isCounted ? input.dinnersLeft === undefined : input.level === undefined) {
    throw new RuleError('bad-input', isCounted ? 'This item is counted in dinners.' : 'This item is in stock, low or out.')
  }
  if (input.dinnersLeft !== undefined) refuseParts(item, input.dinnersLeft)
  setMovement(change, (isCounted ? countMovement : levelMovement)(change.mutationId), {
    pantryItemId: itemId,
    kind: isCounted ? 'counted' : 'level',
    amount: input.dinnersLeft ?? 0,
    level: isCounted ? null : input.level,
    at: change.now,
  })
}

export const pantryMutations = {
  confirmBatch: mutation({
    area: 'pantry',
    input: z.object({ pantryItemId: id, expectedPortions: z.number().nonnegative(), size: z.int().positive().max(50), meals: z.number().min(0).max(99).multipleOf(0.5) }),
    run(change, { pantryItemId, expectedPortions, size, meals }) {
      const item = change.need('pantryItem', pantryItemId)
      const home = householdOf(change.db, change.householdId)
      if (!item.recipeId || item.removedAt !== null || item.trackBy !== 'dinners' || item.mealSize !== null || item.dinnersLeft !== expectedPortions || home.usualServings !== size) {
        throw new RuleError('changed-since', 'The batch or household size changed. Review the new estimate.')
      }
      change.update('pantryItem', item.id, { mealSize: size })
      setMovement(change, countMovement(change.mutationId), { pantryItemId, kind: 'counted', amount: meals * size, at: change.now })
    },
  }),
  addPantryItem: mutation({
    area: 'pantry',
    input: z.object({ name, place: z.enum(PLACES).optional(), trackBy: z.enum(['dinners', 'level']).optional(), dinnersLeft: left.optional(), level: level.optional(), department: z.enum(DEPARTMENTS).optional() }),
    run(change, input) {
      const item = pantryItemFor(change, input.name, input.department ?? guessDepartment(input.name))
      change.update('pantryItem', item.id, { place: input.place, trackBy: input.trackBy, useSoonSince: null })
      const isCounted = change.need('pantryItem', item.id).trackBy === 'dinners'
      setStock(change, item.id, isCounted ? { dinnersLeft: input.dinnersLeft ?? 1 } : { level: input.level ?? 'in' })
      return { pantryItemId: item.id }
    },
  }),

  setPantryStock: mutation({
    area: 'pantry',
    input: z.object({ pantryItemId: id, dinnersLeft: left.optional(), level: level.optional() }),
    run(change, { pantryItemId, ...stock }) {
      setStock(change, pantryItemId, stock)
    },
  }),

  updatePantryItem: mutation({
    area: 'pantry',
    input: z.object({ pantryItemId: id, name: name.optional(), place: z.enum(PLACES).optional(), trackBy: z.enum(['dinners', 'level']).optional(), isUseSoon: z.boolean().optional(), note: note.optional() }),
    run(change, { pantryItemId, isUseSoon, ...patch }) {
      const item = change.need('pantryItem', pantryItemId)
      change.update('pantryItem', pantryItemId, { ...patch, ...(isUseSoon !== undefined && { useSoonSince: isUseSoon ? change.now : null }), ...(patch.name && { foodKeys: [...new Set([...item.foodKeys, foodKey(patch.name)])] }) })
      refreshPantryItem(change, pantryItemId)
    },
  }),

  removePantryItem: mutation({
    area: 'pantry',
    input: z.object({ pantryItemId: id }),
    run(change, { pantryItemId }) {
      change.need('pantryItem', pantryItemId)
      change.update('pantryItem', pantryItemId, { removedAt: change.now })
    },
  }),
}
