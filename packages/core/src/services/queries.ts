import { schema, type CookedRecipe } from '@planner/database'
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, like, lt, ne } from 'drizzle-orm'
import { z } from 'zod'
import {
  addDays,
  budgetShares,
  cookedRecipes,
  dayIn,
  dayRange,
  daysBetween,
  daysFrom,
  lastWeekday,
  foodKey,
  formatAmount,
  measureText,
  monthName,
  originalOf,
  planBatches,
  scaleIngredients,
  shiftPeriod,
  stepText,
  summarizeTrip,
  tripTotals,
  type Day,
  type DayChange,
  type Period,
  type PeriodKey,
} from '../domain'
import { allowances, receiptsWhere, spending, tripBudget } from './budget'
import { RuleError, type Actor, type Reader, type Row } from './change'
import { departmentsOf, hiddenDepartments } from './departments'
import { dayRating, plannedBetween, plannedMeal, ratings, type DinnerRow, type PlannedRow } from './dinners'
import { day, id, month, periodKey, servings } from './inputs'
import { itemsOnList, standIns, tripItems } from './items'
import { liveMarks, originalPlan } from './marks'
import { budgetFor, foodCategory, householdOf, loadPeriods } from './periods'
import { pricesFor } from './prices'
import { knownFoods, openReadings } from './reading'
import { currentMonth, forecastFor, payableCard } from './forecast'
import { hasBudgetGrant, needBudgetAccess } from './grants'
import { previewChange, previewInput } from './preview'
import { askOf, costedLines, methodOf, differenceOf, duplicatesOf, isTaxToCheck, linesOf, type ReceiptRow } from './receipts'
import { allRecipes, batchesAtHome, dayRecipes, recipeRatings, recipeRows, recipesOf, recipesToCook, type RecipeRow } from './recipes'
import { batchMovement, cookMovement, coversOf, findByFood, foodCategories, isInStock, isUseSoon, itemsUsed, pantryItems, type PantryRow } from './stock'
import { estimateMeals } from '../domain/family-meals'
import { compareList, latestBake, listItems, nextTrip, peopleOf, planTrip, shoppingSnapshot, tripsOf } from './trips'

const { trip, receipt, dinner, plannedDinner, recipe, recipeBatch, tripBake, usual, pantryMovement, budgetCategory, paymentCard, lender, store, preferredItem, member, session, user, oauthConsent, oauthClient, changeLog } = schema

const PLAN_DAYS = 14

interface Query<S extends z.ZodType = z.ZodType, R = unknown> {
  input: S
  run(db: Reader, actor: Actor, input: z.output<S>, now: number): R
}
const query = <S extends z.ZodType, R>(definition: Query<S, R>): Query<S, R> => definition

function toReview(db: Reader, householdId: string) {
  const drafts = receiptsWhere(db, householdId, 'draft')
  // A photo counts once it needs a person, not while it is being read.
  const readings = openReadings(db, householdId).filter((r) => r.status !== 'waiting')
  return { count: drafts.length + readings.length, totalCents: [...drafts, ...readings.map((r) => r.printed)].reduce((sum, r) => sum + (r?.totalCents ?? 0), 0) }
}

/** The current month's savings, card payments and what needs a person, worked out the same way as Budget. */
function moneyOf(db: Reader, householdId: string, now: number) {
  const month = currentMonth(db, householdId, now)
  const found = forecastFor(db, householdId, month)
  const names = new Map(db.select().from(lender).where(eq(lender.householdId, householdId)).all().map((l) => [l.id, l.name]))
  return {
    month,
    label: monthName(`${month}-01`),
    plan: found && {
      netCents: found.forecast.savings.netCents,
      goalSavingsCents: found.forecast.savings.goalSavingsCents,
      goalCents: found.plan.goalCents,
      tone: found.forecast.savings.tone,
      extraCents: found.forecast.lenders.reduce((sum, l) => sum + l.totalCents, 0),
      lenders: found.forecast.lenders.filter((l) => l.totalCents > 0).map((l) => ({ lenderId: l.lenderId, name: names.get(l.lenderId) ?? 'A removed lender', totalCents: l.totalCents })),
      gapCents: found.forecast.gapCents,
      rowsToReview: found.rows.filter((r) => r.isToReview).length,
      incomplete: found.incomplete,
      setupIssues: found.setupIssues,
      isFinal: found.isFinal,
    },
  }
}

const sumOf = (shares: ReturnType<typeof spending>) => shares.reduce((sum, s) => sum + s.cents, 0)

/** One row for each store, and for each thing a note says was bought there. */
const byStore = (shares: ReturnType<typeof spending>) =>
  [...Map.groupBy(shares, (s) => JSON.stringify([s.store, s.note])).values()].map((list) => ({
    name: list[0]!.store,
    note: list[0]!.note,
    cents: sumOf(list),
    receiptIds: [...new Set(list.map((s) => s.receiptId))],
    splits: list.flatMap((s) => s.split ?? []),
  }))

const storeNames = (db: Reader, householdId: string) => new Map(db.select().from(store).where(eq(store.householdId, householdId)).all().map((s) => [s.id, s.name]))

/** A photo that is not a receipt yet, and what is still missing to make it one. */
const readingCard = ({ id, status, printed }: ReturnType<typeof openReadings>[number], stores: ReadonlyMap<string, string>) => ({
  id,
  status,
  store: (printed?.storeId && stores.get(printed.storeId)) || (printed?.store ?? ''),
  boughtOn: printed?.boughtOn ?? null,
  totalCents: printed?.totalCents ?? null,
  missing: printed ? [...(printed.storeId ? [] : ['store' as const]), ...(printed.boughtOn ? [] : ['date' as const]), ...(printed.totalCents === null ? ['total' as const] : [])] : [],
})

const allCategories = (db: Reader, householdId: string) => db.select().from(budgetCategory).where(eq(budgetCategory.householdId, householdId)).orderBy(asc(budgetCategory.position)).all()

function budget(db: Reader, householdId: string, period: PeriodKey) {
  const shares = spending(db, householdId, period)
  const allowanceOf = allowances(db, householdId, period)
  return allCategories(db, householdId)
    .map((c) => {
      const mine = shares.filter((s) => s.categoryId === c.id)
      return { id: c.id, name: c.name, isRemoved: c.removedAt !== null, ...allowanceOf(c.id), spentCents: sumOf(mine), stores: byStore(mine) }
    })
    .filter((c) => c.spentCents !== 0 || (!c.isRemoved && c.limitCents !== null))
}

function dinnerCard(db: Reader, householdId: string, d: DinnerRow, rated: ReturnType<typeof ratings>, planned?: PlannedRow) {
  const isTrackedEasy = d.type === 'Easy' && (!planned?.mainRecipeId || d.preferredItemId !== null)
  const stock = isTrackedEasy ? findByFood(pantryItems(db, householdId), easyFood(db, householdId, d)) : undefined
  const recipes = planned?.cooked ? cookedRecipes(planned.cooked, d.id) : recipesOf(planned, d)
  const first = recipes[0] && recipeRow(db, householdId, recipes[0].recipeId)
  return {
    id: d.id,
    name: d.name,
    type: d.type,
    source: first?.source ?? '',
    isOwn: first?.isOwn ?? false,
    photoId: d.photoId,
    displayPhotoId: d.photoId ?? first?.photoId ?? null,
    photoIds: planned?.mainRecipeId ? recipes.flatMap(({ recipeId }) => recipeRow(db, householdId, recipeId)?.photoId ?? []) : [],
    servings: d.servings,
    tags: d.tags,
    rating: rated.get(d.id)?.rating ?? 0,
    isFavourite: rated.get(d.id)?.isFavourite ?? false,
    atHome: isTrackedEasy ? { count: stock?.dinnersLeft ?? 0, place: stock?.place ?? 'Freezer' } : null,
  }
}

/** A dinner's recipes as cooked, as planned for its day, or as the dinner lists them, with what a batch covers. */
function shownRecipes(db: Reader, householdId: string, planned: PlannedRow | undefined, d: DinnerRow, rows: ReadonlyMap<string, RecipeRow>, today: Day): CookedRecipe[] {
  if (planned?.cooked) return cookedRecipes(planned.cooked, d.id)
  const covered = planned && planned.removedAt === null ? recipesToCook(db, householdId, planned.day < today ? planned.day : today, planned.day).get(planned.id) : undefined
  const recipes = covered ?? planBatches([{ plannedId: d.id, day: today, servings: planned?.servings ?? d.servings, recipes: dayRecipes(rows, planned, d) }], planned ? new Map() : batchesAtHome(db, householdId)).get(d.id)!
  return recipes.map(({ recipeId, label, name, fresh, fromBatch }) => ({ recipeId, label, name, recipe: fresh, fromBatch }))
}

const recipeRow = (db: Reader, householdId: string, recipeId: string): RecipeRow | undefined =>
  db.select().from(recipe).where(and(eq(recipe.householdId, householdId), eq(recipe.id, recipeId))).get()

/** The version kept from before the first edit. */
const originalOfRecipe = ({ original }: RecipeRow) =>
  original ? { servings: original.servings, ingredients: original.recipe.ingredients.map((i) => ({ ...i, text: formatAmount(i) })), steps: original.recipe.steps.map((s) => stepText(s.text, original.recipe.ingredients)) } : null

const easyFood = (db: Reader, householdId: string, d: DinnerRow) =>
  (d.preferredItemId && db.select({ key: preferredItem.foodKey }).from(preferredItem).where(and(eq(preferredItem.householdId, householdId), eq(preferredItem.id, d.preferredItemId))).get()?.key) || foodKey(d.name)

function plannedCard(db: Reader, householdId: string, planned: PlannedRow, d: DinnerRow | null, rated: ReturnType<typeof ratings>) {
  return {
    id: planned.id,
    day: planned.day,
    servings: planned.servings,
    isCooked: planned.cookedAt !== null,
    mainRecipeId: planned.mainRecipeId,
    rating: dayRating(planned),
    isRatingRecorded: dayRating(planned) !== null || Boolean(planned.note || planned.leftovers?.length),
    dinner: d ? dinnerCard(db, householdId, d, rated, planned) : null,
  }
}

const people = (db: Reader, householdId: string) => peopleOf(db, householdId).filter((p) => p.removedAt === null).map(({ userId, name, position }) => ({ userId, name, position }))

function stockCount(item: PantryRow, size: number | null) {
  const isBatch = item.recipeId !== null
  const dinnersLeft = item.dinnersLeft ?? 0
  const mealSize = item.mealSize
  return {
    dinnersLeft, isBatch, mealSize,
    mealsLeft: isBatch ? mealSize === null ? null : dinnersLeft / mealSize : dinnersLeft,
    batchEstimate: isBatch && mealSize === null && size !== null && dinnersLeft > 0
      ? { portions: dinnersLeft, size, meals: estimateMeals(dinnersLeft, size) } : null,
  }
}

export const queries = {
  session: query({
    input: z.object({}),
    run(db, actor) {
      const me = db.select().from(member).where(and(eq(member.householdId, actor.householdId), eq(member.id, actor.memberId))).get()!
      return { memberId: me.id, userId: me.userId, name: me.name, position: me.position, theme: me.theme, mode: me.mode, weekStart: me.weekStart, householdId: actor.householdId, household: householdOf(db, actor.householdId).name, people: people(db, actor.householdId) }
    },
  }),

  home: query({
    /** Which 14 days to show: 0 holds today, -1 and 1 are the ones before and after. A day shows the ones that hold it. */
    input: z.object({ page: z.coerce.number().int().min(-60).max(60).default(0), day: day.optional() }),
    run(db, actor, input, now) {
      const { householdId } = actor
      const home = householdOf(db, householdId)
      const today = dayIn(home.timeZone, now)
      const trips = tripsOf(db, householdId)
      const last = trips.find((t) => t.shopOn <= today)
      const { weekStart } = db.select({ weekStart: member.weekStart }).from(member).where(and(eq(member.householdId, householdId), eq(member.id, actor.memberId))).get()!
      // Unless the person picked a weekday, the 14 days start on shopping day. With no trip for a while, they still always hold today.
      const start = weekStart === 'Sunday' || weekStart === 'Monday' ? lastWeekday(today, weekStart)
        : last ? addDays(last.shopOn, Math.floor(daysBetween(last.shopOn, today) / PLAN_DAYS) * PLAN_DAYS) : today
      const page = input.day ? Math.floor(daysBetween(start, input.day) / PLAN_DAYS) : input.page
      const first = addDays(start, page * PLAN_DAYS)
      const end = addDays(first, PLAN_DAYS - 1)
      const rated = ratings(db, householdId)
      const planned = plannedBetween(db, householdId, first, end)
      const shopDays = new Set(trips.map((t) => t.shopOn))
      const yesterday = plannedBetween(db, householdId, addDays(today, -1), addDays(today, -1))[0]
      const period = loadPeriods(db, householdId).containing(today)
      const next = nextTrip(db, householdId, today)
      return {
        today,
        usualServings: home.usualServings,
        period,
        month: monthName(`${period.slice(0, 7)}-01`),
        page,
        trip: next && { id: next.id, shopOn: next.shopOn },
        range: dayRange(first, end),
        gymDays: home.gymDays,
        days: daysFrom(first, PLAN_DAYS).map((d) => {
          const on = planned.find((p) => p.planned.day === d)
          return { day: d, isShoppingDay: shopDays.has(d), planned: on ? plannedCard(db, householdId, on.planned, on.dinner, rated) : null }
        }),
        askCooked: yesterday?.dinner && !yesterday.planned.cookedAt && !yesterday.planned.isCookedAnswered ? { plannedId: yesterday.planned.id, name: yesterday.dinner.name } : null,
        left: budget(db, householdId, period).filter((c) => c.limitCents !== null).map((c) => ({ id: c.id, name: c.name, limitCents: c.limitCents!, spentCents: c.spentCents, monthLimitCents: c.monthLimitCents, monthLeftCents: c.monthLeftCents })),
        toReview: toReview(db, householdId),
        money: actor.agentId && !hasBudgetGrant(db, actor) ? null : moneyOf(db, householdId, now),
      }
    },
  }),

  dinners: query({
    input: z.object({}),
    run(db, { householdId }) {
      const rated = ratings(db, householdId)
      return db.select().from(dinner).where(and(eq(dinner.householdId, householdId), isNull(dinner.removedAt))).orderBy(dinner.name).all().map((d) => dinnerCard(db, householdId, d, rated)).sort((a, b) => Number(b.type === 'Easy') - Number(a.type === 'Easy') || a.name.localeCompare(b.name))
    },
  }),

  recipes: query({
    input: z.object({}),
    run(db, { householdId }) {
      const rated = recipeRatings(db, householdId)
      const left = batchesAtHome(db, householdId)
      const stock = pantryItems(db, householdId)
      const size = householdOf(db, householdId).usualServings
      const keys = new Map(db.select().from(preferredItem).where(eq(preferredItem.householdId, householdId)).all().map((p) => [p.id, p.foodKey]))
      return allRecipes(db, householdId).map((r) => ({
        id: r.id,
        name: r.name,
        photoId: r.photoId,
        tags: r.tags,
        category: r.category,
        rating: rated.get(r.id) ?? 0,
        source: r.source,
        isOwn: r.isOwn,
        servingsLeft: left.get(r.id) ?? 0,
        stock: stock.filter((i) => i.trackBy === 'dinners' && (i.recipeId === r.id ||
          (i.recipeId === null && r.preferredItemId && i.foodKeys.includes(keys.get(r.preferredItemId) ?? ''))))
          .map((i) => ({ place: i.place, ...stockCount(i, size) })),
        bake: latestBake(db, householdId, r.id),
      }))
    },
  }),

  recipeStockPreview: query({
    input: z.object({ draft: z.string().transform((encoded, ctx) => {
      try { return JSON.parse(encoded) as unknown } catch {
        ctx.addIssue({ code: 'custom', message: 'Invalid recipe selection.' })
        return z.NEVER
      }
    }).pipe(z.object({ day, recipeIds: z.array(id), servings, size: z.int().min(1).max(50), stockLimits: z.record(id, z.number().min(0).max(50)) })) }),
    run(db, { householdId }, { draft }, now) {
      const today = dayIn(householdOf(db, householdId).timeZone, now)
      const first = draft.day < today ? draft.day : today
      const last = '9999-12-31'
      const before = recipesToCook(db, householdId, first, last)
      const after = recipesToCook(db, householdId, first, last, undefined, draft)
      const pantry = new Map(pantryItems(db, householdId).map((i) => [i.id, i]))
      return {
        recipes: (after.get(draft.day) ?? []).map(({ recipeId, fromBatch, readyMade, stock }) => ({
          recipeId, fromBatch, isReadyMade: readyMade?.isBoughtWhole ?? false,
          places: [...new Set((stock ?? []).flatMap(({ pantryItemId }) => pantry.get(pantryItemId)?.place ?? []))],
        })),
        affected: plannedBetween(db, householdId, first, last).flatMap(({ planned, dinner }) => {
          if (!dinner || planned.day === draft.day || planned.cookedAt !== null) return []
          const changed = before.get(planned.id)?.some((r) => r.fromBatch !== after.get(planned.id)?.find((a) => a.recipeId === r.recipeId)?.fromBatch)
          return changed ? [{ day: planned.day, name: dinner.name }] : []
        }),
      }
    },
  }),

  recipe: query({
    input: z.object({ recipeId: id }),
    run(db, { householdId }, { recipeId }) {
      const r = recipeRow(db, householdId, recipeId)
      if (!r) throw new RuleError('not-found', 'That recipe is no longer here.')
      const usedIn = db.select().from(dinner).where(and(eq(dinner.householdId, householdId), isNull(dinner.removedAt))).orderBy(dinner.name).all().filter((d) => d.recipes.some((on) => on.recipeId === r.id))
      return {
        rev: householdOf(db, householdId).rev,
        recipe: { id: r.id, name: r.name, servings: r.servings, source: r.source, sourceUrl: r.sourceUrl, note: r.note, tags: r.tags, photoId: r.photoId, prepAhead: r.prepAhead, measures: r.measures, category: r.category, preferredItemId: r.preferredItemId, rating: recipeRatings(db, householdId).get(r.id) ?? 0 },
        ingredients: r.recipe.ingredients.map((i) => ({ ...i, text: formatAmount(i) })),
        steps: r.recipe.steps.map((s) => ({ ...s, shown: stepText(s.text, r.recipe.ingredients) })),
        original: originalOfRecipe(r),
        usedIn: usedIn.map((d) => ({ dinnerId: d.id, name: d.name })),
        servingsLeft: batchesAtHome(db, householdId).get(r.id) ?? 0,
        stock: pantryItems(db, householdId).filter((i) => i.trackBy === 'dinners' && i.recipeId === r.id)
          .map((i) => ({ place: i.place, ...stockCount(i, householdOf(db, householdId).usualServings) })),
        bake: latestBake(db, householdId, r.id),
      }
    },
  }),

  /** The breakfasts and snacks to pick from, with what is at home and on the next list. */
  usuals: query({
    input: z.object({}),
    run(db, { householdId }, _, now) {
      const today = dayIn(householdOf(db, householdId).timeZone, now)
      const next = nextTrip(db, householdId, today)
      const onList = new Set(next ? tripItems(db, householdId, next.id).filter((i) => i.removedAt === null).map((i) => i.foodKey) : [])
      const pantry = pantryItems(db, householdId)
      const status = (name: string) => {
        const stock = findByFood(pantry, foodKey(name))
        const isAtHome = isInStock(stock)
        return { isAtHome, isOnList: onList.has(foodKey(name)), stock: isAtHome ? { pantryItemId: stock!.id, trackBy: stock!.trackBy, dinnersLeft: stock!.dinnersLeft, level: stock!.level } : null }
      }
      const food = (name: string) => ({ name, ...status(name) })
      const byFood = <T extends { food: string }>(list: T[]) => list.filter((i, at) => list.findIndex((o) => foodKey(o.food) === foodKey(i.food)) === at)
      const library = recipeRows(db, householdId)
      const breakfast = (u: Row<'usual'>) => {
        const recipes = (u.recipes ?? []).flatMap(({ recipeId, label }) => {
          const r = library.get(recipeId)
          return r ? [{ recipeId, label, name: r.name, measures: r.measures, servings: r.servings, ingredients: r.recipe.ingredients.map((i) => ({ ...i, ...status(i.food) })), steps: r.recipe.steps }] : []
        })
        const ingredients = recipes.flatMap((r) => r.ingredients)
        return {
          id: u.id,
          area: 'Breakfast' as const,
          name: u.name,
          photoId: u.photoId,
          recipes,
          missing: byFood(ingredients.filter((i) => !i.isOptional && !i.isAtHome)).map((i) => i.food),
          foods: byFood(ingredients).map((i) => food(i.food)),
          /** Kept only so an app open from before breakfasts moved into recipes still shows them. */
          own: food(u.name),
          /** Kept only so an app open from before breakfasts moved into recipes still shows them. */
          kinds: [] as never[],
        }
      }
      const snack = (u: Row<'usual'>) => ({
        id: u.id,
        area: 'Snacks' as const,
        name: u.name,
        photoId: u.photoId,
        own: food(u.name),
        kinds: u.kinds.map((k) => {
          const foods = k.foods.map(food)
          return { name: k.name, foods, missing: foods.filter((f) => !f.isAtHome).map((f) => f.name) }
        }),
      })
      const isReady = (u: ReturnType<typeof breakfast> | ReturnType<typeof snack>) =>
        u.area === 'Breakfast' ? u.missing.length === 0 : u.own.isAtHome || u.kinds.some((k) => k.missing.length === 0)
      const items = db.select().from(usual).where(and(eq(usual.householdId, householdId), isNull(usual.removedAt))).all().map((u) => (u.area === 'Breakfast' ? breakfast(u) : snack(u)))
      return {
        trip: next ? { id: next.id, shopOn: next.shopOn } : null,
        items: items.sort((a, b) => Number(isReady(b)) - Number(isReady(a)) || a.name.localeCompare(b.name)),
      }
    },
  }),

  /** What is left after making a batch, or a recipe from a trip: the recipe first, then what it was made from. */
  batch: query({
    input: z.object({ batchId: id }),
    run(db, { householdId }, { batchId }) {
      const batch = db.select().from(recipeBatch).where(and(eq(recipeBatch.householdId, householdId), eq(recipeBatch.id, batchId), isNull(recipeBatch.removedAt))).get()
      // A recipe made from a trip is counted like a batch, under its trip bake's id.
      const made = batch ? undefined : db.select().from(tripBake).where(and(eq(tripBake.householdId, householdId), eq(tripBake.id, batchId), isNull(tripBake.removedAt), isNotNull(tripBake.bakedAt))).get()
      const recipeId = batch?.recipeId ?? made?.recipeId
      const r = recipeId && recipeRow(db, householdId, recipeId)
      if (!r) throw new RuleError('not-found', 'That batch is no longer here.')
      const moved = new Set(db.select({ itemId: pantryMovement.pantryItemId }).from(pantryMovement).where(and(eq(pantryMovement.householdId, householdId), like(pantryMovement.id, `${batchMovement(batchId, '')}%`))).all().map((m) => m.itemId))
      const isBatch = (i: { recipeId: string | null }) => i.recipeId === r.id
      const left = pantryItems(db, householdId).filter((i) => moved.has(i.id) && i.trackBy === 'dinners').sort((a, b) => Number(isBatch(b)) - Number(isBatch(a)))
      const size = householdOf(db, householdId).usualServings
      return { batchId, name: r.name, isFromTrip: made !== undefined, usualServings: size, left: left.map((i) => ({ pantryItemId: i.id, name: i.name, ...stockCount(i, size) })) }
    },
  }),

  dinner: query({
    input: z.object({ dinnerId: id.optional(), plannedId: id.optional() }).refine((i) => i.dinnerId ?? i.plannedId, 'Choose a dinner.'),
    run(db, { householdId }, input, now) {
      const planned = input.plannedId ? db.select().from(plannedDinner).where(and(eq(plannedDinner.householdId, householdId), eq(plannedDinner.id, input.plannedId))).get() : undefined
      const d = planned ? plannedMeal(db, planned) : input.dinnerId
        ? db.select().from(dinner).where(and(eq(dinner.householdId, householdId), eq(dinner.id, input.dinnerId))).get() : undefined
      if (!d || (input.plannedId && !planned)) throw new RuleError('not-found', 'That dinner is no longer here.')

      const today = dayIn(householdOf(db, householdId).timeZone, now)
      const servings = planned?.cooked?.servings ?? planned?.servings ?? d.servings
      const trips = planned ? tripsOf(db, householdId).filter((t) => t.doneAt === null && t.firstDinner <= planned.day && planned.day <= t.lastDinner) : []
      const list = trips[0] ? listItems(db, householdId, trips[0].id) : []
      const atHome = new Set(
        (trips[0] ? compareList(db, householdId, trips[0], now) : planTrip(db, householdId, { firstDinner: planned?.day ?? '9999-01-01', lastDinner: planned?.day ?? '9999-01-01' }, now).plan).atHome
          .filter((a) => a.plannedId === planned?.id)
          .map((a) => a.foodKey),
      )
      const swapped = standIns(db, householdId).filter((s) => s.plannedId === planned?.id)
      for (const s of swapped) if (atHome.has(foodKey(s.name))) atHome.add(s.food)
      const boughtInstead = (food: string) => swapped.find((s) => s.food === foodKey(food))?.name ?? null
      const history = db
        .select()
        .from(plannedDinner)
        .where(and(eq(plannedDinner.householdId, householdId), planned?.mainRecipeId ? eq(plannedDinner.mainRecipeId, planned.mainRecipeId) : eq(plannedDinner.dinnerId, d.id), isNull(plannedDinner.removedAt)))
        .orderBy(desc(plannedDinner.day))
        .all()
        .filter((p) => p.cookedAt !== null)
      const isOnList = (food: string) => list.some((l) => l.foodKey === food || l.dinners.some((n) => n.plannedId === planned?.id && hasNeed(db, householdId, l.id, n.plannedId, food)))
      const rows = recipeRows(db, householdId)
      const rated = recipeRatings(db, householdId)
      const changes = (planned?.dayChanges ?? {}) as Record<string, DayChange>
      return {
        rev: householdOf(db, householdId).rev,
        dinner: { ...dinnerCard(db, householdId, d, ratings(db, householdId), planned), note: d.note },
        recipes: shownRecipes(db, householdId, planned, d, rows, today).map((r) => {
          const row = rows.get(r.recipeId)
          // The amounts a day changed are compared with the recipe at as many servings as are made fresh.
          const base = changes[r.recipeId] && row ? { ...row.recipe, ingredients: scaleIngredients(row.recipe.ingredients, row.servings, servings - r.fromBatch) } : null
          return {
            recipeId: r.recipeId,
            label: r.label,
            name: r.name,
            source: row?.source ?? '',
            sourceUrl: row?.sourceUrl ?? '',
            prepAhead: row?.prepAhead ?? null,
            measures: row?.measures ?? 'loose',
            rating: rated.get(r.recipeId) ?? 0,
            servings: row?.servings ?? servings,
            fromBatch: r.fromBatch,
            ingredients: r.recipe.ingredients.map((i) => ({
              ...i,
              text: formatAmount(i),
              was: originalOf(i, base),
              boughtInstead: boughtInstead(i.food),
              isAtHome: atHome.has(foodKey(i.food)),
              isOnList: isOnList(foodKey(i.food)),
            })),
            steps: r.recipe.steps.map((s) => ({ ...s, shown: stepText(s.text, r.recipe.ingredients) })),
            original: row ? originalOfRecipe(row) : null,
            isChangedForDay: changes[r.recipeId] !== undefined,
          }
        }),
        planned: planned ? { id: planned.id, day: planned.day, mainRecipeId: planned.mainRecipeId, recipeIds: recipesOf(planned, d).length ? (planned.recipes ?? d.recipes).map((r) => r.recipeId) : [], isCooked: planned.cookedAt !== null, isRemoved: planned.removedAt !== null } : null,
        servings,
        isOnOpenList: trips.length > 0,
        history: history.map((p) => ({ plannedId: p.id, day: p.day, rating: dayRating(p), note: p.note })),
      }
    },
  }),

  rating: query({
    input: z.object({ plannedId: id }),
    run(db, { householdId }, { plannedId }) {
      const planned = db.select().from(plannedDinner).where(and(eq(plannedDinner.householdId, householdId), eq(plannedDinner.id, plannedId), isNull(plannedDinner.removedAt))).get()
      const d = planned && plannedMeal(db, planned)
      if (!planned || !d) throw new RuleError('not-found', 'That dinner is no longer here.')
      const isEasy = !planned.mainRecipeId && d.type === 'Easy'
      const made: CookedRecipe[] = planned.cooked
        ? cookedRecipes(planned.cooked, d.id)
        : dayRecipes(recipeRows(db, householdId), planned, d).map(({ recipeId, label, name, recipe: fresh }) => ({ recipeId, label, name, recipe: fresh, fromBatch: 0 }))
      const previousRatings: Record<string, number> = {}
      let previousRating: number | null = null
      // A saved form has a ratings map, even when the household cleared every star.
      if (planned.cookedAt && planned.ratings === null && planned.rating === null) {
        if (isEasy) {
          previousRating = db.select({ rating: plannedDinner.rating }).from(plannedDinner)
            .where(and(eq(plannedDinner.householdId, householdId), eq(plannedDinner.dinnerId, d.id),
              lt(plannedDinner.day, planned.day), isNotNull(plannedDinner.cookedAt), isNull(plannedDinner.removedAt), isNotNull(plannedDinner.rating)))
            .orderBy(desc(plannedDinner.day)).limit(1).get()?.rating ?? null
        } else {
          const previous = recipeRatings(db, householdId, planned.day)
          for (const { recipeId } of made) {
            const stars = previous.get(recipeId)
            if (stars) previousRatings[recipeId] = stars
          }
        }
      }
      const foods = [
        ...(isEasy ? [easyFood(db, householdId, d)] : []),
        ...made.flatMap((r) => [...r.recipe.ingredients.map((i) => foodKey(i.food)), ...(r.readyMadeShortfall ? [r.readyMadeShortfall.foodKey] : [])]),
      ]
      const pantry = pantryItems(db, householdId)
      const consumed = new Set(db.select({ pantryItemId: pantryMovement.pantryItemId }).from(pantryMovement)
        .where(and(eq(pantryMovement.householdId, householdId), like(pantryMovement.id, `${cookMovement(planned.id, '')}%`)))
        .all().map((m) => m.pantryItemId))
      const matching = itemsUsed(db, planned, foods, pantry)
      const left = pantry.filter((i) => i.trackBy === 'dinners' && (consumed.has(i.id) || matching.has(i)))
      return {
        plannedId,
        dinnerId: d.id,
        name: d.name,
        isEasy,
        isRecipeMeal: planned.mainRecipeId !== null,
        leftovers: planned.leftovers ?? [],
        isCooked: planned.cookedAt !== null,
        previousRating,
        previousRatings,
        rating: planned.rating,
        recipes: isEasy ? [] : made.map(({ recipeId, label, name }) => ({ recipeId, label, name, rating: planned.ratings?.[recipeId] ?? null })),
        note: planned.note,
        left: left.map((i) => ({ pantryItemId: i.id, name: i.name, ...stockCount(i, householdOf(db, householdId).usualServings) })),
      }
    },
  }),

  pantry: query({
    input: z.object({}),
    run(db, { householdId }, _, now) {
      const home = householdOf(db, householdId)
      const today = dayIn(home.timeZone, now)
      const dinners = plannedBetween(db, householdId, today, addDays(today, 60)).filter((p) => p.dinner && !p.planned.cookedAt)
      const recipes = recipesToCook(db, householdId, today, addDays(today, 60))
      const usedOn = ({ planned, dinner: d }: (typeof dinners)[number]): string[] => [
        ...(!planned.mainRecipeId && d!.type === 'Easy' ? [easyFood(db, householdId, d!)] : []),
        ...(recipes.get(planned.id) ?? []).flatMap((r) => [
          ...r.fresh.ingredients.map((g) => foodKey(g.food)),
          ...(r.readyMade?.isBoughtWhole ? [r.readyMade.foodKey] : []),
        ]),
      ]
      const swapped = standIns(db, householdId)
      const foods = new Map(dinners.map((p) => [p, usedOn(p).map((food) => foodKey(swapped.find((s) => s.plannedId === p.planned.id && s.food === food)?.name ?? food))]))
      return {
        usualServings: home.usualServings,
        items: pantryItems(db, householdId)
          .filter((i) => (i.trackBy === 'dinners' ? (i.dinnersLeft ?? 0) > 0 : i.level === 'in' || i.level === 'low'))
          .map((i) => ({
            id: i.id,
            name: i.name,
            place: i.place,
            trackBy: i.trackBy,
            ...stockCount(i, home.usualServings),
            level: i.level ?? 'in',
            isUseSoon: isUseSoon(db, i),
            note: i.note,
            usedBy: dinners
              .filter((p) => (i.recipeId ? (recipes.get(p.planned.id) ?? []).some((r) => r.stock?.some((source) => source.pantryItemId === i.id)) : foods.get(p)!.some((food) => i.foodKeys.includes(food))))
              .map(({ planned, dinner: d }) => ({ plannedId: planned.id, day: planned.day, name: d!.name })),
          })),
      }
    },
  }),

  trips: query({
    input: z.object({}),
    run(db, { householdId }, _, now) {
      const periods = loadPeriods(db, householdId)
      const food = foodCategory(db, householdId)
      const today = dayIn(householdOf(db, householdId).timeZone, now)
      const all = tripsOf(db, householdId)
      const card = (t: Row<'trip'>) => {
        const items = listItems(db, householdId, t.id)
        return { id: t.id, shopOn: t.shopOn, firstDinner: t.firstDinner, lastDinner: t.lastDinner, itemCount: items.length, ...tripTotals(items), budgetCents: food ? tripBudget(db, householdId, food.id, periods.ofTrip(t.shopOn)) : null }
      }
      const last = all[0]
      return {
        today,
        open: all.filter((t) => t.doneAt === null).map(card).reverse(),
        earlier: all.filter((t) => t.doneAt !== null).map((t) => ({ id: t.id, shopOn: t.shopOn })),
        next: last && last.shopOn >= addDays(today, -PLAN_DAYS) ? { shopOn: addDays(last.shopOn, PLAN_DAYS), firstDinner: addDays(last.lastDinner, 1), lastDinner: addDays(last.lastDinner, PLAN_DAYS) } : { shopOn: today, firstDinner: addDays(today, 1), lastDinner: addDays(today, PLAN_DAYS - 1) },
      }
    },
  }),

  tripDinners: query({
    input: z.object({ first: day, last: day }),
    run(db, { householdId }, { first, last }) {
      const planned = first <= last ? plannedBetween(db, householdId, first, last) : []
      return {
        dayCount: Math.max(0, daysBetween(first, last) + 1),
        dinners: planned.map(({ planned: p, dinner: d }) => ({
          plannedId: p.id, day: p.day, name: d?.name ?? 'Eating out', type: d?.type ?? null, servings: p.servings,
          mealSize: p.mealSize, stockLimits: p.stockLimits ?? {}, isCooked: p.cookedAt !== null, isEatingOut: !d,
          mainRecipeId: p.mainRecipeId ?? recipesOf(p, d ?? undefined).find((r) => r.label.toLowerCase() === 'main')?.recipeId ?? recipesOf(p, d ?? undefined)[0]?.recipeId ?? null,
          recipeIds: (p.recipes ?? d?.recipes ?? []).map((r) => r.recipeId),
        })),
      }
    },
  }),

  listChanges: query({
    input: z.object({ tripId: id }),
    run(db, { householdId }, { tripId }, now) {
      const row = tripsOf(db, householdId).find((t) => t.id === tripId)
      if (!row) throw new RuleError('not-found', 'That trip is no longer here.')
      const { add, change, remove, offers } = compareList(db, householdId, row, now)
      return { add: add.map((a) => ({ name: a.name, text: measureText(a, 'exact') })), change: change.map((c) => ({ name: c.name, from: measureText(c.from, 'exact'), to: measureText(c.to, 'exact'), isDinnersOnly: c.isDinnersOnly })), remove, keys: offers.map((o) => o.key) }
    },
  }),

  shopping: query({
    input: z.object({ tripId: id }),
    run: (db, actor, { tripId }, now) => shoppingSnapshot(db, actor, tripId, now),
  }),

  receipts: query({
    input: z.object({}),
    run(db, { householdId }) {
      const stores = storeNames(db, householdId)
      const categories = new Map(db.select().from(budgetCategory).where(eq(budgetCategory.householdId, householdId)).all().map((c) => [c.id, c.name]))
      const food = foodCategories(db, householdId)
      const card = (r: ReceiptRow) => {
        const lines = linesOf(db, householdId, r.id)
        return { id: r.id, store: stores.get(r.storeId)!, boughtOn: r.boughtOn, totalCents: r.totalCents, itemCount: lines.length, differenceCents: differenceOf(db, r), isTaxToCheck: isTaxToCheck(db, r), toNameCount: r.isRead ? lines.filter((l) => askOf(l, r, food) !== null).length : 0, categories: [...new Set(lines.map((l) => categories.get(l.categoryId ?? r.categoryId)!))], isPhotoMissing: r.photoId === null, photoProblem: r.photoProblem, tripId: r.tripId }
      }
      const drafts = receiptsWhere(db, householdId, 'draft').map(card)
      const confirmed = receiptsWhere(db, householdId, 'confirmed').map(card)
      const waiting = new Set(drafts.map((r) => r.tripId))
      return {
        readings: openReadings(db, householdId).map((r) => readingCard(r, stores)),
        drafts,
        confirmed,
        summaries: tripsOf(db, householdId).filter((t) => confirmed.some((r) => r.tripId === t.id)).map((t) => ({ tripId: t.id, shopOn: t.shopOn, isReady: !waiting.has(t.id) })),
      }
    },
  }),

  /** What was read from a photo that still needs its store, date or total. */
  reading: query({
    input: z.object({ readingId: id }),
    run(db, { householdId }, { readingId }) {
      const found = openReadings(db, householdId).find((r) => r.id === readingId)
      if (!found) throw new RuleError('not-found', 'That photo is no longer here.')
      return { ...readingCard(found, storeNames(db, householdId)), photoId: found.id, printed: found.printed }
    },
  }),

  receipt: query({
    input: z.object({ receiptId: id }),
    run(db, actor, { receiptId }) {
      const { householdId } = actor
      // A chat without full budget access gets the receipt as it was before the money plan: no debit or credit, no debt left after the month.
      const isMoneyShown = !actor.agentId || hasBudgetGrant(db, actor)
      const r = db.select().from(receipt).where(and(eq(receipt.householdId, householdId), eq(receipt.id, receiptId), isNull(receipt.removedAt))).get()
      if (!r) throw new RuleError('not-found', 'That receipt is no longer here.')
      const stores = storeNames(db, householdId)
      const items = r.tripId ? itemsOnList(db, householdId, r.tripId) : []
      const byId = new Map(items.map((i) => [i.id, i]))
      const periods = loadPeriods(db, householdId)
      const lines = costedLines(db, r)
      const food = foodCategories(db, householdId)
      const usedCategories = new Set([r.categoryId, ...lines.map((l) => l.categoryId)])
      const [byDate, byTrip] = [periods.containing(r.boughtOn), periods.ofTrip(r.boughtOn)]
      return {
        id: r.id,
        version: r.version,
        status: r.status,
        store: stores.get(r.storeId)!,
        storeId: r.storeId,
        boughtOn: r.boughtOn,
        totalCents: r.totalCents,
        taxCents: r.taxCents,
        discountCents: r.discountCents,
        differenceCents: differenceOf(db, r),
        isRead: r.isRead,
        isTaxToCheck: isTaxToCheck(db, r),
        /** Names to pick from, sent only when a line needs one. */
        foods: lines.some((l) => askOf(l, r, food) === 'name') ? knownFoods(db, householdId) : [],
        categoryId: r.categoryId,
        period: periods.get(r.period),
        /** The two pay periods a draft can be for when it was bought just before the second one starts. Null when there is nothing to ask. */
        periodsToAsk: r.status === 'draft' && !r.isPeriodChosen && byDate !== byTrip ? [periods.get(byDate), periods.get(byTrip)] : null,
        periodChoices: [-2, -1, 0, 1, 2].map((n) => periods.get(shiftPeriod(r.period, n))),
        cardId: r.cardId,
        /** Credit shares that fall in a later month than the receipt's, so its month's payment leaves them owing. */
        ...(isMoneyShown && { unpaidAfterMonthCents: methodOf(db, householdId, r.cardId)?.kind === 'credit' ? lines.flatMap((l) => budgetShares(l.cost.totalCents, r.period, l.splitPeriods)).filter((s) => s.period.slice(0, 7) > r.period.slice(0, 7)).reduce((sum, s) => sum + s.cents, 0) : 0 }),
        photoId: r.photoId,
        photoProblem: r.photoProblem,
        note: r.note,
        tripId: r.tripId,
        duplicates: duplicatesOf(db, r).map((d) => ({ id: d.id, store: stores.get(d.storeId)!, boughtOn: d.boughtOn, totalCents: d.totalCents, photoId: d.photoId, status: d.status, lines: linesOf(db, householdId, d.id).map((l) => ({ name: l.name, cents: l.cents })) })),
        lines: lines.map((l) => {
          const item = l.tripItemId ? byId.get(l.tripItemId) : undefined
          return {
            id: l.id, rawText: l.rawText, name: l.name, isNameUnsure: l.isNameUnsure, ask: askOf(l, r, food), count: l.count, amount: l.amount, unit: l.unit, weightGrams: l.weightGrams, unitPriceCents: l.unitPriceCents,
            cents: l.cents, isTaxed: l.isTaxed, categoryId: l.categoryId, kind: l.kind, covers: item ? coversOf(item, [l]) : (l.covers ?? Math.max(1, Math.round(l.count))), splitPeriods: l.splitPeriods, budgetNote: l.budgetNote, totalCents: l.cost.totalCents,
            item: item ? { id: item.id, name: item.name, quotedCents: item.quotedCents, storeId: item.storeId, store: item.storeId ? stores.get(item.storeId)! : null, text: formatAmount(item) } : null,
          }
        }),
        items: items.map((i) => ({ id: i.id, name: i.name, store: i.storeId ? stores.get(i.storeId)! : null, text: formatAmount(i) })),
        /** A removed budget stays here while this receipt uses it. */
        categories: db.select().from(budgetCategory).where(eq(budgetCategory.householdId, householdId)).orderBy(budgetCategory.position).all().filter((c) => c.removedAt === null || usedCategories.has(c.id)).map((c) => ({ id: c.id, name: c.name })),
        cards: db.select().from(paymentCard).where(and(eq(paymentCard.householdId, householdId), isNull(paymentCard.removedAt))).orderBy(paymentCard.position).all().map((c) => ({ id: c.id, name: c.name, ...(isMoneyShown && { kind: c.kind }) })),
      }
    },
  }),

  tripSummary: query({
    input: z.object({ tripId: id }),
    run(db, { householdId }, { tripId }) {
      const row = tripsOf(db, householdId).find((t) => t.id === tripId)
      if (!row) throw new RuleError('not-found', 'That trip is no longer here.')
      const stores = storeNames(db, householdId)
      const food = foodCategories(db, householdId)
      const merged = new Map(db.select({ id: schema.tripItem.id, into: schema.tripItem.mergedInto }).from(schema.tripItem).where(and(eq(schema.tripItem.householdId, householdId), eq(schema.tripItem.tripId, tripId))).all().map((i) => [i.id, i.into]))
      const planned = originalPlan(db, householdId, tripId) ?? tripItems(db, householdId, tripId).filter((i) => i.removedAt === null)
      const onTrip = receiptsWhere(db, householdId, 'confirmed').filter((r) => r.tripId === tripId)
      const lines = onTrip.flatMap((r) => costedLines(db, r).filter((l) => food.has(l.categoryId ?? r.categoryId)).map((l) => ({ ...l, store: stores.get(r.storeId)!, isAsking: r.isRead && askOf(l, r, food) !== null })))
      const ids = new Set(planned.map((p) => p.id))
      // A line matched to the kept item also answers for the one that was merged into it.
      const plannedId = (itemId: string | null) => (itemId === null || ids.has(itemId) ? itemId : ([...merged].find(([from, into]) => into === itemId && ids.has(from))?.[0] ?? itemId))
      const summary = summarizeTrip(
        planned.map((p) => ({ id: p.id, name: p.name, amount: p.amount, unit: p.unit, storeId: p.storeId, quotedCents: p.quotedCents })),
        lines.map((l) => ({ id: l.id, name: l.name, store: l.store, cents: l.cost.cents, taxCents: l.cost.taxCents, count: l.count, itemId: l.isAsking ? null : plannedId(l.tripItemId), kind: l.kind, extraCount: l.extraCount })),
      )
      const periodOf = new Map(onTrip.map((r) => [r.id, r.period]))
      const splits = new Map(lines.map((l) => [l.id, { periods: l.splitPeriods, totalCents: l.cost.totalCents, firstPeriod: periodOf.get(l.receiptId)! }]))
      const periods = loadPeriods(db, householdId)
      const category = foodCategory(db, householdId)
      return {
        trip: { id: row.id, shopOn: row.shopOn },
        budgetCents: category ? tripBudget(db, householdId, category.id, periods.ofTrip(row.shopOn)) : null,
        waiting: receiptsWhere(db, householdId, 'draft').filter((r) => r.tripId === tripId).length,
        plannedCount: planned.length,
        ...summary,
        groups: summary.groups.map((g) => ({ ...g, entries: g.entries.map((e) => ({ ...e, split: e.lineId ? splits.get(e.lineId) : undefined })) })),
      }
    },
  }),

  budget: query({
    input: z.object({ period: periodKey.optional() }),
    run(db, { householdId }, input, now) {
      const periods = loadPeriods(db, householdId)
      const current = periods.containing(dayIn(householdOf(db, householdId).timeZone, now))
      const period = input.period ?? current
      return {
        period: periods.get(period),
        current,
        previous: shiftPeriod(period, -1),
        next: shiftPeriod(period, 1),
        toReview: toReview(db, householdId),
        categories: budget(db, householdId, period),
        starts: [-1, 0, 1, 2].map((n) => periods.get(shiftPeriod(period, n))),
      }
    },
  }),

  /** Both halves of a month together. */
  budgetMonth: query({
    input: z.object({ month: month.optional() }),
    run(db, { householdId }, input, now) {
      const periods = loadPeriods(db, householdId)
      const current = periods.containing(dayIn(householdOf(db, householdId).timeZone, now))
      const [first, second] = [1, 2].map((half) => periods.get(`${input.month ?? current.slice(0, 7)}-${half}`)) as [Period, Period]
      const [inFirst, inSecond] = [spending(db, householdId, first.key), spending(db, householdId, second.key)]
      const allowanceOf = allowances(db, householdId, first.key)
      return {
        label: monthName(`${first.key.slice(0, 7)}-01`),
        range: dayRange(first.startsOn, second.endsOn),
        currentPeriod: current,
        halves: [first.key, second.key],
        previous: shiftPeriod(first.key, -1).slice(0, 7),
        next: shiftPeriod(second.key, 1).slice(0, 7),
        toReview: toReview(db, householdId),
        categories: allCategories(db, householdId)
          .map((c) => {
            const halves = [inFirst, inSecond].map((shares) => shares.filter((s) => s.categoryId === c.id))
            const { monthLimitCents, monthLeftCents } = allowanceOf(c.id)
            return { id: c.id, name: c.name, isRemoved: c.removedAt !== null, limitCents: monthLimitCents, leftCents: monthLeftCents, spentCents: sumOf(halves.flat()), halfCents: halves.map(sumOf), stores: byStore(halves.flat()) }
          })
          .filter((c) => c.spentCents !== 0 || (!c.isRemoved && c.limitCents !== null)),
      }
    },
  }),

  /** A month's money plan for the household's own screens. Never sent to an agent without the budget grant. */
  budgetPlan: query({
    input: z.object({ month: month.optional() }),
    run(db, actor, input, now) {
      needBudgetAccess(db, actor)
      const { householdId } = actor
      const current = currentMonth(db, householdId, now)
      const shown = input.month ?? current
      const found = forecastFor(db, householdId, shown)
      const cards = db.select().from(paymentCard).where(eq(paymentCard.householdId, householdId)).orderBy(paymentCard.position).all()
      const lenders = db.select().from(lender).where(eq(lender.householdId, householdId)).orderBy(lender.position).all()
      const started = db.select({ id: schema.budgetMonth.id }).from(schema.budgetMonth).where(eq(schema.budgetMonth.householdId, householdId)).all().map((m) => m.id).sort()
      return {
        month: shown,
        label: monthName(`${shown}-01`),
        current,
        previous: shiftPeriod(`${shown}-1`, -1).slice(0, 7),
        next: shiftPeriod(`${shown}-2`, 1).slice(0, 7),
        isStarted: found !== null,
        /** The month a new start copies from. */
        copiesFrom: started.filter((m) => m < shown).at(-1) ?? null,
        toReview: toReview(db, householdId),
        plan: found && { ...found.plan, rows: found.rows, rowsToReview: found.rows.filter((r) => r.isToReview).length },
        forecast: found && { ...found.forecast, reserves: [...found.forecast.reserves].map(([lenderId, cents]) => ({ lenderId, cents })) },
        incomplete: found?.incomplete ?? [],
        setupIssues: found?.setupIssues ?? [],
        /** False while a receipt lacks its payment or the set-up leaves a figure counted twice or unpaid. */
        isFinal: found?.isFinal ?? true,
        cards: cards.filter((c) => c.removedAt === null || found?.plan.advanceCardId === c.id || found?.plan.chargingCardId === c.id).map((c) => ({ id: c.id, name: c.name, kind: c.kind, lenderId: c.lenderId, isPayable: payableCard(db, householdId, c.id) !== undefined })),
        lenders: lenders.filter((l) => l.removedAt === null || found?.forecast.lenders.some((p) => p.lenderId === l.id)).map((l) => ({ id: l.id, name: l.name })),
      }
    },
  }),

  /** Old and new values of a change nobody has made yet. */
  budgetPreview: query({
    input: previewInput,
    run(db, actor, input) {
      needBudgetAccess(db, actor)
      return previewChange(db, actor.householdId, input)
    },
  }),

  settings: query({
    input: z.object({}),
    run(db, { householdId }, _, now) {
      const home = householdOf(db, householdId)
      const periods = loadPeriods(db, householdId)
      const current = periods.containing(dayIn(home.timeZone, now))
      // In a second half, this month's first half can still be given an amount, as what it left carries over.
      const offered = (current.endsWith('-2') ? [-1, 0, 1, 2, 3, 4] : [0, 1, 2, 3, 4]).map((n) => shiftPeriod(current, n))
      const live = <T extends { removedAt: number | null }>(rows: T[]) => rows.filter((r) => r.removedAt === null)
      const categories = live(db.select().from(budgetCategory).where(eq(budgetCategory.householdId, householdId)).orderBy(budgetCategory.position).all())
      const saved = db.select().from(schema.budgetAmount).where(eq(schema.budgetAmount.householdId, householdId)).all()
      return {
        household: home.name,
        timeZone: home.timeZone,
        dinnerTime: home.dinnerTime,
        usualServings: home.usualServings,
        dinnersPerWeek: home.dinnersPerWeek,
        gymDays: home.gymDays,
        favouriteSources: home.favouriteSources,
        departments: departmentsOf(db, householdId),
        hiddenDepartments: hiddenDepartments(db, householdId),
        nonFoodDepartments: ['Household', ...home.nonFoodDepartments],
        agentNote: home.agentNote,
        agentAccess: home.agentAccess,
        periodDays: { first: home.firstPeriodDay, second: home.secondPeriodDay },
        currentPeriod: current,
        periods: offered.map((key) => periods.get(key)),
        /** Each budget's amounts are saved from these periods, so an edit from an earlier one stops at the next, such as each half of a started month. */
        budgets: categories.map((c) => ({ id: c.id, name: c.name, isFood: c.isFood, role: c.role, amounts: Object.fromEntries(offered.map((key) => [key, budgetFor(db, householdId, c.id, key)])), savedFrom: saved.filter((a) => a.categoryId === c.id).map((a) => a.fromPeriod).sort() })),
        cards: live(db.select().from(paymentCard).where(eq(paymentCard.householdId, householdId)).orderBy(paymentCard.position).all()).map((c) => ({ id: c.id, name: c.name, isUsual: c.isUsual, kind: c.kind, lenderId: c.lenderId })),
        lenders: live(db.select().from(lender).where(eq(lender.householdId, householdId)).orderBy(lender.position).all()).map((l) => ({ id: l.id, name: l.name })),
        homeChargerStoreId: db.select().from(store).where(and(eq(store.householdId, householdId), eq(store.isHomeCharger, true))).get()?.id ?? null,
        stores: live(db.select().from(store).where(and(eq(store.householdId, householdId), eq(store.isPreferred, true))).orderBy(store.position).all()).map((s) => ({ id: s.id, name: s.name, bestFor: s.bestFor, loyalty: s.loyalty })),
        items: live(db.select().from(preferredItem).where(eq(preferredItem.householdId, householdId)).orderBy(preferredItem.name).all()).map((p) => ({ id: p.id, name: p.name, prefer: p.prefer, avoid: p.avoid, isOnlyPreferred: p.isOnlyPreferred, keepOnHand: p.keepOnHand })),
      }
    },
  }),

  householdPeople: query({
    input: z.object({}),
    run(db, actor) {
      const members = db.select({ member, email: user.email }).from(member).innerJoin(user, eq(user.id, member.userId)).where(and(eq(member.householdId, actor.householdId), isNull(member.removedAt))).orderBy(member.position).all()
      const userIds = members.map((m) => m.member.userId)
      const sessions = db.select().from(session).where(and(inArray(session.userId, userIds), gt(session.expiresAt, new Date()))).orderBy(desc(session.updatedAt)).all()
      return {
        name: householdOf(db, actor.householdId).name,
        people: members.map(({ member: m, email }) => ({ memberId: m.id, name: m.name, position: m.position, email, isMe: m.id === actor.memberId, devices: sessions.filter((s) => s.userId === m.userId).map((s) => ({ id: s.id, name: deviceName(s.userAgent), usedAt: s.updatedAt.getTime() })) })),
      }
    },
  }),

  agents: query({
    input: z.object({}),
    run(db, { householdId, userId }) {
      return db
        .select({ userId: member.userId, clientId: oauthClient.clientId, name: oauthClient.name, person: member.name, connectedAt: oauthConsent.createdAt })
        .from(oauthConsent)
        .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
        .innerJoin(member, eq(member.userId, oauthConsent.userId))
        .where(and(eq(member.householdId, householdId), isNull(member.removedAt)))
        .all()
        .map((a) => ({ ...a, name: a.name ?? 'Agent', connectedAt: a.connectedAt.getTime(), isMine: a.userId === userId, hasBudgetAccess: hasBudgetGrant(db, { householdId, userId: a.userId, memberId: '', agentId: a.clientId }) }))
    },
  }),

  priceHistory: query({
    input: z.object({ food: z.string().trim().min(1).max(120) }),
    run: (db, { householdId }, { food }) => pricesFor(db, householdId, foodKey(food)),
  }),

  /** My values that someone else has replaced since a revision, so the app can say who and offer to put them back. */
  replacedSince: query({
    input: z.object({ rev: z.coerce.number().int().min(0) }),
    run(db, actor, { rev }) {
      const later = db.select().from(changeLog).where(and(eq(changeLog.householdId, actor.householdId), gt(changeLog.rev, rev), eq(changeLog.entity, 'tripItem'), inArray(changeLog.field, Object.keys(SHOWN_FIELDS)))).orderBy(asc(changeLog.seq)).limit(200).all()
      return later.flatMap((c) => {
        if (c.userId === actor.userId) return []
        const mine = db.select().from(changeLog).where(and(eq(changeLog.householdId, actor.householdId), eq(changeLog.entity, c.entity), eq(changeLog.entityId, c.entityId), eq(changeLog.field, c.field))).orderBy(desc(changeLog.seq)).all().find((o) => o.seq < c.seq)
        if (mine?.userId !== actor.userId) return []
        const item = db.select({ name: schema.tripItem.name }).from(schema.tripItem).where(and(eq(schema.tripItem.householdId, actor.householdId), eq(schema.tripItem.id, c.entityId))).get()
        const who = peopleOf(db, actor.householdId).find((p) => p.userId === c.userId)?.name ?? 'Someone'
        return [{ seq: c.seq, text: `${who} changed the ${SHOWN_FIELDS[c.field]} of ${item?.name ?? 'an item'}` }]
      })
    },
  }),
}

const SHOWN_FIELDS: Record<string, string> = { amount: 'amount', quotedCents: 'price', storeId: 'store', name: 'name', covers: 'dinners', department: 'department' }

function hasNeed(db: Reader, householdId: string, itemId: string, plannedId: string, food: string): boolean {
  const { tripItemNeed } = schema
  return db.select({ id: tripItemNeed.id }).from(tripItemNeed).where(and(eq(tripItemNeed.householdId, householdId), eq(tripItemNeed.tripItemId, itemId), eq(tripItemNeed.plannedDinnerId, plannedId), eq(tripItemNeed.foodKey, food))).get() !== undefined
}

function deviceName(userAgent: string | null): string {
  const known: [RegExp, string][] = [[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android phone'], [/Macintosh/, 'Mac'], [/Windows/, 'Windows computer'], [/Linux/, 'Linux computer']]
  return known.find(([pattern]) => pattern.test(userAgent ?? ''))?.[1] ?? 'Another device'
}

export type QueryName = keyof typeof queries
export type QueryResult<N extends QueryName> = ReturnType<(typeof queries)[N]['run']>
