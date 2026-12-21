import { schema } from '@planner/database'
import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { isSame, lastChange, RuleError, type Change, type Entity, type Row } from '../change'
import { id } from '../inputs'
import { liveMarks, undoMarks } from '../marks'
import { peopleOf } from '../trips'
import { mutation } from '../runner'
import { relabelLines } from './receipts'
import { bumpMonth } from './budget'
import { refreshItemStock, refreshReceiptStock, undoStock } from '../stock'

const { changeLog, mutationLog, databaseInfo } = schema

/** Changes whose whole effect is in rows and marks, so taking them back is safe. */
const CAN_UNDO = new Set([
  'tickItem', 'clearItem', 'skipItem', 'addItem', 'updateItem', 'swapItem', 'removeItem', 'answerCheck', 'addFoods',
  'planDinner', 'planRecipes', 'planEatingOut', 'clearDay', 'setDayServings', 'removeDinner', 'removeUsual',
  'setReceiptCategory', 'updateReceiptLine', 'removeReceipt', 'removeReading', 'removePreferredItem', 'removeStore', 'removeCard', 'removeBudget', 'setPantryStock',
  'saveBudgetRow', 'removeBudgetRow', 'confirmBudgetRow',
])

const nameOf = (change: Change, userId: string) => peopleOf(change.db, change.householdId).find((p) => p.userId === userId)?.name ?? 'Someone'

function refresh(change: Change, touched: Set<string>) {
  for (const key of touched) {
    const [entity, entityId] = key.split('|') as [Entity, string]
    if (entity === 'tripItem') refreshItemStock(change, entityId)
    if (entity === 'receiptLine') refreshReceiptStock(change, (change.need('receiptLine', entityId) as Row<'receiptLine'>).receiptId)
    if (entity === 'receipt') refreshReceiptStock(change, entityId)
    if (entity === 'budgetRow') bumpMonth(change, (change.need('budgetRow', entityId) as Row<'budgetRow'>).month)
  }
}

export const undoMutations = {
  undo: mutation({
    area: 'undo',
    isOffline: true,
    input: z.object({ mutationId: id }),
    run(change, { mutationId }) {
      const { db, householdId, actor } = change
      const target = db.select().from(mutationLog).where(and(eq(mutationLog.householdId, householdId), eq(mutationLog.id, mutationId))).get()
      if (!target || !target.isOk) throw new RuleError('nothing-to-undo', 'There is nothing to undo.')
      if (target.userId !== actor.userId) throw new RuleError('not-yours', 'You can only undo your own changes.')
      if (target.undoneBy) return { changedBy: null }
      if (!CAN_UNDO.has(target.name)) throw new RuleError('cannot-undo', 'This change cannot be undone here.')
      const info = db.select().from(databaseInfo).get()
      if (info?.recipesMovedAt && target.at < info.recipesMovedAt) throw new RuleError('cannot-undo', 'Changed before recipes moved, so it can’t be undone.')
      const isBreakfastChange = target.name === 'saveUsual' || target.name === 'removeUsual'
      if (isBreakfastChange && info?.breakfastsMovedAt && target.at < info.breakfastsMovedAt) throw new RuleError('cannot-undo', 'Changed before breakfasts moved, so it can’t be undone.')

      if (target.name === 'setPantryStock') {
        undoStock(change, mutationId)
        db.update(mutationLog).set({ undoneBy: change.mutationId }).where(and(eq(mutationLog.householdId, householdId), eq(mutationLog.id, mutationId))).run()
        return { changedBy: null }
      }

      const marks = undoMarks(change, target)
      let changedBy = marks?.changedBy ?? null

      const changes = db.select().from(changeLog).where(and(eq(changeLog.householdId, householdId), eq(changeLog.mutationId, mutationId))).orderBy(desc(changeLog.seq)).all()
      const touched = new Set<string>()
      for (const c of changes) {
        const entity = c.entity as Entity
        // A purchase can bring back a deleted trip. Others may be using it by now, so it stays.
        if (entity === 'trip') continue
        if (c.field === '*') {
          // Taking back a new item that someone else has since ticked or edited would lose their change.
          const later = db.select().from(changeLog).where(and(eq(changeLog.householdId, householdId), eq(changeLog.entity, c.entity), eq(changeLog.entityId, c.entityId))).orderBy(desc(changeLog.seq)).all().find((l) => l.userId !== actor.userId)
          const marker = entity === 'tripItem' ? (liveMarks(db, householdId, (c.after as Row<'tripItem'>).tripId).get(c.entityId) ?? []).find((m) => m.userId !== actor.userId) : undefined
          if (later ?? marker) changedBy = (later ?? marker)!.userId
          else change.update(entity, c.entityId, { removedAt: change.now } as never)
        } else {
          const last = lastChange(db, householdId, c.entity, c.entityId, c.field)
          const now = (change.need(entity, c.entityId) as Record<string, unknown>)[c.field]
          if (last?.mutationId === mutationId && isSame(now, c.after)) change.update(entity, c.entityId, { [c.field]: c.before } as never)
          else if (last && last.mutationId !== mutationId && last.userId !== actor.userId) changedBy = last.userId
        }
        touched.add(`${entity}|${c.entityId}`)
      }
      if (marks) {
        touched.add(`tripItem|${marks.itemId}`)
        relabelLines(change, change.need('tripItem', marks.itemId).tripId)
      }
      db.update(mutationLog).set({ undoneBy: change.mutationId }).where(and(eq(mutationLog.householdId, householdId), eq(mutationLog.id, mutationId))).run()
      refresh(change, touched)
      return { changedBy: changedBy ? nameOf(change, changedBy) : null }
    },
  }),

  /** Puts my value on a list item back after someone replaced it. Refused if it has changed again since. Nothing else can go back this way, as it would skip that change's own rules. */
  restoreValue: mutation({
    area: 'undo',
    input: z.object({ seq: z.int() }),
    run(change, { seq }) {
      const c = change.db.select().from(changeLog).where(and(eq(changeLog.householdId, change.householdId), eq(changeLog.seq, seq))).get()
      if (!c || c.field === '*' || c.entity !== 'tripItem') throw new RuleError('nothing-to-undo', 'There is nothing to undo.')
      const last = lastChange(change.db, change.householdId, c.entity, c.entityId, c.field)!
      if (last.seq !== seq) throw new RuleError('changed-since', `${nameOf(change, last.userId)} has changed it since.`)
      change.update(c.entity as Entity, c.entityId, { [c.field]: c.before } as never)
      refresh(change, new Set([`${c.entity}|${c.entityId}`]))
    },
  }),
}
