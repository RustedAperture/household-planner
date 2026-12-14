import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { addAmounts, foodKey, guessDepartment, normalUnit, statusOf, usualStart } from '../../domain'
import { RuleError, type Change, type Reader } from '../change'
import { amount, cents, day, department, id, name, unit } from '../inputs'
import { checkDepartment } from '../departments'
import { foodsOf, tripItems } from '../items'
import { changeMarks, keepTrip, liveMarks } from '../marks'
import { loadPeriods, today } from '../periods'
import { mutation } from '../runner'
import { notOnReceiptKey, pantryItemFor, refreshItemStock, setMovement } from '../stock'
import { bump, relabelLines } from './receipts'
import { askKey, compareList, knownDetails, needsOf, nextTrip, planTrip, remakeList, setNeeds, tripsOf } from '../trips'

const { trip, tripItem, receipt, receiptLine, tripItemNeed, payPeriodStart } = schema

const tripDates = { shopOn: day, firstDinner: day, lastDinner: day }

function checkDates(input: { firstDinner: string; lastDinner: string }) {
  if (input.lastDinner < input.firstDinner) throw new RuleError('bad-dates', 'The last dinner is before the first one.')
}

/** Whether changing a start from one day to the other would put a receipt in another pay period. */
function wouldMoveReceipt({ db, householdId }: Change, a: string, b: string) {
  const [from, to] = a < b ? [a, b] : [b, a]
  return db.select({ boughtOn: receipt.boughtOn }).from(receipt).where(and(eq(receipt.householdId, householdId), isNull(receipt.removedAt), eq(receipt.isPeriodChosen, false))).all().some((r) => from <= r.boughtOn && r.boughtOn < to)
}

/** A trip close to a usual start date becomes the start of that pay period, unless that would move a receipt. */
function movePeriodToTrip(change: Change, shopOn: string) {
  const { db, householdId } = change
  if (!change.need('household', householdId).isPeriodMovedByTrip) return
  const periods = loadPeriods(db, householdId)
  const key = periods.movedByTrip(shopOn)
  if (!key) return
  const start = periods.startOf(key)
  // The first trip near a date wins, also when it was already on that date and so moved nothing.
  const isTaken = db.select({ id: trip.id }).from(trip).where(and(eq(trip.householdId, householdId), eq(trip.shopOn, start), isNull(trip.removedAt))).get()
  if (!isTaken && !wouldMoveReceipt(change, start, shopOn)) change.insert('payPeriodStart', { id: key, startsOn: shopOn, source: 'trip' })
}

/** A pay period that started on this trip's day goes back to its usual start when the trip moves or is deleted. */
function releasePeriod(change: Change, shopOn: string) {
  const { db, householdId } = change
  const start = db.select().from(payPeriodStart).where(and(eq(payPeriodStart.householdId, householdId), eq(payPeriodStart.startsOn, shopOn), eq(payPeriodStart.source, 'trip'))).get()
  const isDayShared = db.select({ id: trip.id }).from(trip).where(and(eq(trip.householdId, householdId), eq(trip.shopOn, shopOn), isNull(trip.removedAt))).get()
  if (!start || isDayShared) return
  const home = change.need('household', householdId)
  const usual = usualStart(start.id, { firstDay: home.firstPeriodDay, secondDay: home.secondPeriodDay })
  if (loadPeriods(db, householdId).canStartOn(start.id, usual) && !wouldMoveReceipt(change, usual, shopOn)) {
    db.delete(payPeriodStart).where(and(eq(payPeriodStart.householdId, householdId), eq(payPeriodStart.id, start.id))).run()
  }
}

function refuseSameDay({ db, householdId }: Change, shopOn: string, tripId?: string) {
  const same = db.select().from(trip).where(and(eq(trip.householdId, householdId), eq(trip.shopOn, shopOn), isNull(trip.removedAt))).all().find((t) => t.id !== tripId)
  if (same) throw new RuleError('trip-exists', 'There is already a trip on that day.', { tripId: same.id })
}

function openTrip(change: Change, tripId: string) {
  const row = change.need('trip', tripId)
  if (row.removedAt !== null) throw new RuleError('not-found', 'That trip is no longer here.')
  return row
}

const lastPosition = (db: Reader, householdId: string, tripId: string) => Math.max(0, ...tripItems(db, householdId, tripId).map((i) => i.position))

/** The same food on the other open lists moves too, so the household's last choice is the one a new item finds. */
function moveSameFood(change: Change, itemId: string, department: string) {
  const { db, householdId } = change
  const { foodKey } = change.need('tripItem', itemId)
  for (const open of tripsOf(db, householdId).filter((t) => t.doneAt === null)) {
    for (const other of tripItems(db, householdId, open.id).filter((i) => i.foodKey === foodKey && i.department !== department)) {
      change.update('tripItem', other.id, { department })
      refreshItemStock(change, other.id)
    }
  }
}

const markMutation = (kind: 'tickItem' | 'clearItem' | 'skipItem') =>
  mutation({
    area: 'shopping',
    isOffline: true,
    input: z.object({ itemId: id, seen: z.array(id).max(50) }),
    run(change, { itemId, seen }) {
      const target = changeMarks(change, kind, itemId, seen)
      // "Not bought" was about that tick. Another one is asked about again.
      const answerId = `${change.need('tripItem', target).tripId}:${notOnReceiptKey(target)}`
      if (kind !== 'tickItem' && change.find('checkAnswer', answerId)) change.update('checkAnswer', answerId, { removedAt: change.now })
      refreshItemStock(change, target)
      relabelLines(change, change.need('tripItem', itemId).tripId)
    },
  })

function putOnList(change: Change, tripId: string, foods: readonly string[]): string[] {
  const { db, householdId } = change
  const onList = new Set(tripItems(db, householdId, tripId).filter((i) => i.removedAt === null).map((i) => i.foodKey))
  let position = lastPosition(db, householdId, tripId)
  const added: string[] = []
  for (const food of foods) {
    const key = foodKey(food)
    if (!key || onList.has(key)) continue
    onList.add(key)
    change.insert('tripItem', { id: randomUUID(), tripId, name: food, foodKey: key, covers: 0, addedBy: change.actor.userId, createdAt: change.at, position: ++position, ...knownDetails(db, householdId, key, food, { amount: null, unit: '' }) })
    added.push(food)
  }
  return added
}

export const shoppingMutations = {
  createTrip: mutation({
    area: 'shopping',
    input: z.object({ tripId: id, ...tripDates, foods: z.array(name).max(40).default([]) }),
    run(change, input) {
      checkDates(input)
      refuseSameDay(change, input.shopOn)
      change.insert('trip', { id: input.tripId, shopOn: input.shopOn, firstDinner: input.firstDinner, lastDinner: input.lastDinner, createdAt: change.now })
      movePeriodToTrip(change, input.shopOn)
      remakeList(change, change.need('trip', input.tripId))
      putOnList(change, input.tripId, input.foods)
      return { tripId: input.tripId }
    },
  }),

  updateTrip: mutation({
    area: 'shopping',
    input: z.object({ tripId: id, ...tripDates }),
    run(change, { tripId, ...dates }) {
      checkDates(dates)
      const before = openTrip(change, tripId)
      change.update('trip', tripId, dates)
      if (before.shopOn === dates.shopOn) return
      refuseSameDay(change, dates.shopOn, tripId)
      releasePeriod(change, before.shopOn)
      movePeriodToTrip(change, dates.shopOn)
    },
  }),

  remakeList: mutation({
    area: 'shopping',
    input: z.object({ tripId: id, keys: z.array(z.string().max(300)).min(1).max(200).describe('The "keys" of the changes to make, from the same look at the list') }),
    run(change, { tripId, keys }) {
      const done = remakeList(change, openTrip(change, tripId), (o) => keys.includes(o.key))
      if (done === 0) throw new RuleError('changed-since', 'The dinners changed again. Have another look.')
    },
  }),

  finishTrip: mutation({
    area: 'shopping',
    input: z.object({ tripId: id, isDone: z.boolean() }),
    run(change, { tripId, isDone }) {
      openTrip(change, tripId)
      change.update('trip', tripId, { doneAt: isDone ? change.now : null })
    },
  }),

  removeTrip: mutation({
    area: 'shopping',
    input: z.object({ tripId: id }),
    run(change, { tripId }) {
      const { shopOn } = openTrip(change, tripId)
      const { db, householdId } = change
      const isUsed =
        liveMarks(db, householdId, tripId).size > 0 ||
        db.select({ id: receipt.id }).from(receipt).where(and(eq(receipt.householdId, householdId), eq(receipt.tripId, tripId), isNull(receipt.removedAt))).get()
      if (isUsed) throw new RuleError('trip-used', 'This trip already has purchases or receipts, so it stays in your history.')
      change.update('trip', tripId, { removedAt: change.now })
      releasePeriod(change, shopOn)
    },
  }),

  addItem: mutation({
    area: 'shopping',
    isOffline: true,
    input: z.object({
      tripId: id,
      isForNextList: z.boolean().optional(),
      itemId: id,
      name,
      amount: amount.optional(),
      unit: unit.optional(),
      storeId: id.nullish(),
      department: department.optional(),
      quotedCents: cents.nullish(),
      priceSource: z.string().trim().max(200).optional(),
      /** Planned dinners that need it. */
      plannedIds: z.array(id).max(60).optional(),
    }),
    run(change, input) {
      const { db, householdId } = change
      const asked = change.need('trip', input.tripId)
      // It was typed for the next list, and the other person finished or deleted that trip before it arrived.
      const instead = input.isForNextList && (asked.doneAt !== null || asked.removedAt !== null) ? nextTrip(db, householdId, today(db, householdId, change.now)) : null
      const tripId = instead?.id ?? input.tripId
      keepTrip(change, tripId)
      openTrip(change, tripId)
      const food = foodKey(input.name)
      if (!food) throw new RuleError('bad-name', 'Give the item a name.')
      checkDepartment(db, householdId, input.department)
      const before = db.select({ department: tripItem.department }).from(tripItem).where(and(eq(tripItem.householdId, householdId), eq(tripItem.foodKey, food))).orderBy(desc(tripItem.createdAt)).get()
      const quantity = { amount: input.amount ?? null, unit: normalUnit(input.unit ?? '') }
      change.insert('tripItem', {
        id: input.itemId,
        tripId,
        name: input.name,
        foodKey: food,
        ...quantity,
        storeId: input.storeId ?? null,
        department: input.department ?? before?.department ?? guessDepartment(input.name),
        quotedCents: input.quotedCents ?? null,
        priceSource: input.priceSource ?? '',
        covers: new Set(input.plannedIds).size,
        addedBy: change.actor.userId,
        createdAt: change.at,
        position: lastPosition(db, householdId, tripId) + 1,
      })
      if (input.plannedIds?.length) setNeeds(change, input.itemId, { foodKey: food, needs: input.plannedIds.map((plannedId) => ({ plannedId, foodKey: food, amount: null, unit: '' })) })
      return { itemId: input.itemId }
    },
  }),

  /** Puts foods on a list with their last price and store. What is already on it stays as it is. */
  addFoods: mutation({
    area: 'shopping',
    input: z.object({ tripId: id, foods: z.array(name).min(1).max(40) }),
    run(change, { tripId, foods }) {
      if (openTrip(change, tripId).doneAt !== null) throw new RuleError('changed-since', 'Shopping is done on that list. Try again for the next one.')
      return { added: putOnList(change, tripId, foods) }
    },
  }),

  tickItem: markMutation('tickItem'),
  clearItem: markMutation('clearItem'),
  skipItem: markMutation('skipItem'),

  updateItem: mutation({
    area: 'shopping',
    input: z.object({
      itemId: id,
      name: name.optional(),
      amount: amount.optional(),
      unit: unit.optional(),
      storeId: id.nullable().optional(),
      department: department.optional(),
      quotedCents: cents.nullable().optional(),
      priceSource: z.string().trim().max(200).optional(),
      covers: z.int().min(0).max(60).optional(),
      isOptional: z.boolean().optional(),
    }),
    run(change, { itemId, ...patch }) {
      const item = change.need('tripItem', itemId)
      if (patch.storeId) change.need('store', patch.storeId)
      checkDepartment(change.db, change.householdId, patch.department)
      change.update('tripItem', itemId, {
        ...patch,
        ...(patch.unit !== undefined && { unit: normalUnit(patch.unit) }),
        ...(patch.name !== undefined && { foodKey: foodKey(patch.name) }),
        // A typed price is the person's own, so the old source would be wrong.
        ...(patch.quotedCents !== undefined && patch.quotedCents !== item.quotedCents && { priceSource: patch.priceSource ?? '' }),
      })
      refreshItemStock(change, itemId)
      if (patch.department !== undefined && patch.department !== item.department) moveSameFood(change, itemId, patch.department)
      if (patch.name !== undefined) relabelLines(change, item.tripId)
    },
  }),

  swapItem: mutation({
    area: 'shopping',
    input: z.object({ itemId: id, name, quotedCents: cents.nullish(), storeId: id.nullish() }),
    run(change, input) {
      const item = change.need('tripItem', input.itemId)
      change.update('tripItem', input.itemId, {
        name: input.name,
        foodKey: foodKey(input.name),
        swappedFrom: item.swappedFrom ?? item.name,
        quotedCents: input.quotedCents ?? null,
        priceSource: '',
        ...(input.storeId && { storeId: input.storeId }),
      })
      refreshItemStock(change, input.itemId)
      relabelLines(change, item.tripId)
    },
  }),

  removeItem: mutation({
    area: 'shopping',
    input: z.object({ itemId: id }),
    run(change, { itemId }) {
      const item = change.need('tripItem', itemId)
      const marks = liveMarks(change.db, change.householdId, item.tripId).get(itemId) ?? []
      if (statusOf(marks) === 'purchased') throw new RuleError('is-purchased', 'This is already in the cart. Untick it first.')
      // Taking off something no dinner needs is not a "no" to it, so it can come back with a later dinner.
      const { needed } = compareList(change.db, change.householdId, change.need('trip', item.tripId), change.now)
      change.update('tripItem', itemId, { removedAt: change.now, isTurnedDown: needed.some((n) => foodsOf(change.db, item).includes(n.foodKey)) })
    },
  }),

  mergeItems: mutation({
    area: 'shopping',
    input: z.object({ itemId: id, otherId: id }),
    run(change, { itemId, otherId }) {
      const { db, householdId } = change
      const [kept, other] = [change.need('tripItem', itemId), change.need('tripItem', otherId)]
      if (itemId === otherId || kept.tripId !== other.tripId) throw new RuleError('cannot-merge', 'These two cannot be merged.')
      if (kept.mergedInto || other.mergedInto) throw new RuleError('already-merged', 'Someone has already merged these.')
      const needs = needsOf(db, householdId, [otherId])
      // Two dinners that each need some add up. The same thing typed twice is still one thing.
      const total = needs.length > 0 && needsOf(db, householdId, [itemId]).length > 0 ? addAmounts(kept, other) : null
      // With only one of them in the cart, that is all that was bought. The list offers what is still missing.
      const marks = liveMarks(db, householdId, kept.tripId)
      const inCart = [kept, other].filter((i) => statusOf(marks.get(i.id) ?? []) === 'purchased')
      const bought = inCart.length === 1 ? inCart[0] : undefined
      for (const row of db.select().from(tripItem).where(and(eq(tripItem.householdId, householdId), eq(tripItem.mergedInto, otherId))).all()) change.update('tripItem', row.id, { mergedInto: itemId })
      change.update('tripItem', otherId, { mergedInto: itemId })
      change.update('tripItem', itemId, {
        amount: bought ? bought.amount : (total?.amount ?? kept.amount ?? other.amount),
        unit: bought ? bought.unit : (total?.unit ?? (kept.amount === null ? other.unit : kept.unit)),
        quotedCents: kept.quotedCents ?? other.quotedCents,
        swappedFrom: kept.swappedFrom ?? other.swappedFrom,
        covers: bought ? bought.covers : Math.max(kept.covers, other.covers, new Set([...needs, ...needsOf(db, householdId, [itemId])].map((n) => n.plannedDinnerId)).size),
      })
      for (const need of needs) {
        db.insert(tripItemNeed).values({ ...need, id: randomUUID(), tripItemId: itemId }).onConflictDoNothing().run()
      }
      for (const line of db.select().from(receiptLine).where(and(eq(receiptLine.householdId, householdId), eq(receiptLine.tripItemId, otherId))).all()) {
        change.update('receiptLine', line.id, { tripItemId: itemId })
        bump(change, change.need('receipt', line.receiptId))
      }
      refreshItemStock(change, otherId)
    },
  }),

  answerCheck: mutation({
    area: 'shopping',
    input: z.object({ tripId: id, key: z.string().min(1).max(300), answer: z.enum(['ignore', 'yes', 'no']) }),
    run(change, { tripId, key, answer }) {
      const { db, householdId } = change
      const row = openTrip(change, tripId)
      const answerId = `${tripId}:${key}`
      const asked = planTrip(db, householdId, row, change.now).plan.ask.find((a) => askKey(a.foodKey) === key)
      if (change.find('checkAnswer', answerId)) change.update('checkAnswer', answerId, { answer, removedAt: null })
      else change.insert('checkAnswer', { id: answerId, tripId, answer })

      if (key.startsWith(askKey(''))) {
        const food = key.slice(askKey('').length)
        if (answer !== 'ignore') {
          // The other phone may still show a question that was answered, and the food may be bought by now.
          if (!asked) throw new RuleError('changed-since', 'Someone already answered this.')
          const item = pantryItemFor(change, asked.name, guessDepartment(food))
          const isCounted = item.trackBy === 'dinners'
          setMovement(change, `${isCounted ? 'count' : 'level'}:${change.mutationId}`, {
            pantryItemId: item.id,
            kind: isCounted ? 'counted' : 'level',
            amount: isCounted && answer === 'yes' ? asked.covers : 0,
            level: isCounted ? null : answer === 'yes' ? 'in' : 'out',
            at: change.now,
          })
        }
        if (answer === 'no') remakeList(change, row, (o) => o.foodKey === food)
      }
      if (key.startsWith(notOnReceiptKey(''))) {
        const itemId = key.slice(notOnReceiptKey('').length)
        if (change.find('tripItem', itemId)) refreshItemStock(change, itemId)
      }
    },
  }),
}
