import { createHash, randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import {
  addAmounts,
  countOf,
  dayIn,
  duplicateKey,
  foodKey,
  guessDepartment,
  planList,
  statusOf,
  type Amount,
  type DinnerToCook,
  type ListItem,
  type ListPlan,
  type NeededItem,
  type ServerCheck,
  type ShoppingSnapshot,
} from '../domain'
import { tripBudget } from './budget'
import { isSame, RuleError, type Actor, type Change, type Reader, type Row } from './change'
import { departmentsOf, isFoodDepartment } from './departments'
import { mealOf, plannedBetween } from './dinners'
import { foodsOf, itemsOnList, tripItems, type TripItemRow } from './items'
import { liveMarks } from './marks'
import { foodCategory, householdOf, loadPeriods, today } from './periods'
import { cheaperElsewhere, priceSource, pricesFor } from './prices'
import { dinnersToCook, isListed, recipeRows, recipesToCook } from './recipes'
import { findByFood, boughtFor, isMissingFromReceipt, notOnReceiptKey, pantryItems, receiptAnswer, refreshItemStock } from './stock'

const { changeLog, trip, tripItem, tripItemNeed, tripBake, checkAnswer, store, preferredItem, dinner, plannedDinner, recipe, member } = schema

/** Recipes on a trip, while the trip and the recipe are still there. */
export function bakesOn(db: Reader, householdId: string, tripId: string) {
  return db
    .select({ id: tripBake.id, recipeId: tripBake.recipeId, name: recipe.name, bakedAt: tripBake.bakedAt, day: trip.shopOn, recipe: recipe.recipe, servings: recipe.servings })
    .from(tripBake)
    .innerJoin(recipe, and(eq(recipe.householdId, tripBake.householdId), eq(recipe.id, tripBake.recipeId)))
    .innerJoin(trip, and(eq(trip.householdId, tripBake.householdId), eq(trip.id, tripBake.tripId)))
    .where(and(eq(tripBake.householdId, householdId), eq(tripBake.tripId, tripId), isNull(tripBake.removedAt), isNull(recipe.removedAt), isNull(trip.removedAt)))
    .orderBy(recipe.name)
    .all()
}


/** The recipe's entry on the latest trip it is on, baked or not. */
export function latestBake(db: Reader, householdId: string, recipeId: string) {
  return (
    db
      .select({ id: tripBake.id, tripId: tripBake.tripId, shopOn: trip.shopOn, bakedAt: tripBake.bakedAt })
      .from(tripBake)
      .innerJoin(trip, and(eq(trip.householdId, tripBake.householdId), eq(trip.id, tripBake.tripId)))
      .where(and(eq(tripBake.householdId, householdId), eq(tripBake.recipeId, recipeId), isNull(tripBake.removedAt), isNull(trip.removedAt)))
      .orderBy(desc(trip.shopOn), desc(tripBake.createdAt))
      .get() ?? null
  )
}
/** Every planned dinner and trip bake a list item can be for, by id. Baking is needed on its trip's shopping day. */
function whatNeeds(db: Reader, householdId: string) {
  const recipes = recipeRows(db, householdId)
  const planned = db
    .select({ planned: plannedDinner, legacy: dinner })
    .from(plannedDinner)
    .leftJoin(dinner, and(eq(dinner.householdId, plannedDinner.householdId), eq(dinner.id, plannedDinner.dinnerId)))
    .where(eq(plannedDinner.householdId, householdId))
    .all()
    .flatMap(({ planned: p, legacy }) => {
      const meal = mealOf(p, legacy, recipes)
      return meal ? [{ id: p.id, day: p.day, name: meal.name, removedAt: p.removedAt, bakingId: undefined }] : []
    })
  const bakes = db
    .select({ id: tripBake.id, bakingId: recipe.id, day: trip.shopOn, name: recipe.name, removedAt: tripBake.removedAt, recipeRemovedAt: recipe.removedAt })
    .from(tripBake)
    .innerJoin(recipe, and(eq(recipe.householdId, tripBake.householdId), eq(recipe.id, tripBake.recipeId)))
    .innerJoin(trip, and(eq(trip.householdId, tripBake.householdId), eq(trip.id, tripBake.tripId)))
    .where(eq(tripBake.householdId, householdId))
    .all()
    .map(({ recipeRemovedAt, ...b }) => ({ ...b, removedAt: b.removedAt ?? recipeRemovedAt }))
  return new Map([...planned, ...bakes].map((p) => [p.id, p]))
}

export function needsOf(db: Reader, householdId: string, itemIds: readonly string[]) {
  if (itemIds.length === 0) return []
  return db.select().from(tripItemNeed).where(and(eq(tripItemNeed.householdId, householdId), inArray(tripItemNeed.tripItemId, [...itemIds]))).all()
}

const answersOf = (db: Reader, householdId: string, tripId: string) =>
  db.select().from(checkAnswer).where(and(eq(checkAnswer.householdId, householdId), eq(checkAnswer.tripId, tripId), isNull(checkAnswer.removedAt))).all()

export const askKey = (food: string) => `ask:${food}`

/** What the trip's dinners need, after what is at home. Items to keep on hand are added at the end. */
export function planTrip(db: Reader, householdId: string, range: { firstDinner: string; lastDinner: string; id?: string }, now: number) {
  const { timeZone } = householdOf(db, householdId)
  // Batches cover their recipe through dinnersToCook, never an ingredient by name.
  const items = pantryItems(db, householdId).filter((i) => i.recipeId === null)
  const unmade = range.id ? bakesOn(db, householdId, range.id).filter((b) => b.bakedAt === null) : []
  const bakes = unmade.map((b) => ({ plannedId: b.id, day: b.day, name: b.name, ingredients: b.recipe.ingredients }))
  // Made it leaves a batch when a dinner lists the recipe, so those dinners buy none of it fresh.
  const toMake = new Map(unmade.filter((b) => isListed(db, householdId, b.recipeId)).map((b) => [b.recipeId, { servings: b.servings, from: b.day }]))
  const dinners: DinnerToCook[] = [...dinnersToCook(db, householdId, range.firstDinner, range.lastDinner, now, toMake), ...bakes]
  const answers = range.id ? answersOf(db, householdId, range.id) : []
  // "No, we have none" stops counting once it is bought.
  const bought = range.id ? foodsBought(db, householdId, range.id) : new Set<string>()
  const buyAnyway = new Set(answers.filter((a) => a.answer === 'no' && a.id.startsWith(`${range.id}:ask:`)).map((a) => a.id.slice(`${range.id}:ask:`.length)).filter((food) => !bought.has(food)))
  const day = dayIn(timeZone, now)
  // Dinners before this trip's dates will use some of what is at home now.
  const sooner = range.firstDinner > day ? dinnersToCook(db, householdId, day, range.firstDinner, now).filter((d) => d.day < range.firstDinner) : []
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

function foodsBought(db: Reader, householdId: string, tripId: string): Set<string> {
  const marks = liveMarks(db, householdId, tripId)
  const items = itemsOnList(db, householdId, tripId).filter((i) => statusOf(marks.get(i.id) ?? []) === 'purchased')
  return new Set([...items, ...needsOf(db, householdId, items.map((i) => i.id))].map((i) => i.foodKey))
}

/** Anything that will be below its "keep on hand" number once the planned easy dinners are eaten. */
function itemsToKeep(db: Reader, householdId: string, day: string): NeededItem[] {
  const pantry = pantryItems(db, householdId)
  const easy = plannedBetween(db, householdId, day, '9999-12-31')
    .flatMap(({ planned, dinner }) => !planned.cookedAt && !planned.mainRecipeId && dinner?.type === 'Easy' ? [dinner] : [])
  const allocated = new Map<string, number>()
  for (const recipes of recipesToCook(db, householdId, day, '9999-12-31').values()) {
    for (const { pantryItemId, amount } of recipes.flatMap((r) => r.stock ?? [])) {
      allocated.set(pantryItemId, (allocated.get(pantryItemId) ?? 0) + amount)
    }
  }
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
      const planned = easy.filter((e) => e.preferredItemId === p.id).length + (stock ? allocated.get(stock.id) ?? 0 : 0)
      const short = p.keepOnHand - (have - planned)
      return short > 0 ? [{ foodKey: p.foodKey, name: p.name, amount: short, unit: '', isOptional: false, covers: short, needs: [] }] : []
    })
}

export interface ListDifference {
  add: { name: string; amount: number | null; unit: string; foodKey: string }[]
  change: { itemId: string; name: string; foodKey: string; from: { amount: number | null; unit: string }; to: { amount: number | null; unit: string }; covers: number; isOptional: boolean; isDinnersOnly: boolean }[]
  remove: { itemId: string; name: string; foodKey: string }[]
}

interface Comparison extends ListDifference {
  needed: NeededItem[]
}

/** One thing that making the list again would do. Its key holds exactly what that is, so an answer to one never counts for another. */
interface Offer {
  key: string
  how: NonNullable<ServerCheck['how']>
  foodKey: string
  name: string
  want?: NeededItem
  change?: ListDifference['change'][number]
  itemId?: string
}

/** Compares the list with what the dinners need now. A tick, or an edit by a person, is never overwritten. */
export function compareList(db: Reader, householdId: string, row: Row<'trip'>, now: number): Comparison & { offers: Offer[]; ask: ListPlan['ask']; dinners: DinnerToCook[]; atHome: ListPlan['atHome'] } {
  const { plan, keep, dinners } = planTrip(db, householdId, row, now)
  const rows = tripItems(db, householdId, row.id)
  const items = rows.filter((i) => i.removedAt === null)
  const needs = needsOf(db, householdId, items.map((i) => i.id))
  const marks = liveMarks(db, householdId, row.id)
  const isBought = (i: TripItemRow) => statusOf(marks.get(i.id) ?? []) === 'purchased'
  // Something a person took off the list stays off until they add it again.
  const turnedDown = new Set(rows.filter((i) => i.removedAt !== null && i.isTurnedDown).flatMap((i) => foodsOf(db, i).filter((food) => !items.some((o) => o.foodKey === food && (!isBought(o) || o.createdAt > i.removedAt!)))))
  const foods = new Map(items.map((i) => [i.id, foodsOf(db, i)]))
  const missing = new Set(items.filter((i) => isBought(i) && isMissingFromReceipt(db, householdId, i)).map((i) => i.id))
  const isSaidNotBought = (i: TripItemRow) => missing.has(i.id) && receiptAnswer(db, i) === 'no'
  const needers = whatNeeds(db, householdId)

  /** What is in the cart was meant for the dinners it names. Only other dinners can need more. */
  const moreThan = (cart: readonly TripItemRow[], want: NeededItem): NeededItem | undefined => {
    const days = [...new Set(needs.map((n) => n.plannedDinnerId))].flatMap((id) => needers.get(id)?.removedAt === null ? [needers.get(id)!] : []).sort((a, b) => a.day.localeCompare(b.day))
    // Someone can buy for fewer dinners than it names. The earliest ones get it.
    const named = new Set(cart.flatMap((i) => days.filter((d) => needs.some((n) => n.tripItemId === i.id && n.plannedDinnerId === d.id)).slice(0, boughtFor(db, i))).map((d) => d.id))
    const others = dinners.filter((d) => !named.has(d.plannedId) && d.ingredients.some((g) => foodKey(g.food) === want.foodKey)).sort((a, b) => a.day.localeCompare(b.day))
    // What is at home goes to the earliest of them.
    const short = others.slice(Math.max(0, others.length - want.needs.length))
    return planList(short, [], row.shopOn, new Set([want.foodKey])).buy.find((b) => b.foodKey === want.foodKey)
  }

  const result: Comparison = { needed: [], add: [], change: [], remove: [] }
  const used = new Set<string>()
  const isReadyMade = (key: string) => dinners.some((d) => d.readyMade?.some((r) => r.foodKey === key))
  const shortages = plan.buy.map((buy) => {
    const reserve = isReadyMade(buy.foodKey) && keep.find((k) => k.foodKey === buy.foodKey)
    return reserve ? { ...buy, amount: (buy.amount ?? 0) + (reserve.amount ?? 0), covers: buy.covers + reserve.covers } : buy
  })
  shortages.push(...keep.filter((k) => !plan.buy.some((b) => b.foodKey === k.foodKey)))
  for (const short of shortages) {
    const found = items.filter((i) => !isSaidNotBought(i) && foods.get(i.id)!.includes(short.foodKey))
    const [cart, left] = [found.filter(isBought), found.filter((i) => !isBought(i))]
    // The pantry cannot say whether these are enough: still being asked about, never counted, or swapped for something else.
    if (cart.some((i) => missing.has(i.id) || (short.needs.length === 0 && (!isFoodDepartment(db, householdId, i.department) || i.foodKey !== short.foodKey && i.swappedFrom !== null)))) {
      for (const i of left) used.add(i.id)
      result.needed.push(short)
      continue
    }
    const want = cart.length > 0 && short.needs.length > 0 && !isReadyMade(short.foodKey) ? moreThan(cart, short) : short
    if (!want) continue
    result.needed.push(want)
    const item = left.find((i) => needs.some((n) => n.tripItemId === i.id && n.foodKey === want.foodKey)) ?? left.find((i) => i.foodKey === want.foodKey) ?? left[0]
    if (!item) {
      if (!turnedDown.has(want.foodKey)) result.add.push(want)
      continue
    }
    used.add(item.id)
    const before = needs.filter((n) => n.tripItemId === item.id && n.foodKey === want.foodKey).map((n) => [n.plannedDinnerId, n.amount, n.unit]).sort()
    const after = want.needs.map((n) => [n.plannedId, n.amount, n.unit]).sort()
    const isTyped = isSetByPerson(db, householdId, item, ['amount', 'unit'])
    // Something to keep on hand belongs to no dinner, so only its amount says whether it is enough.
    const isEnough = want.needs.length > 0 || isTyped || isSame([item.amount, item.unit], [want.amount, want.unit])
    const isOptional = item.foodKey !== want.foodKey || isSetByPerson(db, householdId, item, ['isOptional']) ? item.isOptional : want.isOptional
    if (isSame(before, after) && isEnough && isOptional === item.isOptional) continue
    // After a swap or a merge, one row can also be for dinners that name another food.
    const others = shortages.filter((o) => o.foodKey !== want.foodKey && needs.some((n) => n.tripItemId === item.id && n.foodKey === o.foodKey))
    const total = others.reduce<Amount | null>((sum, o) => sum && addAmounts(sum, o), want) ?? { amount: null, unit: '' }
    const to = isTyped ? { amount: item.amount, unit: item.unit } : { amount: total.amount, unit: total.unit }
    const covers = isSetByPerson(db, householdId, item, ['covers']) ? item.covers
      : others.length > 0 ? new Set([want, ...others].flatMap((w) => w.needs.map((n) => n.plannedId))).size : want.covers
    result.change.push({ itemId: item.id, name: item.name, foodKey: want.foodKey, from: { amount: item.amount, unit: item.unit }, to, covers, isOptional, isDinnersOnly: isSame([item.amount, item.unit], [to.amount, to.unit]) })
  }

  for (const item of items) {
    if (used.has(item.id) || !item.isFromPlan || (marks.get(item.id) ?? []).length > 0) continue
    if (plan.ask.some((a) => a.foodKey === item.foodKey)) continue
    result.remove.push({ itemId: item.id, name: item.name, foodKey: item.foodKey })
  }
  const reasonFor = (gone: ListDifference['remove'][number]) => {
    const own = needs.filter((n) => n.tripItemId === gone.itemId)
    const isAtHome = plan.atHome.some((a) => a.foodKey === gone.foodKey || own.some((n) => n.foodKey === a.foodKey))
    return [own.map((n) => [n.plannedDinnerId, n.foodKey, n.amount, n.unit]).sort(), isAtHome ? 'at home' : 'not needed']
  }
  return { ...result, offers: offersIn(result, reasonFor), ask: plan.ask, dinners, atHome: plan.atHome }
}

function offersIn({ needed, add, change, remove }: Comparison, reasonFor: (gone: ListDifference['remove'][number]) => unknown): Offer[] {
  const offer = (how: Offer['how'], food: { foodKey: string; name: string }, detail: unknown, more: Partial<Offer>): Offer => ({
    key: `list:${how}:${food.foodKey}:${createHash('sha256').update(JSON.stringify(detail)).digest('hex').slice(0, 16)}`,
    how,
    foodKey: food.foodKey,
    name: food.name,
    ...more,
  })
  return [
    ...needed.flatMap((want) => {
      const wanted = want.needs.map((n) => [n.plannedId, n.amount, n.unit]).sort()
      const changed = change.find((c) => c.foodKey === want.foodKey)
      if (changed) return [offer('change', changed, [changed.itemId, changed.name, changed.from, changed.to, changed.isOptional, wanted], { want, change: changed })]
      return add.some((a) => a.foodKey === want.foodKey) ? [offer('add', want, [want.amount, want.unit, want.isOptional, wanted], { want })] : []
    }),
    ...remove.map((gone) => offer('remove', gone, [gone.itemId, gone.name, reasonFor(gone)], { itemId: gone.itemId })),
  ]
}

/** A person chose this, so making the list again keeps it. */
function isSetByPerson(db: Reader, householdId: string, item: TripItemRow, fields: string[]): boolean {
  if (!item.isFromPlan) return true
  const { mutationLog } = schema
  return (
    db
      .select({ seq: changeLog.seq })
      .from(changeLog)
      .leftJoin(mutationLog, and(eq(mutationLog.householdId, changeLog.householdId), eq(mutationLog.id, changeLog.mutationId)))
      .where(and(eq(changeLog.householdId, householdId), eq(changeLog.entity, 'tripItem'), eq(changeLog.entityId, item.id), inArray(changeLog.field, fields), eq(mutationLog.name, 'updateItem')))
      .get() !== undefined
  )
}

const everListed = (db: Reader, householdId: string, food: string) =>
  db.select().from(tripItem).where(and(eq(tripItem.householdId, householdId), eq(tripItem.foodKey, food))).orderBy(desc(tripItem.createdAt)).all()

/** Where someone last moved this food, on any list. Without that, where it was last time, or a guess. */
export function knownDepartment(db: Reader, householdId: string, food: string, name: string): string {
  const rows = everListed(db, householdId, food)
  const moved = db
    .select({ to: changeLog.after })
    .from(changeLog)
    .where(and(eq(changeLog.householdId, householdId), eq(changeLog.entity, 'tripItem'), inArray(changeLog.entityId, rows.map((r) => r.id)), eq(changeLog.field, 'department')))
    .orderBy(desc(changeLog.seq))
    .limit(1)
    .get()
  return (moved?.to as string | undefined) ?? rows[0]?.department ?? guessDepartment(name)
}

/** Store, department and price from the last time the household bought this. Nothing is made up. */
export function knownDetails(db: Reader, householdId: string, food: string, name: string, quantity: { amount: number | null; unit: string }) {
  const [last] = pricesFor(db, householdId, food, 1)
  const [before] = everListed(db, householdId, food)
  const stores = db.select().from(store).where(and(eq(store.householdId, householdId), isNull(store.removedAt), eq(store.isPreferred, true))).orderBy(store.position).all()
  const isKnownStore = (id: string | null | undefined) => id != null && stores.some((s) => s.id === id)
  const storeId = [last?.storeId, before?.storeId].find(isKnownStore) ?? stores[0]?.id ?? null
  return {
    department: knownDepartment(db, householdId, food, name),
    storeId,
    quotedCents: last && last.weightGrams === null ? Math.round(last.cents * (countOf(quantity) ?? 1)) : (last?.cents ?? null),
    priceSource: last ? priceSource(last) : '',
  }
}

function addNeeded(change: Change, tripId: string, want: NeededItem, position: number) {
  const id = randomUUID()
  // More of something already in the cart is meant, so nobody has to be asked about it.
  const [first] = itemsOnList(change.db, change.householdId, tripId).filter((i) => i.foodKey === want.foodKey)
  if (first) change.insert('checkAnswer', { id: `${tripId}:${duplicateKey(first.id, id)}`, tripId, answer: 'ignore' })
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

/** Does what is offered, or only the chosen part of it. Says how many things it did. */
export function remakeList(change: Change, row: Row<'trip'>, isChosen: (offer: Offer) => boolean = () => true): number {
  const { db, householdId } = change
  if (row.doneAt !== null) throw new RuleError('changed-since', 'Shopping is done on that list. Open it again to change it.')
  const offers = compareList(db, householdId, row, change.now).offers.filter(isChosen)
  let position = Math.max(0, ...tripItems(db, householdId, row.id).map((i) => i.position))
  for (const { want, change: changed, itemId } of offers) {
    if (itemId) change.update('tripItem', itemId, { removedAt: change.now })
    else if (changed && want) {
      const item = change.need('tripItem', changed.itemId)
      change.update('tripItem', changed.itemId, {
        amount: changed.to.amount,
        unit: changed.to.unit,
        covers: changed.covers,
        isOptional: changed.isOptional,
        quotedCents: changed.isDinnersOnly ? item.quotedCents : rescale(item, changed.to),
      })
      setNeeds(change, changed.itemId, want)
      refreshItemStock(change, changed.itemId)
    } else if (want) addNeeded(change, row.id, want, ++position)
  }
  return offers.length
}

/** Two more bags cost two more bags. A bigger weight has no known price, so the old one stays. */
function rescale(item: TripItemRow, to: { amount: number | null; unit: string }): number | null {
  const [before, after] = [countOf(item), countOf(to)]
  if (item.quotedCents === null || !before || !after || item.unit !== to.unit) return item.quotedCents
  return Math.round((item.quotedCents * after) / before)
}

export const openTrips = (db: Reader, householdId: string): Row<'trip'>[] =>
  db.select().from(trip).where(and(eq(trip.householdId, householdId), isNull(trip.removedAt), isNull(trip.doneAt))).all()

const RECIPE_LIST_CHANGES = new Set([
  'planRecipes', 'planDinner', 'planEatingOut', 'clearDay', 'moveDinner', 'setDayServings',
  'markCooked', 'undoCooked', 'rateDinner', 'undo', 'setPantryStock', 'confirmBatch', 'addPantryItem',
  'updatePantryItem', 'removePantryItem', 'makeBatch', 'undoBatch', 'markMade', 'undoMade', 'editRecipe', 'updateRecipe',
  'tickItem', 'clearItem', 'skipItem', 'updateItem', 'swapItem', 'removeItem', 'mergeItems', 'answerCheck',
  'saveReceipt', 'updateReceipt', 'confirmReceipt', 'importConfirmReceipt', 'updateReceiptLine', 'setReceiptCategory', 'confirmName', 'removeReceipt',
])

/** Reconcile generated needs caused by this change. Existing requests for manual review stay pending. */
export function afterRecipeChanges(change: Change, name: string): () => void {
  if (!RECIPE_LIST_CHANGES.has(name)) return () => {}
  const { db, householdId, now } = change
  if (name !== 'planRecipes' && !db.select({ id: plannedDinner.id }).from(plannedDinner)
    .where(and(eq(plannedDinner.householdId, householdId), isNull(plannedDinner.removedAt), isNotNull(plannedDinner.mainRecipeId))).get()) return () => {}
  const before = new Map(openTrips(db, householdId).map((row) =>
    [row.id, new Set(compareList(db, householdId, row, now).offers.map((o) => o.key))]))
  return () => {
    for (const row of openTrips(db, householdId)) {
      const previous = before.get(row.id)
      if (!previous) continue
      remakeList(change, row, (offer) => {
        if (previous.has(offer.key)) return false
        const itemId = offer.itemId ?? offer.change?.itemId
        if (!itemId) return true
        const item = change.need('tripItem', itemId)
        if (item.swappedFrom) return false
        return offer.how !== 'remove' || !isSetByPerson(db, householdId, item, ['name', 'amount', 'unit', 'covers', 'isOptional', 'storeId', 'department', 'quotedCents'])
      })
    }
  }
}

export function peopleOf(db: Reader, householdId: string) {
  return db.select({ userId: member.userId, name: member.name, position: member.position, removedAt: member.removedAt }).from(member).where(eq(member.householdId, householdId)).orderBy(member.position).all()
}

export function listItems(db: Reader, householdId: string, tripId: string): ListItem[] {
  const marks = liveMarks(db, householdId, tripId)
  const rows = itemsOnList(db, householdId, tripId)
  const needs = needsOf(db, householdId, rows.map((i) => i.id))
  const planned = whatNeeds(db, householdId)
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
    cheaper: cheaperElsewhere(db, householdId, i),
    position: i.position,
    addedBy: i.addedBy,
    marks: marks.get(i.id) ?? [],
    dinners: needs
      .filter((n) => n.tripItemId === i.id)
      .flatMap((n) => {
        const p = planned.get(n.plannedDinnerId)
        return p && p.removedAt === null ? [{ plannedId: p.id, bakingId: p.bakingId, day: p.day, name: p.name, amount: n.amount, unit: n.unit }] : []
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
    departments: departmentsOf(db, householdId),
    trip: {
      id: row.id,
      shopOn: row.shopOn,
      firstDinner: row.firstDinner,
      lastDinner: row.lastDinner,
      doneAt: row.doneAt,
      budgetCents: food ? tripBudget(db, householdId, food.id, loadPeriods(db, householdId).ofTrip(row.shopOn)) : null,
    },
    items,
    bakes: bakesOn(db, householdId, tripId).map(({ id, recipeId, name, bakedAt }) => ({ id, dinnerId: recipeId, name, bakedAt })),
    checks: row.doneAt === null ? serverChecks(db, householdId, row, now) : [],
    answered: answersOf(db, householdId, tripId).map((a) => a.id.slice(tripId.length + 1)),
  }
}

function serverChecks(db: Reader, householdId: string, row: Row<'trip'>, now: number): ServerCheck[] {
  const list = compareList(db, householdId, row, now)
  const name = new Map(list.dinners.map((d) => [d.plannedId, d.name]))
  const checks = list.offers.map(({ key, name, foodKey, how }): ServerCheck => ({ kind: 'list-change', key, title: name, dinner: '', foods: [foodKey], how }))
  for (const ask of list.ask) {
    checks.push({ kind: 'ask', key: askKey(ask.foodKey), title: `Still have ${ask.name.toLowerCase()}?`, dinner: name.get(ask.needs[0]?.plannedId ?? '') ?? '', foods: [ask.foodKey] })
  }
  const marks = liveMarks(db, householdId, row.id)
  for (const item of tripItems(db, householdId, row.id)) {
    if (statusOf(marks.get(item.id) ?? []) === 'purchased' && isMissingFromReceipt(db, householdId, item)) {
      checks.push({ kind: 'not-on-receipt', key: notOnReceiptKey(item.id), title: `${item.name} isn’t on the receipt`, dinner: '', itemId: item.id })
    }
  }
  return checks
}

export const tripsOf = (db: Reader, householdId: string) => db.select().from(trip).where(and(eq(trip.householdId, householdId), isNull(trip.removedAt))).orderBy(desc(trip.shopOn)).all()

/** The list to add to. One from a past day that was shopped is not it, even if nobody said shopping is done. */
export function nextTrip(db: Reader, householdId: string, today: string) {
  const open = tripsOf(db, householdId).filter((t) => t.doneAt === null).reverse()
  return open.find((t) => t.shopOn >= today) ?? open.findLast((t) => liveMarks(db, householdId, t.id).size === 0) ?? null
}

export function latestTrip(db: Reader, householdId: string) {
  return tripsOf(db, householdId).find((t) => t.shopOn <= today(db, householdId)) ?? null
}
