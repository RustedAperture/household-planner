import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, eq, gte, inArray, isNull, ne } from 'drizzle-orm'
import { cookedRecipes, countOf, dayIn, foodKey, guessDepartment, isStaple, isStillUseSoon, placeFor, replayStock, statusOf, suggestMatch } from '../domain'
import type { Change, Reader, Row } from './change'
import { plannedMeal } from './dinners'
import { isFoodDepartment } from './departments'
import { foodsOf, itemsOnList, standIns, type TripItemRow } from './items'
import { liveMarks } from './marks'
import { householdOf } from './periods'
import { askOf, linesOf } from './receipts'

const { plannedDinner, recipeBatch, tripBake, usual, pantryItem, pantryMovement, receipt, receiptLine, tripItem, tripItemNeed, checkAnswer, budgetCategory } = schema

export type PantryRow = Row<'pantryItem'>
type MovementRow = typeof pantryMovement.$inferInsert

export function pantryItems(db: Reader, householdId: string): PantryRow[] {
  return db
    .select()
    .from(pantryItem)
    .where(and(eq(pantryItem.householdId, householdId), isNull(pantryItem.removedAt)))
    .orderBy(pantryItem.name)
    .all()
}

const movementsOf = (db: Reader, householdId: string, pantryItemId: string) =>
  db.select().from(pantryMovement).where(and(eq(pantryMovement.householdId, householdId), eq(pantryMovement.pantryItemId, pantryItemId))).all()

/** Worked out from what happened since, so taking a purchase or a count back needs nothing extra. */
export const isUseSoon = (db: Reader, item: PantryRow): boolean =>
  item.useSoonSince !== null && isStillUseSoon(movementsOf(db, item.householdId, item.id), item.useSoonSince, item.trackBy)

/** A recipe's batch is found by its recipe, never by a food's name, so bought salsa is not the salsa recipe. */
export const findByFood = (items: readonly PantryRow[], food: string) => items.find((i) => i.recipeId === null && i.foodKeys.includes(food))

/** Whether there is any of it at home. */
export const isInStock = (item: PantryRow | undefined): boolean => item !== undefined && (item.trackBy === 'level' ? item.level === 'in' || item.level === 'low' : (item.dinnersLeft ?? 0) > 0)

/** A breakfast or a snack is not counted in dinners. */
const isUsual = (db: Reader, householdId: string, food: string) =>
  db.select({ id: usual.id }).from(usual).where(and(eq(usual.householdId, householdId), eq(usual.foodKey, food), isNull(usual.removedAt))).get() !== undefined

/** Finds the pantry item for a food, or makes one. New names are remembered so cooking can find it later. */
export function pantryItemFor(change: Change, name: string, department: string, alsoKnownAs: readonly string[] = []): PantryRow {
  const keys = [...new Set([foodKey(name), ...alsoKnownAs])]
  const items = pantryItems(change.db, change.householdId)
  const found = keys.map((k) => findByFood(items, k)).find(Boolean)
  if (found) {
    change.update('pantryItem', found.id, { foodKeys: [...new Set([...found.foodKeys, ...keys])] })
    return change.need('pantryItem', found.id)
  }
  const id = randomUUID()
  change.insert('pantryItem', {
    id,
    name,
    foodKeys: keys,
    place: placeFor(name, department),
    mealSize: householdOf(change.db, change.householdId).usualServings,
    trackBy: isStaple(name) || isUsual(change.db, change.householdId, foodKey(name)) ? 'level' : 'dinners',
  })
  return change.need('pantryItem', id)
}

/**
 * Where a purchase's food goes. If someone took that item out of the pantry since, it stays out, so
 * correcting an old receipt does not bring old food back.
 */
function targetOf(change: Change, movementId: string, name: string, department: string, alsoKnownAs: readonly string[] = []): PantryRow {
  const { db, householdId } = change
  const before = db.select({ itemId: pantryMovement.pantryItemId }).from(pantryMovement).where(and(eq(pantryMovement.householdId, householdId), eq(pantryMovement.id, movementId))).get()
  const item = before && change.need('pantryItem', before.itemId)
  return item && item.removedAt !== null && item.foodKeys.includes(foodKey(name)) ? item : pantryItemFor(change, name, department, alsoKnownAs)
}

/** Works the current stock out again from everything that happened to it. */
export function refreshPantryItem(change: Change, pantryItemId: string) {
  const movements = movementsOf(change.db, change.householdId, pantryItemId)
  const checks = movements.filter((m) => m.kind !== 'cooked').map((m) => m.at)
  change.db
    .update(pantryItem)
    .set({ ...replayStock(movements), checkedAt: checks.length > 0 ? Math.max(...checks) : null })
    .where(and(eq(pantryItem.householdId, change.householdId), eq(pantryItem.id, pantryItemId)))
    .run()
}

/** Sets what one cause did to the pantry. Null means it did nothing. The same cause never counts twice. */
export function setMovement(change: Change, id: string, movement: Omit<MovementRow, 'householdId' | 'id'> | null) {
  const where = and(eq(pantryMovement.householdId, change.householdId), eq(pantryMovement.id, id))
  const before = change.db.select().from(pantryMovement).where(where).get()
  if (!before && !movement) return
  if (before) change.db.delete(pantryMovement).where(where).run()
  if (movement) change.db.insert(pantryMovement).values({ ...movement, id, householdId: change.householdId }).run()
  for (const item of new Set([before?.pantryItemId, movement?.pantryItemId])) if (item) refreshPantryItem(change, item)
  if (before && !movement) restoreLevel(change, before.pantryItemId)
}

/** Takes back one person's own correction. Anything counted since then stays. */
export function undoStock(change: Change, mutationId: string) {
  const movement = change.db.select().from(pantryMovement).where(and(eq(pantryMovement.householdId, change.householdId), inArray(pantryMovement.id, [countMovement(mutationId), levelMovement(mutationId)]))).get()!
  setMovement(change, movement.id, null)
}

export const countMovement = (mutationId: string) => `count:${mutationId}`
export const levelMovement = (mutationId: string) => `level:${mutationId}`
export const cookMovement = (plannedId: string, itemId: string) => `cook:${plannedId}:${itemId}`

/** The pantry items behind a dinner's foods, with what was bought instead of the ones someone swapped. */
export function itemsUsed(db: Reader, planned: Row<'plannedDinner'>, foods: readonly string[], items: readonly PantryRow[]): Set<PantryRow> {
  const swapped = standIns(db, planned.householdId).filter((s) => s.plannedId === planned.id)
  return new Set(foods.flatMap((food) => {
    const standIn = swapped.find((s) => s.food === food)
    return (standIn ? items.find((i) => i.id === standIn.pantryItemId) : findByFood(items, food)) ?? []
  }))
}

/**
 * Takes one dinner off each counted item a cooked dinner used, and the servings a batch covered off
 * that batch. It is written down even when none is left, because a purchase made before it may still
 * be waiting on someone's phone.
 */
export function takeCooked(change: Change, planned: Row<'plannedDinner'>, items: readonly PantryRow[], allocated?: readonly { pantryItemId: string; amount: number }[]) {
  const dinner = plannedMeal(change.db, planned)
  if (!dinner) return
  const easy = dinner.preferredItemId && change.find('preferredItem', dinner.preferredItemId)
  const recipes = cookedRecipes(planned.cooked!, dinner.id)
  const own = !planned.mainRecipeId && dinner.type === 'Easy' ? [easy ? easy.foodKey : foodKey(dinner.name)] : []
  const foods = [...own, ...recipes.flatMap((r) => r.recipe.ingredients.map((i) => foodKey(i.food)))]
  const used = new Map<string, number>()
  for (const { pantryItemId, amount } of allocated ?? []) used.set(pantryItemId, (used.get(pantryItemId) ?? 0) + amount)
  if (!allocated && !planned.mainRecipeId) {
    for (const r of recipes) {
      const item = items.find((i) => i.recipeId === r.recipeId)
      if (item && r.fromBatch > 0) used.set(item.id, r.fromBatch)
    }
  }
  for (const item of itemsUsed(change.db, planned, foods, items)) {
    if (item.trackBy === 'dinners' && !used.has(item.id)) used.set(item.id, 1)
  }
  for (const [pantryItemId, amount] of used) {
    setMovement(change, cookMovement(planned.id, pantryItemId), { pantryItemId, kind: 'cooked', amount, at: planned.cookedAt! })
  }
}

export const batchMovement = (batchId: string, itemId: string) => `batch:${batchId}:${itemId}`

const fromLevel = (itemId: string) => `from-level:${itemId}`

/** Something tracked as in or low before a batch goes back to that once nothing is left to count. */
function restoreLevel(change: Change, itemId: string) {
  const { db, householdId } = change
  const movements = db.select().from(pantryMovement).where(and(eq(pantryMovement.householdId, householdId), eq(pantryMovement.pantryItemId, itemId))).all()
  const start = movements.find((m) => m.id === fromLevel(itemId))
  if (!start || movements.some((m) => m.at > start.at && (m.kind === 'bought' || m.kind === 'counted'))) return
  setMovement(change, start.id, null)
  change.update('pantryItem', itemId, { trackBy: 'level' })
}

/** The pantry item that holds a recipe's batches, made the first time a batch of it is. */
export function batchItemFor(change: Change, recipe: Row<'recipe'>, place?: 'Fridge' | 'Freezer', mealSize?: number): PantryRow {
  const found = pantryItems(change.db, change.householdId).find((i) => i.recipeId === recipe.id &&
    (place === undefined || (i.place === place && i.mealSize === mealSize && i.trackBy === 'dinners')))
  if (found) return found
  const id = randomUUID()
  change.insert('pantryItem', { id, name: recipe.name, foodKeys: [foodKey(recipe.name)], place: place ?? placeFor(recipe.name, 'Deli'), trackBy: 'dinners', recipeId: recipe.id, mealSize })
  return change.need('pantryItem', id)
}

/** Puts a batch of a recipe in the pantry, counted in servings. */
export function addBatch(change: Change, movementId: string, recipe: Row<'recipe'>, servings: number, at: number): PantryRow {
  const item = batchItemFor(change, recipe)
  if (item.trackBy === 'level') {
    // Earlier purchases were never used up one by one, so the count starts at the batch.
    change.update('pantryItem', item.id, { trackBy: 'dinners' })
    setMovement(change, fromLevel(item.id), { pantryItemId: item.id, kind: 'counted', amount: 0, at: at - 1 })
  }
  setMovement(change, movementId, { pantryItemId: item.id, kind: 'bought', amount: servings, at })
  return item
}

/** Takes one dinner off each counted item a batch was made from, the same as cooking does. A baked recipe counts the same, under its trip bake's id. */
export function takeBatch(change: Change, batch: { id: string; foods: readonly string[]; madeAt: number }, items: readonly PantryRow[]) {
  for (const item of new Set(batch.foods.flatMap((f) => findByFood(items, f) ?? []))) {
    if (item.trackBy === 'dinners') setMovement(change, batchMovement(batch.id, item.id), { pantryItemId: item.id, kind: 'cooked', amount: 1, at: batch.madeAt })
  }
}

/** A purchase that arrives late can be for a dinner or a batch that is already cooked. */
function takeCookedSince(change: Change, pantryItemId: string, at: number) {
  const { db, householdId } = change
  const item = change.need('pantryItem', pantryItemId)
  for (const planned of db.select().from(plannedDinner).where(and(eq(plannedDinner.householdId, householdId), isNull(plannedDinner.removedAt), gte(plannedDinner.cookedAt, at))).all()) {
    if (item.trackBy === 'dinners' && planned.cooked && 'recipes' in planned.cooked) {
      const shortfalls = new Map<string, number>()
      for (const { readyMadeShortfall: short } of planned.cooked.recipes) {
        if (short) shortfalls.set(short.foodKey, (shortfalls.get(short.foodKey) ?? 0) + short.meals)
      }
      const matched = [...shortfalls].filter(([food]) => itemsUsed(db, planned, [food], [item]).has(item))
      for (const [food, amount] of matched) setMovement(change, cookMovement(planned.id, `late:${food}`), { pantryItemId, kind: 'cooked', amount, at: planned.cookedAt! })
      // The stock already allocated to a prepared recipe is separate from the later purchase.
      if (matched.length) continue
    }
    const isTaken = db.select({ id: pantryMovement.id }).from(pantryMovement).where(and(eq(pantryMovement.householdId, householdId), eq(pantryMovement.id, cookMovement(planned.id, item.id)))).get()
    if (isTaken) continue
    // Cooked before the phone with the swap had a signal, so the first food was taken instead.
    for (const s of standIns(db, householdId).filter((s) => s.plannedId === planned.id && s.pantryItemId === item.id)) {
      const first = findByFood(pantryItems(db, householdId), s.food)
      if (first) setMovement(change, cookMovement(planned.id, first.id), null)
    }
    takeCooked(change, planned, [item])
  }
  for (const batch of db.select().from(recipeBatch).where(and(eq(recipeBatch.householdId, householdId), isNull(recipeBatch.removedAt), gte(recipeBatch.madeAt, at))).all()) takeBatch(change, batch, [item])
  for (const bake of db.select().from(tripBake).where(and(eq(tripBake.householdId, householdId), isNull(tripBake.removedAt), gte(tripBake.bakedAt, at))).all()) takeBatch(change, { id: bake.id, foods: bake.foods, madeAt: bake.bakedAt! }, [item])
}

function noon(db: Reader, householdId: string, day: string): number {
  const { timeZone } = householdOf(db, householdId)
  const guess = Date.parse(`${day}T12:00:00Z`)
  const shown = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hour12: false }).format(guess)
  return guess + (12 - Number(shown)) * 3_600_000
}

/** Whether anyone still has to say what a line of this receipt is. Only receipts the app read can be confirmed like that. */
function isAsking(db: Reader, row: Row<'receipt'>, lines: readonly Row<'receiptLine'>[]): boolean {
  if (!row.isRead) return false
  const food = foodCategories(db, row.householdId)
  return lines.some((line) => askOf(line, row, food) !== null)
}

/** Lines on confirmed receipts. Drafts do not count for anything yet, and neither does a line before it has a name. */
function confirmedLines(db: Reader, householdId: string, where: ReturnType<typeof eq>) {
  return db
    .select({ line: receiptLine, receipt })
    .from(receiptLine)
    .innerJoin(receipt, and(eq(receipt.householdId, receiptLine.householdId), eq(receipt.id, receiptLine.receiptId)))
    .where(and(eq(receiptLine.householdId, householdId), where, isNull(receiptLine.removedAt), isNull(receipt.removedAt), eq(receipt.status, 'confirmed')))
    .all()
    .filter(({ line, receipt: row }) => !isAsking(db, row, [line]))
}

export const notOnReceiptKey = (itemId: string) => `not-on-receipt:${itemId}`

/** A ticked item that a confirmed receipt from its store should list but does not. It adds nothing until someone says it was bought. */
export function isMissingFromReceipt(db: Reader, householdId: string, item: Row<'tripItem'>): boolean {
  if (!item.storeId) return false
  const ticks = (liveMarks(db, householdId, item.tripId).get(item.id) ?? []).filter((m) => m.kind === 'purchased').map((m) => m.at)
  if (ticks.length === 0) return false
  // A receipt from an earlier day says nothing about something bought later.
  const receipts = db
    .select()
    .from(receipt)
    .where(
      and(
        eq(receipt.householdId, householdId),
        eq(receipt.tripId, item.tripId),
        eq(receipt.storeId, item.storeId),
        eq(receipt.status, 'confirmed'),
        isNull(receipt.removedAt),
        gte(receipt.boughtOn, dayIn(householdOf(db, householdId).timeZone, Math.min(...ticks))),
      ),
    )
    .all()
  // A line nobody has named yet can be this item.
  if (receipts.length === 0 || receipts.some((r) => isAsking(db, r, linesOf(db, householdId, r.id))) || confirmedLines(db, householdId, eq(receiptLine.tripItemId, item.id)).length > 0) return false
  return receiptAnswer(db, item) !== 'yes'
}

/** What someone said when asked about an item that is not on the receipt. */
export const receiptAnswer = (db: Reader, { householdId, tripId, id }: Row<'tripItem'>) =>
  db.select().from(checkAnswer).where(and(eq(checkAnswer.householdId, householdId), eq(checkAnswer.id, `${tripId}:${notOnReceiptKey(id)}`), isNull(checkAnswer.removedAt))).get()?.answer

/**
 * A receipt only knows the day, so a tick on that day says better when the food came home. A tick made
 * on another day, or after the receipt was confirmed, does not.
 */
function boughtAt(db: Reader, householdId: string, ticks: readonly number[], receipts: readonly Row<'receipt'>[]): number {
  if (receipts.length === 0) return Math.min(...ticks)
  const { timeZone } = householdOf(db, householdId)
  const guesses = receipts.map((r) => {
    const midday = noon(db, householdId, r.boughtOn)
    const thatDay = ticks.filter((at) => dayIn(timeZone, at) === r.boughtOn && at <= r.confirmedAt!)
    return thatDay.length > 0 ? Math.min(...thatDay) : Math.min(midday, r.confirmedAt!)
  })
  return Math.min(...guesses)
}

/**
 * Works out what one list item put into the pantry: the confirmed receipt if it is on one, else the
 * tick. Run after anything that touches the item, in any order, and the answer is the same.
 */
export function refreshItemStock(change: Change, itemId: string) {
  const { db, householdId } = change
  const item = change.need('tripItem', itemId)
  if (item.mergedInto) {
    setPurchases(change, itemId, [])
    return refreshItemStock(change, item.mergedInto)
  }

  const marks = liveMarks(db, householdId, item.tripId).get(itemId) ?? []
  const isPurchased = statusOf(marks) === 'purchased'
  const ticks = marks.filter((m) => m.kind === 'purchased').map((m) => m.at)
  if (isPurchased) linkLines(change, item, Math.min(...ticks))

  const lines = confirmedLines(db, householdId, eq(receiptLine.tripItemId, itemId))
  const isBought = lines.length > 0 || (isPurchased && !isMissingFromReceipt(db, householdId, item))
  if (!isBought || !isFoodDepartment(db, householdId, item.department)) return setPurchases(change, itemId, [])

  // A new name for the same food is remembered. A swap is another food.
  const target = targetOf(change, `item:${itemId}`, item.name, item.department, item.swappedFrom === null ? foodsOf(db, item) : [])
  const days = [...new Set(lines.map((l) => l.receipt.boughtOn))].sort()
  // Half of it bought on each of two days is still one dinner, so each day adds what it brings the total up by.
  const upTo = (day: string) => coversOf(item, lines.filter((l) => l.receipt.boughtOn <= day).map((l) => l.line))
  const purchases = days.length === 0
    ? [{ amount: coversOf(item, []), at: Math.min(...ticks) }]
    : days.map((day, i) => ({
        amount: upTo(day) - (i === 0 ? 0 : upTo(days[i - 1]!)),
        at: boughtAt(db, householdId, ticks, lines.filter((l) => l.receipt.boughtOn === day).map((l) => l.receipt)),
      }))
  setPurchases(change, itemId, purchases.map((p) => ({ ...p, pantryItemId: target.id, kind: 'bought' as const })))
  takeCookedSince(change, target.id, Math.min(...purchases.map((p) => p.at)))
}

/** One movement for each day a list item was bought. Those from a day that no longer counts go away. */
function setPurchases(change: Change, itemId: string, purchases: Omit<MovementRow, 'householdId' | 'id'>[]) {
  const idOf = (i: number) => (i === 0 ? `item:${itemId}` : `item:${itemId}:${i}`)
  purchases.forEach((purchase, i) => setMovement(change, idOf(i), purchase))
  const isStored = (i: number) => change.db.select({ id: pantryMovement.id }).from(pantryMovement).where(and(eq(pantryMovement.householdId, change.householdId), eq(pantryMovement.id, idOf(i)))).get() !== undefined
  for (let i = purchases.length; isStored(i); i++) setMovement(change, idOf(i), null)
}

/** How many dinners were really bought: twice the packs covers twice the dinners, unless someone typed a number. */
export function coversOf(item: Row<'tripItem'>, lines: Row<'receiptLine'>[]): number {
  const planned = item.covers > 0 ? item.covers : 1
  if (lines.length === 0) return planned
  const typed = lines.reduce((sum, l) => sum + (l.covers ?? 0), 0)
  const untyped = lines.filter((l) => l.covers === null)
  if (untyped.length === 0) return typed
  const wanted = countOf(item)
  const estimated = wanted ? planned * untyped.reduce((sum, l) => sum + l.count, 0) / wanted : planned
  return typed + (Number.isInteger(planned) ? Math.max(1, Math.round(estimated)) : estimated)
}

/** How many dinners an item in the cart is enough for, going by its receipt if there is one. */
export const boughtFor = (db: Reader, item: Row<'tripItem'>): number => coversOf(item, confirmedLines(db, item.householdId, eq(receiptLine.tripItemId, item.id)).map((l) => l.line))

/** The list item a line most likely bought. The same food bought twice is two rows, and each purchase gets its own. */
export function rowFor(db: Reader, line: Row<'receiptLine'>, from: Row<'receipt'>): TripItemRow | null {
  const { householdId, tripId } = from
  if (!tripId) return null
  const items = itemsOnList(db, householdId, tripId)
  const match = items.find((i) => i.id === suggestMatch(line, from.storeId, items)?.id)
  if (!match) return null
  const others = db
    .select({ itemId: receiptLine.tripItemId })
    .from(receiptLine)
    .innerJoin(receipt, and(eq(receipt.householdId, receiptLine.householdId), eq(receipt.id, receiptLine.receiptId)))
    .where(and(eq(receiptLine.householdId, householdId), eq(receipt.tripId, tripId), ne(receiptLine.id, line.id), isNull(receipt.removedAt), isNull(receiptLine.removedAt)))
    .all()
  const marks = liveMarks(db, householdId, tripId)
  const isWaiting = (i: TripItemRow) => statusOf(marks.get(i.id) ?? []) === 'purchased' && !others.some((o) => o.itemId === i.id) && receiptAnswer(db, i) !== 'no'
  const couldBeFrom = [from.storeId, match.storeId, null]
  return isWaiting(match) ? match : (items.find((i) => i.foodKey === match.foodKey && couldBeFrom.includes(i.storeId) && isWaiting(i)) ?? match)
}

/** A tick can sync after the receipt. Then its lines are matched now, the way they would have been before, so the food counts once. */
function linkLines(change: Change, item: Row<'tripItem'>, tickedAt: number) {
  const open = confirmedLines(change.db, change.householdId, eq(receipt.tripId, item.tripId)).filter(({ line }) => line.tripItemId !== item.id && !line.isMatchChosen)
  // A tick from after the confirm is someone catching up only if the same food was already on the list then. Anything else is a new purchase.
  const isFromThen = ({ line, receipt: from }: (typeof open)[number]) =>
    tickedAt <= from.confirmedAt! || (!line.tripItemId && line.foodKey === item.foodKey && item.createdAt <= from.confirmedAt!)
  for (const { line, receipt: from } of open.filter(isFromThen)) {
    if (rowFor(change.db, line, from)?.id !== item.id) continue
    change.update('receiptLine', line.id, { tripItemId: item.id })
    if (line.tripItemId) refreshItemStock(change, line.tripItemId)
    else refreshLineStock(change, line.id)
  }
}

/** A receipt line with no list item adds its own food. One with a list item counts through that item. */
export function refreshLineStock(change: Change, lineId: string) {
  const { db, householdId } = change
  const [found] = confirmedLines(db, householdId, eq(receiptLine.id, lineId))
  const category = found && change.find('budgetCategory', found.line.categoryId ?? found.receipt.categoryId)
  const department = found ? guessDepartment(found.line.name) : 'Other'
  if (!found || found.line.tripItemId || !category?.isFood || department === 'Household') return setMovement(change, `line:${lineId}`, null)
  const target = targetOf(change, `line:${lineId}`, found.line.name, department)
  const at = boughtAt(db, householdId, [], [found.receipt])
  setMovement(change, `line:${lineId}`, {
    pantryItemId: target.id,
    kind: 'bought',
    amount: found.line.covers ?? Math.max(1, Math.round(found.line.count)),
    at,
  })
  takeCookedSince(change, target.id, at)
}

/** Everything one receipt can have changed: its lines, the items they match, and ticked items at its store. */
export function refreshReceiptStock(change: Change, receiptId: string, alsoItems: readonly string[] = []) {
  const { db, householdId } = change
  const row = change.need('receipt', receiptId)
  const lines = db.select().from(receiptLine).where(and(eq(receiptLine.householdId, householdId), eq(receiptLine.receiptId, receiptId))).all()
  for (const line of lines) refreshLineStock(change, line.id)
  const atStore = row.tripId
    ? db.select({ id: tripItem.id }).from(tripItem).where(and(eq(tripItem.householdId, householdId), eq(tripItem.tripId, row.tripId), eq(tripItem.storeId, row.storeId))).all()
    : []
  const items = new Set([...alsoItems, ...lines.flatMap((l) => l.tripItemId ?? []), ...atStore.map((i) => i.id)])
  for (const id of items) refreshItemStock(change, id)
}

export const foodCategories = (db: Reader, householdId: string): Set<string> =>
  new Set(db.select({ id: budgetCategory.id }).from(budgetCategory).where(and(eq(budgetCategory.householdId, householdId), inArray(budgetCategory.isFood, [true]))).all().map((c) => c.id))
