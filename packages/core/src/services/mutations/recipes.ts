import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, eq, gt, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'
import {
  changeForDay,
  cookedRecipes,
  editRecipe,
  foodKey,
  isDayChangeEmpty,
  keepForDay,
  linkStep,
  longDate,
  normalUnit,
  recipeForDay,
  scaleDayChange,
  scaleIngredients,
  type DayChange,
  type Recipe,
} from '../../domain'
import { RuleError, type Change, type Entity } from '../change'
import { recipesOf } from '../recipes'
import { amount, id, name, note, prepAhead, servings, tags, unit, webAddress } from '../inputs'
import { today } from '../periods'
import { mutation } from '../runner'
import { pantryItemFor } from '../stock'
import { peopleOf } from '../trips'

const { dinner, plannedDinner, recipe: recipeTable, trip, tripBake, usual, changeLog, mutationLog } = schema

const partId = z.string().min(1).max(60)

export const recipeInput = z.object({
  ingredients: z
    .array(z.object({ id: partId.optional(), food: name, amount: amount.default(null), unit: unit.default(''), isOptional: z.boolean().optional() }))
    .max(80),
  steps: z.array(z.object({ id: partId.optional(), text: z.string().trim().min(1).max(4000), minutes: z.number().positive().max(6000).nullish() })).max(60),
})

export const details = { source: z.string().trim().max(120), sourceUrl: webAddress, note, photoId: id.nullable() }

/** A dinner's recipes in order. Labels such as Main, Side or Sauce are free text. */
export const recipeEntry = z.object({ label: z.string().trim().min(1).max(40), recipeId: id })
export const recipeList = z.array(recipeEntry).max(10)

/**
 * A step that is as it was opened is linked only to ingredients that are new or just got their amount.
 * Another one can have the amount of the step by chance, or the step uses only part of it.
 */
function toRecipe(input: z.output<typeof recipeInput>, opened?: Recipe): Recipe {
  const isAsOpened = (step: { id?: string; text: string }) => opened?.steps.some((o) => o.id === step.id && o.text === step.text)
  const ids = [...input.ingredients, ...input.steps].flatMap((p) => p.id ?? [])
  if (new Set(ids).size !== ids.length) throw new RuleError('bad-input', 'Two parts of the recipe have the same id.')
  const ingredients = input.ingredients.map((i) => ({
    id: i.id ?? randomUUID(),
    food: i.food,
    amount: i.amount,
    unit: normalUnit(i.unit),
    ...(i.isOptional && { isOptional: true }),
  }))
  const filledIn = ingredients.filter((i) => !opened?.ingredients.some((o) => o.id === i.id && o.food === i.food && o.amount !== null))
  return { ingredients, steps: input.steps.map((s) => ({ id: s.id ?? randomUUID(), text: isAsOpened(s) ? linkStep(s.text, filledIn, ingredients) : linkStep(s.text, ingredients), ...(s.minutes && { minutes: s.minutes }) })) }
}

/** "asian" and "Asian" are one tag, on dinners and recipes alike, spelled the way the household first wrote it. */
export function oneSpelling(change: Change, typed: string[], own: { entity: 'dinner' | 'recipe'; id: string }): string[] {
  const { db, householdId } = change
  const dinners = db.select({ id: dinner.id, tags: dinner.tags, createdAt: dinner.createdAt }).from(dinner).where(and(eq(dinner.householdId, householdId), isNull(dinner.removedAt))).all()
  const recipes = db.select({ id: recipeTable.id, tags: recipeTable.tags, createdAt: recipeTable.createdAt }).from(recipeTable).where(and(eq(recipeTable.householdId, householdId), isNull(recipeTable.removedAt))).all()
  const others = [...dinners.filter((d) => own.entity !== 'dinner' || d.id !== own.id), ...recipes.filter((r) => own.entity !== 'recipe' || r.id !== own.id)]
  const used = others.sort((a, b) => a.createdAt - b.createdAt).flatMap((row) => row.tags)
  const spelled = [...used, ...typed]
  return [...new Set(typed.map((tag) => spelled.find((s) => s.toLowerCase() === tag.toLowerCase())!))]
}

export function needPlanned(change: Change, plannedId: string) {
  const planned = change.need('plannedDinner', plannedId)
  if (planned.removedAt !== null) throw new RuleError('changed-since', 'That day’s dinner has changed.')
  return planned
}

export function needRecipe(change: Change, recipeId: string) {
  const found = change.need('recipe', recipeId)
  if (found.removedAt !== null) throw new RuleError('not-found', 'That recipe is no longer here.')
  return found
}

/** Every recipe must be in the library, and each goes in once. */
export function checkRecipes(change: Change, recipes: readonly { recipeId: string }[]) {
  refuseRepeats(recipes)
  for (const r of recipes) needRecipe(change, r.recipeId)
}

export function refuseRepeats(recipes: readonly { recipeId: string }[]) {
  if (new Set(recipes.map((r) => r.recipeId)).size !== recipes.length) throw new RuleError('bad-input', 'Each recipe goes in once.')
}

/** Refuses to overwrite text that changed after the person opened it, and says whose change it was. */
export function refuseIfChanged(change: Change, parts: { entity: Entity; id: string; fields: string[] }[], seenRev: number, isOverwriting: boolean) {
  if (isOverwriting) return
  for (const part of parts) {
    const later = change.db
      .select({ userId: changeLog.userId, agentId: mutationLog.agentId })
      .from(changeLog)
      .leftJoin(mutationLog, and(eq(mutationLog.householdId, changeLog.householdId), eq(mutationLog.id, changeLog.mutationId)))
      .where(and(eq(changeLog.householdId, change.householdId), eq(changeLog.entity, part.entity), eq(changeLog.entityId, part.id), inArray(changeLog.field, part.fields), gt(changeLog.rev, seenRev)))
      .get()
    if (!later) continue
    const who = later.agentId ? 'An agent' : (peopleOf(change.db, change.householdId).find((p) => p.userId === later.userId)?.name ?? 'Someone')
    throw new RuleError('changed-since', `${who} changed this recipe after you opened it.`, { who })
  }
}

export const newRecipe = z.object({
  recipeId: id,
  name,
  servings: servings.default(2),
  source: details.source.default(''),
  sourceUrl: details.sourceUrl.default(''),
  note: details.note.default(''),
  tags: tags.default([]),
  photoId: id.nullish(),
  prepAhead: prepAhead.optional(),
  category: z.enum(schema.RECIPE_CATEGORIES).nullish(),
  isStockTracked: z.boolean().optional(),
  recipe: recipeInput,
})

function stockForRecipe(change: Change, recipeName: string) {
  const { preferredItem } = schema
  const food = foodKey(recipeName)
  const existing = change.db.select().from(preferredItem).where(and(eq(preferredItem.householdId, change.householdId), eq(preferredItem.foodKey, food), isNull(preferredItem.removedAt))).get()
  const preferredItemId = existing?.id ?? randomUUID()
  if (!existing) change.insert('preferredItem', { id: preferredItemId, name: recipeName, foodKey: food, prefer: [], avoid: [], keepOnHand: 0 })
  const stock = pantryItemFor(change, recipeName, 'Frozen')
  if (stock.trackBy !== 'dinners') change.update('pantryItem', stock.id, { trackBy: 'dinners' })
  return preferredItemId
}

export function insertRecipe(change: Change, input: z.output<typeof newRecipe>) {
  const tracked = input.isStockTracked ? stockForRecipe(change, input.name) : null
  change.insert('recipe', {
    id: input.recipeId,
    name: input.name,
    servings: input.servings,
    source: input.source,
    sourceUrl: input.sourceUrl,
    isOwn: input.source === '' && input.sourceUrl === '',
    recipe: toRecipe(input.recipe),
    note: input.note,
    tags: oneSpelling(change, input.tags, { entity: 'recipe', id: input.recipeId }),
    photoId: input.photoId ?? null,
    prepAhead: input.prepAhead ?? null,
    category: input.category ?? null,
    preferredItemId: tracked,
    createdAt: change.now,
  })
}

// The schema stores each value as unknown; every one is a DayChange.
const dayChangesOf = (planned: { dayChanges: Record<string, unknown> | null }) => (planned.dayChanges ?? {}) as Record<string, DayChange>

function withDayChange(planned: { dayChanges: Record<string, unknown> | null }, recipeId: string, next: DayChange | null) {
  const { [recipeId]: _, ...others } = dayChangesOf(planned)
  const all = next && !isDayChangeEmpty(next) ? { ...others, [recipeId]: next } : others
  return Object.keys(all).length > 0 ? all : null
}

/** The recipes a day lists: as cooked, or as planned. */
function listedOn(change: Change, planned: ReturnType<typeof needPlanned>): string[] {
  if (planned.cooked) return cookedRecipes(planned.cooked, planned.dinnerId ?? planned.id).map((r) => r.recipeId)
  return recipesOf(planned, planned.dinnerId ? change.need('dinner', planned.dinnerId) : undefined).map((r) => r.recipeId)
}

export const recipeMutations = {
  addRecipe: mutation({
    area: 'dinners',
    input: newRecipe,
    run(change, input) {
      insertRecipe(change, input)
      return { recipeId: input.recipeId }
    },
  }),

  updateRecipe: mutation({
    area: 'dinners',
    input: z.object({ recipeId: id, name: name.optional(), source: details.source.optional(), sourceUrl: details.sourceUrl.optional(), note: details.note.optional(), tags: tags.optional(), photoId: details.photoId.optional(), prepAhead: prepAhead.optional(), measures: z.enum(['exact', 'loose']).optional(), category: z.enum(schema.RECIPE_CATEGORIES).nullable().optional(), isStockTracked: z.boolean().optional() }),
    run(change, { recipeId, isStockTracked, ...patch }) {
      const stored = needRecipe(change, recipeId)
      const preferredItemId = isStockTracked === undefined ? stored.preferredItemId
        : isStockTracked ? stored.preferredItemId ?? stockForRecipe(change, patch.name ?? stored.name) : null
      change.update('recipe', recipeId, { ...patch, preferredItemId, ...(patch.tags && { tags: oneSpelling(change, patch.tags, { entity: 'recipe', id: recipeId }) }) })
    },
  }),

  editRecipe: mutation({
    area: 'dinners',
    input: z.object({
      recipeId: id,
      /** The day it was opened from, if any. */
      plannedId: id.nullish(),
      /** "day" changes only that day. "all" changes the recipe in every dinner, and what had been changed for this day alone goes with it. Other days keep their own changes. */
      scope: z.enum(['all', 'day']),
      /** The number of servings it was opened with, which the typed amounts are for. */
      servings,
      /** Says that the amounts as typed are for this many servings instead. */
      serves: servings.optional(),
      recipe: recipeInput,
      seenRev: z.int().min(0),
      isOverwriting: z.boolean().default(false),
    }),
    run(change, input) {
      const stored = needRecipe(change, input.recipeId)
      const planned = input.plannedId ? needPlanned(change, input.plannedId) : null
      if (planned && !listedOn(change, planned).includes(stored.id)) throw new RuleError('changed-since', 'That day’s dinner has changed.')
      if (planned?.cookedAt && input.scope === 'day') throw new RuleError('already-cooked', 'This dinner is already cooked, so that day keeps the version you made.')
      if (input.scope === 'day' && !planned) throw new RuleError('bad-input', 'Choose the day to change.')
      refuseIfChanged(
        change,
        [{ entity: 'recipe', id: stored.id, fields: ['recipe', 'servings'] }, ...(planned ? [{ entity: 'plannedDinner' as const, id: planned.id, fields: ['dayChanges'] }] : [])],
        input.seenRev,
        input.isOverwriting,
      )

      const current = planned ? recipeForDay(stored.recipe, dayChangesOf(planned)[stored.id]) : stored.recipe
      const opened = (planned && openedWhenCooked(planned, stored.id)) || { recipe: current, servings: stored.servings }
      const shown = { ...opened.recipe, ingredients: scaleIngredients(opened.recipe.ingredients, opened.servings, input.servings) }
      const edited = toRecipe(input.recipe, shown)
      const result = editRecipe(current, shown, edited, input.servings, stored.servings)
      const { serves = input.servings } = input
      const isResized = serves !== input.servings

      if (input.scope === 'day') {
        const next = changeForDay(stored.recipe, { ...result, ingredients: scaleIngredients(result.ingredients, serves, input.servings) })
        change.update('plannedDinner', planned!.id, { dayChanges: withDayChange(planned!, stored.id, next) })
        return
      }
      const nowServes = isResized ? serves : stored.servings
      change.update('recipe', stored.id, {
        recipe: isResized ? { ...result, ingredients: scaleIngredients(result.ingredients, stored.servings, input.servings) } : result,
        servings: nowServes,
        ...(!stored.original && { original: { recipe: stored.recipe, servings: stored.servings } }),
      })
      if (planned) change.update('plannedDinner', planned.id, { dayChanges: withDayChange(planned, stored.id, null) })
      // Cooked days too: their own version can still be saved for all dates.
      const changedDays = change.db.select().from(plannedDinner).where(and(eq(plannedDinner.householdId, change.householdId), isNull(plannedDinner.removedAt))).all()
        .filter((day) => dayChangesOf(day)[stored.id])
      for (const day of changedDays) {
        const kept = keepForDay(dayChangesOf(day)[stored.id]!, stored.recipe, result)
        change.update('plannedDinner', day.id, { dayChanges: withDayChange(day, stored.id, scaleDayChange(kept, stored.servings, nowServes)) })
      }
    },
  }),

  removeRecipe: mutation({
    area: 'dinners',
    input: z.object({ recipeId: id }),
    run(change, { recipeId }) {
      if (change.need('recipe', recipeId).removedAt !== null) return
      refuseIfUsed(change, recipeId)
      change.update('recipe', recipeId, { removedAt: change.now })
    },
  }),
}

/** A cooked day shows a recipe as it was made fresh then. Saving it must not put back what was changed on the recipe since. */
function openedWhenCooked(planned: ReturnType<typeof needPlanned>, recipeId: string): { recipe: Recipe; servings: number } | null {
  if (!planned.cooked) return null
  const cooked = cookedRecipes(planned.cooked, planned.dinnerId ?? planned.id).find((r) => r.recipeId === recipeId)
  const fresh = cooked ? planned.cooked.servings - cooked.fromBatch : 0
  return cooked && fresh > 0 ? { recipe: cooked.recipe, servings: fresh } : null
}

function refuseIfUsed(change: Change, recipeId: string) {
  const { db, householdId } = change
  const lists = (recipes: readonly { recipeId: string }[] | null) => recipes?.some((r) => r.recipeId === recipeId) ?? false
  const onDinner = db.select().from(dinner).where(and(eq(dinner.householdId, householdId), isNull(dinner.removedAt))).orderBy(dinner.name).all().find((d) => lists(d.recipes))
  if (onDinner) throw new RuleError('is-used', `This recipe is in ${onDinner.name}. Take it off that dinner first.`)
  const onBreakfast = db.select().from(usual).where(and(eq(usual.householdId, householdId), isNull(usual.removedAt))).orderBy(usual.name).all().find((u) => lists(u.recipes))
  if (onBreakfast) throw new RuleError('is-used', `This recipe is in ${onBreakfast.name}. Take it off that breakfast first.`)
  const from = today(db, householdId, change.now)
  const onDay = db.select().from(plannedDinner).where(and(eq(plannedDinner.householdId, householdId), isNull(plannedDinner.removedAt), isNull(plannedDinner.cookedAt))).orderBy(plannedDinner.day).all()
    .find((p) => p.day >= from && lists(p.recipes))
  if (onDay) throw new RuleError('is-used', `This recipe is planned for ${longDate(onDay.day)}. Take it off that day first.`)
  const onTrip = db
    .select({ shopOn: trip.shopOn })
    .from(tripBake)
    .innerJoin(trip, and(eq(trip.householdId, tripBake.householdId), eq(trip.id, tripBake.tripId)))
    .where(and(eq(tripBake.householdId, householdId), eq(tripBake.recipeId, recipeId), isNull(tripBake.removedAt), isNull(tripBake.bakedAt), isNull(trip.removedAt), isNull(trip.doneAt)))
    .orderBy(trip.shopOn)
    .get()
  if (onTrip) throw new RuleError('is-used', `This recipe is on the shopping trip for ${longDate(onTrip.shopOn)}. Take it off that trip first.`)
}
