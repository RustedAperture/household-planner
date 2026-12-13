import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, asc, desc, eq, gte, inArray, isNull } from 'drizzle-orm'
import {
  countOf,
  dayIn,
  foodKey,
  guessDepartment,
  planList,
  statusOf,
  type DinnerToCook,
  type ListItem,
  type ListPlan,
  type NeededItem,
  type ServerCheck,
  type ShoppingSnapshot,
} from '../domain'
import { isSame, RuleError, type Actor, type Change, type Reader, type Row } from './change'
import { dinnersToCook } from './dinners'
import { liveMarks } from './marks'
import { budgetFor, foodCategory, householdOf, loadPeriods, today } from './periods'
import { priceSource, pricesFor } from './prices'
import { findByFood, isMissingFromReceipt, notOnReceiptKey, pantryItems, refreshItemStock } from './stock'

const { trip, tripItem, tripItemNeed, checkAnswer, store, preferredItem, dinner, plannedDinner, member } = schema

export type TripItemRow = Row<'tripItem'>

export function tripItems(db: Reader, householdId: string, tripId: string): TripItemRow[] {
  return db
    .select()
    .from(tripItem)
    .where(and(eq(tripItem.householdId, householdId), eq(tripItem.tripId, tripId), isNull(tripItem.mergedInto)))
    .orderBy(asc(tripItem.position), asc(tripItem.createdAt))
    .all()
}

/** What is on the list. A ticked item stays on it even if the other person removed it, so the purchase is not lost. */
export function itemsOnList(db: Reader, householdId: string, tripId: string): TripItemRow[] {
  const marks = liveMarks(db, householdId, tripId)
  return tripItems(db, householdId, tripId).filter((i) => i.removedAt === null || statusOf(marks.get(i.id) ?? []) === 'purchased')
}

export function needsOf(db: Reader, householdId: string, itemIds: readonly string[]) {
  if (itemIds.length === 0) return []
  return db.select().from(tripItemNeed).where(and(eq(tripItemNeed.householdId, householdId), inArray(tripItemNeed.tripItemId, [...itemIds]))).all()
}

const answersOf = (db: Reader, householdId: string, tripId: string) =>
  db.select().from(checkAnswer).where(and(eq(checkAnswer.householdId, householdId), eq(checkAnswer.tripId, tripId), isNull(checkAnswer.removedAt))).all()

export const missingKey = (plannedId: string) => `missing:${plannedId}`
export const askKey = (food: string) => `ask:${food}`

/** What the trip's dinners need, after what is at home. Items to keep on hand are added at the end. */
export function planTrip(db: Reader, householdId: string, range: { firstDinner: string; lastDinner: string; id?: string }, now: number) {
  const { timeZone } = householdOf(db, householdId)
  const items = pantryItems(db, householdId)
  const dinners = dinnersToCook(db, householdId, range.firstDinner, range.lastDinner)
  const answers = range.id ? answersOf(db, householdId, range.id) : []
  const buyAnyway = new Set(answers.filter((a) => a.answer === 'no' && a.id.startsWith(`${range.id}:ask:`)).map((a) => a.id.slice(`${range.id}:ask:`.length)))
  const day = dayIn(timeZone, now)
  // Dinners before this trip's dates will use some of what is at home now.
  const sooner = range.firstDinner > day ? dinnersToCook(db, householdId, day, range.firstDinner).filter((d) => d.day < range.firstDinner) : []
  const stock = items.map((i) => ({
    foodKeys: i.foodKeys,
    trackBy: i.trackBy,
    dinnersLeft:
      i.dinnersLeft === null ? null : Math.max(0, i.dinnersLeft - sooner.filter((d) => d.ingredients.some((g) => i.foodKeys.includes(foodKey(g.food)))).length),
    level: i.level,
    checkedOn: i.checkedAt === null ? null : dayIn(timeZone, i.checkedAt),
  }))
  return { plan: planList(dinners, stock, day, buyAnyway), dinners, keep: itemsToKeep(db, householdId, day) }
}

/** Anything that will be below its "keep on hand" number once the planned easy dinners are eaten. */
function itemsToKeep(db: Reader, householdId: string, day: string): NeededItem[] {
  const pantry = pantryItems(db, householdId)
  const easy = db
    .select({ preferredItemId: dinner.preferredItemId })
    .from(plannedDinner)
    .innerJoin(dinner, and(eq(dinner.householdId, plannedDinner.householdId), eq(dinner.id, plannedDinner.dinnerId)))
    .where(and(eq(plannedDinner.householdId, householdId), eq(dinner.type, 'Easy'), isNull(plannedDinner.removedAt), isNull(plannedDinner.cookedAt), gte(plannedDinner.day, day)))
    .all()
  return db
    .select()
    .from(preferredItem)
    .where(and(eq(preferredItem.householdId, householdId), isNull(preferredItem.removedAt)))
    .orderBy(preferredItem.name)
    .all()
    .filter((p) => p.keepOnHand > 0)
    .flatMap((p) => {
      const stock = findByFood(pantry, p.foodKey)
      const have = stock?.trackBy === 'level' ? (stock.level === 'in' ? p.keepOnHand : 0) : (stock?.dinnersLeft ?? 0)
      const planned = easy.filter((e) => e.preferredItemId === p.id).length
      const short = p.keepOnHand - (have - planned)
      return short > 0 ? [{ foodKey: p.foodKey, name: p.name, amount: short, unit: '', isOptional: false, covers: short, needs: [] }] : []
    })
}

export interface ListDifference {
  add: { name: string; amount: number | null; unit: string; foodKey: string }[]
  change: { itemId: string; name: string; from: { amount: number | null; unit: string }; to: { amount: number | null; unit: string }; isDinnersOnly: boolean }[]
  remove: { itemId: string; name: string }[]
}

interface Remake extends ListDifference {
  needed: NeededItem[]
}

/** Compares the list with what the dinners need now. A tick, or an edit by a person, is never overwritten. */
export function compareList(db: Reader, householdId: string, row: Row<'trip'>, now: number): Remake & { ask: ListPlan['ask']; dinners: DinnerToCook[]; atHome: ListPlan['atHome'] } {
  const { plan, keep, dinners } = planTrip(db, householdId, row, now)
  const rows = tripItems(db, householdId, row.id)
  const items = rows.filter((i) => i.removedAt === null)
  // Something a person took off the list stays off until they add it again.
  const turnedDown = new Set(rows.filter((i) => i.removedAt !== null && i.isTurnedDown && !items.some((o) => o.foodKey === i.foodKey)).map((i) => i.foodKey))
  const needs = needsOf(db, householdId, items.map((i) => i.id))
  const marks = liveMarks(db, householdId, row.id)
  const needed = [...plan.buy, ...keep.filter((k) => !plan.buy.some((b) => b.foodKey === k.foodKey))]
  const result: Remake = { needed, add: [], change: [], remove: [] }
  const used = new Set<string>()

  for (const want of needed) {
    const item = items.find((i) => i.foodKey === want.foodKey) ?? items.find((i) => needs.some((n) => n.tripItemId === i.id && n.foodKey === want.foodKey))
    if (!item) {
      if (!turnedDown.has(want.foodKey)) result.add.push(want)
      continue
    }
    used.add(item.id)
    if (statusOf(marks.get(item.id) ?? []) === 'purchased') continue
    const before = needs.filter((n) => n.tripItemId === item.id && n.foodKey === want.foodKey).map((n) => [n.plannedDinnerId, n.amount, n.unit]).sort()
    const after = want.needs.map((n) => [n.plannedId, n.amount, n.unit]).sort()
    if (isSame(before, after)) continue
    const isTyped = isAmountTyped(db, householdId, item)
    const to = isTyped ? { amount: item.amount, unit: item.unit } : { amount: want.amount, unit: want.unit }
    result.change.push({ itemId: item.id, name: item.name, from: { amount: item.amount, unit: item.unit }, to, isDinnersOnly: isSame([item.amount, item.unit], [to.amount, to.unit]) })
  }

  for (const item of items) {
    if (used.has(item.id) || !item.isFromPlan || (marks.get(item.id) ?? []).length > 0) continue
    if (plan.ask.some((a) => a.foodKey === item.foodKey)) continue
    result.remove.push({ itemId: item.id, name: item.name })
  }
  return { ...result, ask: plan.ask, dinners, atHome: plan.atHome }
}

/** A person chose the amount, so making the list again keeps it. */
function isAmountTyped(db: Reader, householdId: string, item: TripItemRow): boolean {
  if (!item.isFromPlan) return true
  const { changeLog, mutationLog } = schema
  return (
    db
      .select({ seq: changeLog.seq })
      .from(changeLog)
      .leftJoin(mutationLog, and(eq(mutationLog.householdId, changeLog.householdId), eq(mutationLog.id, changeLog.mutationId)))
      .where(and(eq(changeLog.householdId, householdId), eq(changeLog.entity, 'tripItem'), eq(changeLog.entityId, item.id), inArray(changeLog.field, ['amount', 'unit']), eq(mutationLog.name, 'updateItem')))
      .get() !== undefined
  )
}

/** Store, department and price from the last time the household bought this. Nothing is made up. */
export function knownDetails(db: Reader, householdId: string, food: string, name: string, quantity: { amount: number | null; unit: string }) {
  const [last] = pricesFor(db, householdId, food, 1)
  const before = db.select({ department: tripItem.department, storeId: tripItem.storeId }).from(tripItem).where(and(eq(tripItem.householdId, householdId), eq(tripItem.foodKey, food))).orderBy(desc(tripItem.createdAt)).limit(1).get()
  const stores = db.select().from(store).where(and(eq(store.householdId, householdId), isNull(store.removedAt), eq(store.isPreferred, true))).orderBy(store.position).all()
  const isKnownStore = (id: string | null | undefined) => id != null && stores.some((s) => s.id === id)
  const storeId = [last?.storeId, before?.storeId].find(isKnownStore) ?? stores[0]?.id ?? null
  return {
    department: before?.department ?? guessDepartment(name),
    storeId,
    quotedCents: last && last.weightGrams === null ? Math.round(last.cents * (countOf(quantity) ?? 1)) : (last?.cents ?? null),
    priceSource: last ? priceSource(last) : '',
  }
}

function addNeeded(change: Change, tripId: string, want: NeededItem, position: number) {
  const id = randomUUID()
  change.insert('tripItem', {
    id,
    tripId,
    name: want.name,
    foodKey: want.foodKey,
    amount: want.amount,
    unit: want.unit,
    isOptional: want.isOptional,
    covers: want.covers,
    isFromPlan: true,
    addedBy: change.actor.userId,
    createdAt: change.at,
    position,
    ...knownDetails(change.db, change.householdId, want.foodKey, want.name, want),
  })
  setNeeds(change, id, want)
}

export function setNeeds(change: Change, itemId: string, want: Pick<NeededItem, 'needs' | 'foodKey'>) {
  const { db, householdId } = change
  db.delete(tripItemNeed).where(and(eq(tripItemNeed.householdId, householdId), eq(tripItemNeed.tripItemId, itemId), eq(tripItemNeed.foodKey, want.foodKey))).run()
  const seen = new Set<string>()
  for (const need of want.needs) {
    if (seen.has(need.plannedId)) continue
    seen.add(need.plannedId)
    db.insert(tripItemNeed).values({ householdId, id: randomUUID(), tripItemId: itemId, plannedDinnerId: need.plannedId, foodKey: need.foodKey, amount: need.amount, unit: need.unit }).run()
  }
}

export function remakeList(change: Change, row: Row<'trip'>, only?: ReadonlySet<string>) {
  const { db, householdId } = change
  const difference = compareList(db, householdId, row, change.now)
  let position = Math.max(0, ...tripItems(db, householdId, row.id).map((i) => i.position))
  for (const want of difference.needed) {
    if (only && !only.has(want.foodKey)) continue
    const changed = difference.change.find((c) => c.itemId && tripItemMatches(change, c.itemId, want.foodKey))
    if (changed) {
      const item = change.need('tripItem', changed.itemId)
      change.update('tripItem', changed.itemId, {
        amount: changed.to.amount,
        unit: changed.to.unit,
        covers: want.covers,
        quotedCents: changed.isDinnersOnly ? item.quotedCents : rescale(item, changed.to),
      })
      setNeeds(change, changed.itemId, want)
      refreshItemStock(change, changed.itemId)
    } else if (difference.add.some((a) => a.foodKey === want.foodKey)) {
      addNeeded(change, row.id, want, ++position)
    }
  }
  for (const { itemId } of difference.remove) {
    if (only && !only.has(change.need('tripItem', itemId).foodKey)) continue
    change.update('tripItem', itemId, { removedAt: change.now })
  }
}

const tripItemMatches = (change: Change, itemId: string, food: string) =>
  change.need('tripItem', itemId).foodKey === food || needsOf(change.db, change.householdId, [itemId]).some((n) => n.foodKey === food)

/** Two more bags cost two more bags. A bigger weight has no known price, so the old one stays. */
function rescale(item: TripItemRow, to: { amount: number | null; unit: string }): number | null {
  const [before, after] = [countOf(item), countOf(to)]
  if (item.quotedCents === null || !before || !after || item.unit !== to.unit) return item.quotedCents
  return Math.round((item.quotedCents * after) / before)
}

/** The open trips whose dates include a day. Their lists follow changes to that day's dinner. */
export function openTripsFor(db: Reader, householdId: string, day: string): Row<'trip'>[] {
  return db.select().from(trip).where(and(eq(trip.householdId, householdId), isNull(trip.removedAt), isNull(trip.doneAt))).all().filter((t) => t.firstDinner <= day && day <= t.lastDinner)
}

export function peopleOf(db: Reader, householdId: string) {
  return db.select({ userId: member.userId, name: member.name, position: member.position, removedAt: member.removedAt }).from(member).where(eq(member.householdId, householdId)).orderBy(member.position).all()
}

export function listItems(db: Reader, householdId: string, tripId: string): ListItem[] {
  const marks = liveMarks(db, householdId, tripId)
  const rows = itemsOnList(db, householdId, tripId)
  const needs = needsOf(db, householdId, rows.map((i) => i.id))
  const planned = new Map(
    db
      .select({ id: plannedDinner.id, day: plannedDinner.day, name: dinner.name, removedAt: plannedDinner.removedAt })
      .from(plannedDinner)
      .innerJoin(dinner, and(eq(dinner.householdId, plannedDinner.householdId), eq(dinner.id, plannedDinner.dinnerId)))
      .where(eq(plannedDinner.householdId, householdId))
      .all()
      .map((p) => [p.id, p]),
  )
  return rows.map((i) => ({
    id: i.id,
    name: i.name,
    foodKey: i.foodKey,
    amount: i.amount,
    unit: i.unit,
    storeId: i.storeId,
    department: i.department,
    quotedCents: i.quotedCents,
    priceSource: i.priceSource,
    isOptional: i.isOptional,
    covers: i.covers,
    swappedFrom: i.swappedFrom,
    position: i.position,
    addedBy: i.addedBy,
    marks: marks.get(i.id) ?? [],
    dinners: needs
      .filter((n) => n.tripItemId === i.id)
      .flatMap((n) => {
        const p = planned.get(n.plannedDinnerId)
        return p && p.removedAt === null ? [{ plannedId: p.id, day: p.day, name: p.name, amount: n.amount, unit: n.unit }] : []
      })
      .sort((a, b) => a.day.localeCompare(b.day)),
  }))
}

export function shoppingSnapshot(db: Reader, actor: Actor, tripId: string, now = Date.now()): ShoppingSnapshot {
  const { householdId } = actor
  const row = db.select().from(trip).where(and(eq(trip.householdId, householdId), eq(trip.id, tripId), isNull(trip.removedAt))).get()
  if (!row) throw new RuleError('not-found', 'That trip is no longer here.')
  const people = peopleOf(db, householdId)
  const me = people.find((p) => p.userId === actor.userId)!
  const food = foodCategory(db, householdId)
  const items = listItems(db, householdId, tripId)
  const usedStores = new Set(items.map((i) => i.storeId))
  return {
    databaseId: db.select().from(schema.databaseInfo).get()!.id,
    rev: householdOf(db, householdId).rev,
    serverTime: now,
    me: { userId: me.userId, name: me.name, position: me.position, memberId: actor.memberId },
    people: people.map(({ userId, name, position }) => ({ userId, name, position })),
    stores: db.select().from(store).where(and(eq(store.householdId, householdId))).orderBy(store.position).all().filter((s) => usedStores.has(s.id) || (s.isPreferred && s.removedAt === null)).map((s) => ({ id: s.id, name: s.name })),
    trip: {
      id: row.id,
      shopOn: row.shopOn,
      firstDinner: row.firstDinner,
      lastDinner: row.lastDinner,
      doneAt: row.doneAt,
      budgetCents: food ? budgetFor(db, householdId, food.id, loadPeriods(db, householdId).containing(row.shopOn)) : null,
    },
    items,
    checks: row.doneAt === null ? serverChecks(db, householdId, row, now) : [],
    answered: answersOf(db, householdId, tripId).map((a) => a.id.slice(tripId.length + 1)),
  }
}

function serverChecks(db: Reader, householdId: string, row: Row<'trip'>, now: number): ServerCheck[] {
  const list = compareList(db, householdId, row, now)
  const name = new Map(list.dinners.map((d) => [d.plannedId, d.name]))
  const checks: ServerCheck[] = []

  const missing = new Map<string, { foods: string[]; names: string[] }>()
  for (const want of list.needed) {
    if (!list.add.some((a) => a.foodKey === want.foodKey) || want.needs.length === 0) continue
    const group = missing.get(want.needs[0]!.plannedId) ?? { foods: [], names: [] }
    group.foods.push(want.foodKey)
    group.names.push(want.name)
    missing.set(want.needs[0]!.plannedId, group)
  }
  for (const [plannedId, { foods, names }] of missing) {
    checks.push({ kind: 'missing', key: missingKey(plannedId), title: `${listNames(names)} missing`, dinner: name.get(plannedId) ?? '', foods })
  }
  for (const ask of list.ask) {
    checks.push({ kind: 'ask', key: askKey(ask.foodKey), title: `Still have ${ask.name.toLowerCase()}?`, dinner: name.get(ask.needs[0]?.plannedId ?? '') ?? '', foods: [ask.foodKey] })
  }
  for (const gone of list.remove) {
    checks.push({ kind: 'not-needed', key: `not-needed:${gone.itemId}`, title: `${gone.name}: no dinner needs it`, dinner: '', itemId: gone.itemId })
  }
  const marks = liveMarks(db, householdId, row.id)
  for (const item of tripItems(db, householdId, row.id)) {
    if (statusOf(marks.get(item.id) ?? []) === 'purchased' && isMissingFromReceipt(db, householdId, item)) {
      checks.push({ kind: 'not-on-receipt', key: notOnReceiptKey(item.id), title: `${item.name} isn’t on the receipt`, dinner: '', itemId: item.id })
    }
  }
  return checks
}

function listNames(names: string[]): string {
  const [first, ...rest] = names.map((n, i) => (i === 0 ? n : n.toLowerCase()))
  if (rest.length === 0) return first!
  if (rest.length > 2) return `${first} and ${rest.length} more`
  return `${[first, ...rest.slice(0, -1)].join(', ')} and ${rest.at(-1)}`
}

export function latestTrip(db: Reader, householdId: string) {
  return db.select().from(trip).where(and(eq(trip.householdId, householdId), isNull(trip.removedAt))).orderBy(desc(trip.shopOn)).all().find((t) => t.shopOn <= today(db, householdId)) ?? null
}
