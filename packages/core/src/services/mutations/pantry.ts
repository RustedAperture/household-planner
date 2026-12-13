import { z } from 'zod'
import { DEPARTMENTS, foodKey, guessDepartment, PLACES } from '../../domain'
import { RuleError, type Change } from '../change'
import { id, name, note } from '../inputs'
import { mutation } from '../runner'
import { followBatch } from '../sauces'
import { countMovement, levelMovement, pantryItemFor, refreshPantryItem, setMovement } from '../stock'

const left = z.int().min(0).max(99)
const level = z.enum(['in', 'low', 'out'])

function setStock(change: Change, itemId: string, input: { dinnersLeft?: number; level?: 'in' | 'low' | 'out' }) {
  const isCounted = change.need('pantryItem', itemId).trackBy === 'dinners'
  if (isCounted ? input.dinnersLeft === undefined : input.level === undefined) {
    throw new RuleError('bad-input', isCounted ? 'This item is counted in dinners.' : 'This item is in stock, low or out.')
  }
  setMovement(change, (isCounted ? countMovement : levelMovement)(change.mutationId), {
    pantryItemId: itemId,
    kind: isCounted ? 'counted' : 'level',
    amount: input.dinnersLeft ?? 0,
    level: isCounted ? null : input.level,
    at: change.now,
  })
  followBatch(change, itemId)
}

export const pantryMutations = {
  addPantryItem: mutation({
    area: 'pantry',
    input: z.object({ name, place: z.enum(PLACES).optional(), trackBy: z.enum(['dinners', 'level']).optional(), dinnersLeft: left.optional(), level: level.optional(), department: z.enum(DEPARTMENTS).optional() }),
    run(change, input) {
      const item = pantryItemFor(change, input.name, input.department ?? guessDepartment(input.name))
      change.update('pantryItem', item.id, { place: input.place, trackBy: input.trackBy, isUseSoon: false })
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
    run(change, { pantryItemId, ...patch }) {
      const item = change.need('pantryItem', pantryItemId)
      change.update('pantryItem', pantryItemId, { ...patch, ...(patch.name && { foodKeys: [...new Set([...item.foodKeys, foodKey(patch.name)])] }) })
      refreshPantryItem(change, pantryItemId)
    },
  }),

  removePantryItem: mutation({
    area: 'pantry',
    input: z.object({ pantryItemId: id }),
    run(change, { pantryItemId }) {
      change.need('pantryItem', pantryItemId)
      change.update('pantryItem', pantryItemId, { removedAt: change.now })
      followBatch(change, pantryItemId)
    },
  }),
}
