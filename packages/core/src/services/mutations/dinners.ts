import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, eq, gt, inArray, isNotNull, isNull, like, ne } from 'drizzle-orm'
import { z } from 'zod'
import {
  changeForDay,
  editRecipe,
  foodKey,
  isDayChangeEmpty,
  keepForDay, scaleDayChange,
  linkStep,
  normalUnit,
  recipeForDay,
  sauceFor,
  scaleIngredients,
  type DayChange,
  type Recipe,
} from '../../domain'
import { RuleError, type Change, type Entity } from '../change'
import { recipeOn, type PlannedRow } from '../dinners'
import { amount, day, id, name, note, servings, tags, unit, webAddress } from '../inputs'
import { standIns } from '../items'
import { today } from '../periods'
import { mutation } from '../runner'
import { allSauces, batchesAtHome, sauceIdsOn, toSauce } from '../sauces'
import { addBatch, batchMovement, cookMovement, findByFood, pantryItemFor, pantryItems, setMovement, takeBatch, takeCooked } from '../stock'
import { bakesOn, latestBake, nextTrip, peopleOf } from '../trips'

const { plannedDinner, pantryMovement, changeLog, mutationLog } = schema

const DINNER_TYPES = ['Protein', 'Vegetarian protein', 'Vegetarian', 'Carb'] as const
const makes = z.int().min(1).max(30)
const partId = z.string().min(1).max(60)

const recipeInput = z.object({
  ingredients: z
    .array(z.object({ id: partId.optional(), food: name, amount: amount.default(null), unit: unit.default(''), isOptional: z.boolean().optional() }))
    .max(80),
  steps: z.array(z.object({ id: partId.optional(), text: z.string().trim().min(1).max(4000), minutes: z.number().positive().max(6000).nullish() })).max(60),
})

const details = { source: z.string().trim().max(120), sourceUrl: webAddress, note, photoId: id.nullable() }

/**
 * A step that is as it was opened is linked only to ingredients that are new or just got their amount.
 * Another one can have the amount of the step by chance, or the step uses only part of it.
 */
function toRecipe(input: z.output<typeof recipeInput>, opened?: Recipe): Recipe {
  const isAsOpened = (step: { id?: string; text: string }) => opened?.steps.some((o) => o.id === step.id && o.text === step.text)
  const ids = [...input.ingredients, ...input.steps].flatMap((p) => p.id ?? [])
  if (new Set(ids).size !== ids.length) throw new RuleError('bad-input', 'Two parts of the dinner have the same id.')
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

/** "asian" and "Asian" are one tag, spelled the way the household first wrote it. */
function oneSpelling(change: Change, typed: string[], dinnerId: string): string[] {
  const used = change.db.select({ tags: schema.dinner.tags }).from(schema.dinner).where(and(eq(schema.dinner.householdId, change.householdId), ne(schema.dinner.id, dinnerId), isNull(schema.dinner.removedAt))).orderBy(schema.dinner.createdAt).all().flatMap((d) => d.tags)
  const spelled = [...used, ...typed]
  return [...new Set(typed.map((tag) => spelled.find((s) => s.toLowerCase() === tag.toLowerCase())!))]
}

function plannedOn(change: Change, on: string) {
  return change.db.select().from(plannedDinner).where(and(eq(plannedDinner.householdId, change.householdId), eq(plannedDinner.day, on), isNull(plannedDinner.removedAt))).get()
}

function needPlanned(change: Change, plannedId: string) {
  const planned = change.need('plannedDinner', plannedId)
  if (planned.removedAt !== null) throw new RuleError('changed-since', 'That day’s dinner has changed.')
  return planned
}

function needSauce(change: Change, sauceId: string) {
  const sauce = change.need('dinner', sauceId)
  if (sauce.type !== 'Sauce' || sauce.removedAt !== null) throw new RuleError('not-found', 'That sauce is no longer here.')
  return sauce
}

export function needBaking(change: Change, dinnerId: string) {
  const baking = change.need('dinner', dinnerId)
  if (baking.type !== 'Baking' || baking.removedAt !== null) throw new RuleError('not-found', 'That recipe is no longer here.')
  return baking
}

/** Refuses to overwrite text that changed after the person opened it, and says whose change it was. */
function refuseIfChanged(change: Change, parts: { entity: Entity; id: string; fields: string[] }[], seenRev: number, isOverwriting: boolean) {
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
    throw new RuleError('changed-since', `${who} changed this dinner after you opened it.`, { who })
  }
}

/** Replaces what is planned on a day. The old row is kept, so undo and old lists still know it. */
function setDay(change: Change, on: string, dinnerId: string | null, count: number) {
  const before = plannedOn(change, on)
  if (before?.cookedAt) throw new RuleError('already-cooked', 'That day’s dinner is already cooked. Undo Cooked first.')
  if (before) change.update('plannedDinner', before.id, { removedAt: change.now })
  const plannedId = randomUUID()
  change.insert('plannedDinner', { id: plannedId, day: on, dinnerId, servings: count })
  return { plannedId }
}

export const dinnerMutations = {
  addDinner: mutation({
    area: 'dinners',
    input: z.object({
      dinnerId: id,
      name,
      type: z.enum(DINNER_TYPES),
      servings: servings.default(2),
      source: details.source.default(''),
      sourceUrl: details.sourceUrl.default(''),
      note: details.note.default(''),
      tags: tags.default([]),
      photoId: id.nullish(),
      recipe: recipeInput,
      /** Also plans it for this day. */
      day: day.optional(),
    }),
    run(change, input) {
      change.insert('dinner', {
        id: input.dinnerId,
        name: input.name,
        type: input.type,
        servings: input.servings,
        tags: oneSpelling(change, input.tags, input.dinnerId),
        source: input.source,
        sourceUrl: input.sourceUrl,
        isOwn: input.source === '' && input.sourceUrl === '',
        recipe: toRecipe(input.recipe),
        note: input.note,
        photoId: input.photoId ?? null,
        createdAt: change.now,
      })
      if (input.day) setDay(change, input.day, input.dinnerId, input.servings)
      return { dinnerId: input.dinnerId }
    },
  }),

  addEasyDinner: mutation({
    area: 'dinners',
    input: z.object({
      dinnerId: id,
      name,
      brands: z.array(name).max(20).default([]),
      keepOnHand: z.int().min(0).max(20).default(1),
      atHome: z.int().min(0).max(50).default(0),
      tags: tags.default([]),
      photoId: id.nullish(),
      day: day.optional(),
    }),
    run(change, input) {
      const { preferredItem } = schema
      const food = foodKey(input.name)
      const existing = change.db.select().from(preferredItem).where(and(eq(preferredItem.householdId, change.householdId), eq(preferredItem.foodKey, food), isNull(preferredItem.removedAt))).get()
      const preferredItemId = existing?.id ?? randomUUID()
      if (existing) change.update('preferredItem', existing.id, { prefer: [...new Set([...existing.prefer, ...input.brands])], keepOnHand: input.keepOnHand })
      else change.insert('preferredItem', { id: preferredItemId, name: input.name, foodKey: food, prefer: input.brands, avoid: [], keepOnHand: input.keepOnHand })

      const stock = pantryItemFor(change, input.name, 'Frozen')
      change.update('pantryItem', stock.id, { trackBy: 'dinners' })
      setMovement(change, `count:${change.mutationId}`, { pantryItemId: stock.id, kind: 'counted', amount: input.atHome, at: change.now })
      change.insert('dinner', {
        id: input.dinnerId,
        name: input.name,
        type: 'Easy',
        tags: oneSpelling(change, input.tags, input.dinnerId),
        recipe: { ingredients: [], steps: [] },
        photoId: input.photoId ?? null,
        preferredItemId,
        createdAt: change.now,
      })
      if (input.day) setDay(change, input.day, input.dinnerId, 2)
      return { dinnerId: input.dinnerId }
    },
  }),

  addSauce: mutation({
    area: 'dinners',
    input: z.object({
      sauceId: id,
      name,
      makes,
      source: details.source.default(''),
      sourceUrl: details.sourceUrl.default(''),
      note: details.note.default(''),
      photoId: id.nullish(),
      recipe: recipeInput,
    }),
    run(change, input) {
      change.insert('dinner', {
        id: input.sauceId,
        name: input.name,
        type: 'Sauce',
        makes: input.makes,
        source: input.source,
        sourceUrl: input.sourceUrl,
        isOwn: input.source === '' && input.sourceUrl === '',
        recipe: toRecipe(input.recipe),
        note: input.note,
        photoId: input.photoId ?? null,
        createdAt: change.now,
      })
      return { sauceId: input.sauceId }
    },
  }),

  addBaking: mutation({
    area: 'dinners',
    input: z.object({
      bakingId: id,
      name,
      source: details.source.default(''),
      sourceUrl: details.sourceUrl.default(''),
      note: details.note.default(''),
      photoId: id.nullish(),
      recipe: recipeInput,
    }),
    run(change, input) {
      change.insert('dinner', {
        id: input.bakingId,
        name: input.name,
        type: 'Baking',
        source: input.source,
        sourceUrl: input.sourceUrl,
        isOwn: input.source === '' && input.sourceUrl === '',
        recipe: toRecipe(input.recipe),
        note: input.note,
        photoId: input.photoId ?? null,
        createdAt: change.now,
      })
      return { bakingId: input.bakingId }
    },
  }),

  /** Puts a baking recipe on the next shopping trip. The list offers what it needs; it never changes by itself. */
  bakeThisTrip: mutation({
    area: 'dinners',
    input: z.object({ bakeId: id, dinnerId: id }),
    run(change, { bakeId, dinnerId }) {
      needBaking(change, dinnerId)
      const next = nextTrip(change.db, change.householdId, today(change.db, change.householdId, change.now))
      if (!next) throw new RuleError('no-trip', 'Start a shopping trip first.')
      if (bakesOn(change.db, change.householdId, next.id).some((b) => b.dinnerId === dinnerId && b.bakedAt === null)) throw new RuleError('already-on-trip', 'It is already on this trip.')
      change.insert('tripBake', { id: bakeId, tripId: next.id, dinnerId, createdAt: change.now })
      return { bakeId, tripId: next.id }
    },
  }),

  takeOffTrip: mutation({
    area: 'dinners',
    input: z.object({ bakeId: id }),
    run(change, { bakeId }) {
      const bake = change.need('tripBake', bakeId)
      if (bake.removedAt !== null) return
      if (bake.bakedAt !== null) throw new RuleError('baked', 'It is already baked. Undo that first.')
      if (change.need('trip', bake.tripId).doneAt !== null) throw new RuleError('changed-since', 'Shopping is done on that trip.')
      change.update('tripBake', bakeId, { removedAt: change.now })
    },
  }),

  /** Chooses a dinner's sauces, for every date or for one planned day. */
  setSauces: mutation({
    area: 'dinners',
    input: z.object({ dinnerId: id, plannedId: id.nullish(), scope: z.enum(['all', 'day']), sauceIds: z.array(id).max(10) }),
    run(change, input) {
      const sauceIds = [...new Set(input.sauceIds)]
      for (const sauceId of sauceIds) needSauce(change, sauceId)
      const dinner = change.need('dinner', input.dinnerId)
      if (dinner.type === 'Sauce') throw new RuleError('bad-type', 'A sauce goes with a dinner, not with another sauce.')
      if (dinner.type === 'Baking') throw new RuleError('bad-type', 'Baking has no sauces.')
      const planned = input.plannedId ? needPlanned(change, input.plannedId) : null
      if (planned && planned.dinnerId !== dinner.id) throw new RuleError('changed-since', 'That day’s dinner has changed.')
      if (input.scope === 'day' && !planned) throw new RuleError('bad-input', 'Choose the day to change.')
      if (input.scope === 'day' && planned!.cookedAt) throw new RuleError('already-cooked', 'This dinner is already cooked, so that day keeps the version you made.')
      if (input.scope === 'day') change.update('plannedDinner', planned!.id, { sauceIds })
      else {
        change.update('dinner', dinner.id, { sauceIds })
        if (planned && !planned.cookedAt) change.update('plannedDinner', planned.id, { sauceIds: null })
      }
    },
  }),

  /** Sauce made on its own. Its ingredients come out of the pantry and the batch goes in. */
  makeBatch: mutation({
    area: 'dinners',
    input: z.object({ batchId: id, sauceId: id }),
    run(change, { batchId, sauceId }) {
      const sauce = needSauce(change, sauceId)
      change.insert('sauceBatch', { id: batchId, sauceId, foods: [...new Set(sauce.recipe.ingredients.map((i) => foodKey(i.food)))], makes: sauce.makes, madeAt: change.now, madeBy: change.actor.userId })
      takeBatch(change, change.need('sauceBatch', batchId), pantryItems(change.db, change.householdId))
      addBatch(change, batchMovement(batchId, 'made'), sauce.name, sauce.makes, change.now)
      return { batchId }
    },
  }),

  undoBatch: mutation({
    area: 'dinners',
    input: z.object({ batchId: id }),
    run(change, { batchId }) {
      const batch = change.need('sauceBatch', batchId)
      if (batch.removedAt !== null) return
      change.update('sauceBatch', batchId, { removedAt: change.now })
      takeBack(change, batchMovement(batchId, ''))
    },
  }),

  /** Takes one off each counted food of the recipe on its latest trip, as making a sauce batch does. */
  markBaked: mutation({
    area: 'dinners',
    input: z.object({ dinnerId: id }),
    run(change, { dinnerId }) {
      const baking = needBaking(change, dinnerId)
      const latest = latestBake(change.db, change.householdId, dinnerId)
      if (!latest) throw new RuleError('not-on-trip', 'Put it on a shopping trip first.')
      if (latest.bakedAt !== null) throw new RuleError('baked', 'It is already baked. Put it on a trip again first.')
      const swapped = standIns(change.db, change.householdId).filter((s) => s.plannedId === latest.id)
      const foods = [...new Set(baking.recipe.ingredients.map((i) => foodKey(i.food)).map((food) => foodKey(swapped.find((s) => s.food === food)?.name ?? food)))]
      change.update('tripBake', latest.id, { bakedAt: change.now, bakedBy: change.actor.userId, foods })
      takeBatch(change, { id: latest.id, foods, madeAt: change.now }, pantryItems(change.db, change.householdId))
      return { bakeId: latest.id }
    },
  }),

  undoBaked: mutation({
    area: 'dinners',
    input: z.object({ bakeId: id }),
    run(change, { bakeId }) {
      if (change.need('tripBake', bakeId).bakedAt === null) return
      change.update('tripBake', bakeId, { bakedAt: null, bakedBy: null, foods: [] })
      takeBack(change, batchMovement(bakeId, ''))
    },
  }),

  /** Adds or changes a breakfast or a snack. */
  saveUsual: mutation({
    area: 'dinners',
    input: z.object({
      usualId: id,
      area: z.enum(['Breakfast', 'Snacks']),
      name,
      kinds: z.array(z.object({ name, foods: z.array(name).min(1).max(20) })).max(20).default([]),
      photoId: id.nullish(),
    }),
    run(change, { usualId, ...input }) {
      const fields = { ...input, foodKey: foodKey(input.name) }
      if (!fields.foodKey) throw new RuleError('bad-name', 'Give it a name.')
      if (change.find('usual', usualId)) change.update('usual', usualId, { ...fields, removedAt: null })
      else change.insert('usual', { id: usualId, ...fields })
      return { usualId }
    },
  }),

  removeUsual: mutation({
    area: 'dinners',
    input: z.object({ usualId: id }),
    run(change, { usualId }) {
      change.need('usual', usualId)
      change.update('usual', usualId, { removedAt: change.now })
    },
  }),

  updateDinner: mutation({
    area: 'dinners',
    input: z.object({ dinnerId: id, makes: makes.optional(), name: name.optional(), type: z.enum(DINNER_TYPES).optional(), source: details.source.optional(), sourceUrl: details.sourceUrl.optional(), note: details.note.optional(), tags: tags.optional(), photoId: details.photoId.optional() }),
    run(change, { dinnerId, ...patch }) {
      const dinner = change.need('dinner', dinnerId)
      if (dinner.type === 'Easy' && patch.type) throw new RuleError('bad-type', 'An easy dinner has no other type.')
      if (dinner.type === 'Sauce' && patch.type) throw new RuleError('bad-type', 'A sauce cannot become a dinner.')
      if (dinner.type === 'Baking' && patch.type) throw new RuleError('bad-type', 'Baking cannot become a dinner.')
      if (dinner.type !== 'Sauce' && patch.makes) throw new RuleError('bad-type', 'Only a sauce makes several dinners.')
      if ((dinner.type === 'Sauce' || dinner.type === 'Baking') && patch.tags) throw new RuleError('bad-type', 'Only a dinner has tags.')
      change.update('dinner', dinnerId, { ...patch, ...(patch.tags && { tags: oneSpelling(change, patch.tags, dinnerId) }) })
      if (dinner.type !== 'Sauce') return
      // The batch in the pantry is found by the sauce's name, so it has to learn the new one.
      const batch = findByFood(pantryItems(change.db, change.householdId), foodKey(dinner.name))
      if (patch.name && batch) change.update('pantryItem', batch.id, { foodKeys: [...new Set([...batch.foodKeys, foodKey(patch.name)])] })
    },
  }),

  editRecipe: mutation({
    area: 'dinners',
    input: z.object({
      dinnerId: id,
      /** The day it was opened from, if any. */
      plannedId: id.nullish(),
      /** "day" changes only that day. "all" changes the dinner, and what had been changed for this day alone goes with it. Other days keep their own changes. */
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
      const dinner = change.need('dinner', input.dinnerId)
      if (dinner.type === 'Easy') throw new RuleError('bad-type', 'An easy dinner has no recipe.')
      const planned = input.plannedId ? needPlanned(change, input.plannedId) : null
      if (planned && planned.dinnerId !== dinner.id) throw new RuleError('changed-since', 'That day’s dinner has changed.')
      if (planned?.cookedAt && input.scope === 'day') throw new RuleError('already-cooked', 'This dinner is already cooked, so that day keeps the version you made.')
      if (input.scope === 'day' && !planned) throw new RuleError('bad-input', 'Choose the day to change.')
      refuseIfChanged(
        change,
        [{ entity: 'dinner', id: dinner.id, fields: ['recipe', 'servings'] }, ...(planned ? [{ entity: 'plannedDinner' as const, id: planned.id, fields: ['dayChange'] }] : [])],
        input.seenRev,
        input.isOverwriting,
      )

      const dayChange = (planned?.dayChange ?? null) as DayChange | null
      const current = planned ? recipeForDay(dinner.recipe, dayChange) : dinner.recipe
      // A cooked day shows the recipe as it was then. Saving it must not put back what was changed on the dinner since.
      const opened = planned?.cooked ?? { recipe: current, servings: dinner.servings }
      const shown = { ...opened.recipe, ingredients: scaleIngredients(opened.recipe.ingredients, opened.servings, input.servings) }
      const edited = toRecipe(input.recipe, shown)
      const result = editRecipe(current, shown, edited, input.servings, dinner.servings)
      const { serves = input.servings } = input
      const isResized = serves !== input.servings

      if (input.scope === 'day') {
        const next = changeForDay(dinner.recipe, { ...result, ingredients: scaleIngredients(result.ingredients, serves, input.servings) })
        change.update('plannedDinner', planned!.id, { dayChange: isDayChangeEmpty(next) ? null : next, ...(isResized && { servings: serves }) })
      } else {
        const nowServes = isResized ? serves : dinner.servings
        // Nobody chose the number for a day that has the dinner's own, so it follows.
        const following = isResized ? upcoming(change, dinner.id).filter((day) => day.servings === dinner.servings) : []
        change.update('dinner', dinner.id, {
          recipe: isResized ? { ...result, ingredients: scaleIngredients(result.ingredients, dinner.servings, input.servings) } : result,
          servings: nowServes,
          ...(!dinner.original && { original: { recipe: dinner.recipe, servings: dinner.servings } }),
        })
        if (planned) change.update('plannedDinner', planned.id, { dayChange: null, ...(isResized && !planned.cookedAt && { servings: serves }) })
        for (const day of following) change.update('plannedDinner', day.id, { servings: serves })
        // Cooked days too: their own version can still be saved for all dates.
        const changedDays = change.db.select().from(plannedDinner).where(and(eq(plannedDinner.householdId, change.householdId), eq(plannedDinner.dinnerId, dinner.id), isNull(plannedDinner.removedAt), isNotNull(plannedDinner.dayChange))).all()
        for (const day of changedDays) {
          const kept = keepForDay(day.dayChange as DayChange, dinner.recipe, result)
          change.update('plannedDinner', day.id, { dayChange: following.some((f) => f.id === day.id) ? kept : scaleDayChange(kept, dinner.servings, nowServes) })
        }
      }
    },
  }),

  removeDinner: mutation({
    area: 'dinners',
    input: z.object({ dinnerId: id }),
    run(change, { dinnerId }) {
      const { type } = change.need('dinner', dinnerId)
      if (type === 'Sauce') refuseIfServed(change, dinnerId)
      const days = upcoming(change, dinnerId)
      if (days.length > 0) throw new RuleError('is-planned', 'This dinner is still on the plan. Clear those days first.', { days: days.map((d) => d.day) })
      change.update('dinner', dinnerId, { removedAt: change.now })
    },
  }),

  planDinner: mutation({
    area: 'dinners',
    input: z.object({ day, dinnerId: id, servings: servings.optional() }),
    run(change, input) {
      const dinner = change.need('dinner', input.dinnerId)
      if (dinner.removedAt !== null) throw new RuleError('not-found', 'That dinner is no longer here.')
      if (dinner.type === 'Sauce') throw new RuleError('bad-type', 'A sauce goes with a dinner. Add it to one instead.')
      if (dinner.type === 'Baking') throw new RuleError('bad-type', 'Baking goes on a shopping trip, not on a day.')
      return setDay(change, input.day, dinner.id, input.servings ?? dinner.servings)
    },
  }),

  planEatingOut: mutation({
    area: 'dinners',
    input: z.object({ day }),
    run: (change, input) => setDay(change, input.day, null, 2),
  }),

  clearDay: mutation({
    area: 'dinners',
    input: z.object({ day }),
    run(change, input) {
      const planned = plannedOn(change, input.day)
      if (!planned) return
      if (planned.cookedAt) throw new RuleError('already-cooked', 'That day’s dinner is already cooked. Undo Cooked first.')
      change.update('plannedDinner', planned.id, { removedAt: change.now })
    },
  }),

  moveDinner: mutation({
    area: 'dinners',
    input: z.object({ plannedId: id, toDay: day }),
    run(change, { plannedId, toDay }) {
      const planned = needPlanned(change, plannedId)
      if (planned.day === toDay) return
      const other = plannedOn(change, toDay)
      if (planned.cookedAt || other?.cookedAt) throw new RuleError('already-cooked', 'A cooked dinner stays on its day.')
      if (other) {
        // A day holds one dinner, so this one steps aside while the two change places.
        change.update('plannedDinner', plannedId, { removedAt: change.now })
        change.update('plannedDinner', other.id, { day: planned.day })
        change.update('plannedDinner', plannedId, { day: toDay })
        change.update('plannedDinner', plannedId, { removedAt: null })
      } else change.update('plannedDinner', plannedId, { day: toDay })
      return { swappedWith: other?.id ?? null }
    },
  }),

  setDayServings: mutation({
    area: 'dinners',
    input: z.object({ plannedId: id, servings }),
    run(change, input) {
      const planned = needPlanned(change, input.plannedId)
      if (planned.cookedAt) throw new RuleError('already-cooked', 'This dinner is already cooked.')
      change.update('plannedDinner', planned.id, { servings: input.servings })
    },
  }),

  markCooked: mutation({
    area: 'dinners',
    input: z.object({ plannedId: id }),
    run(change, { plannedId }) {
      const planned = needPlanned(change, plannedId)
      if (planned.cookedAt) return
      if (!planned.dinnerId) throw new RuleError('eating-out', 'Nothing is cooked on this day.')
      if (planned.day > today(change.db, change.householdId, change.now)) throw new RuleError('too-early', 'This dinner is planned for a later day.')
      const dinner = change.need('dinner', planned.dinnerId)
      const { servings: count, ...recipe } = recipeOn(planned, dinner)
      const served = sauceIdsOn(planned, dinner).flatMap((sauceId) => {
        const sauce = change.need('dinner', sauceId)
        return sauce.removedAt === null ? [sauce] : []
      })
      const batches = batchesAtHome(change.db, change.householdId, served)
      const sauces = served.map((s) => ({ ...sauceFor(toSauce(s), count, dinner.servings), isFresh: batches.get(s.id)! <= 0 }))
      change.update('plannedDinner', plannedId, { cookedAt: change.now, cookedBy: change.actor.userId, cooked: { name: dinner.name, servings: count, recipe, ...(sauces.length > 0 && { sauces }) } })
      // A moment before the dinner, so this dinner's own share comes off it.
      for (const s of sauces) if (s.isFresh && s.makes > 1) addBatch(change, cookMovement(plannedId, `made:${s.sauceId}`), s.name, s.makes, change.now - 1)
      takeCooked(change, change.need('plannedDinner', plannedId), pantryItems(change.db, change.householdId))
    },
  }),

  undoCooked: mutation({
    area: 'dinners',
    input: z.object({ plannedId: id }),
    run(change, { plannedId }) {
      const planned = needPlanned(change, plannedId)
      if (!planned.cookedAt) return
      change.update('plannedDinner', plannedId, { cookedAt: null, cookedBy: null, cooked: null })
      takeBack(change, cookMovement(plannedId, ''))
    },
  }),

  /** The app asks once about a dinner that was not marked cooked. "No" stops it from asking again. */
  answerNotCooked: mutation({
    area: 'dinners',
    input: z.object({ plannedId: id }),
    run(change, { plannedId }) {
      needPlanned(change, plannedId)
      change.update('plannedDinner', plannedId, { isCookedAnswered: true })
    },
  }),

  rateDinner: mutation({
    area: 'dinners',
    input: z.object({
      plannedId: id,
      rating: z.int().min(1).max(5).nullable(),
      note: note.default(''),
      /** Corrections to what is left. */
      left: z.array(z.object({ pantryItemId: id, dinnersLeft: z.int().min(0).max(99) })).max(80).default([]),
    }),
    run(change, input) {
      const planned = needPlanned(change, input.plannedId)
      if (!planned.cookedAt) throw new RuleError('not-cooked', 'Mark the dinner as cooked before rating it.')
      change.update('plannedDinner', planned.id, { rating: input.rating, note: input.note })
      for (const { pantryItemId, dinnersLeft } of input.left) {
        if (change.need('pantryItem', pantryItemId).dinnersLeft === dinnersLeft) continue
        setMovement(change, `count:${change.mutationId}:${pantryItemId}`, { pantryItemId, kind: 'counted', amount: dinnersLeft, at: change.now })
      }
    },
  }),
}

/** Forgets everything one dinner or batch did to the pantry. */
function takeBack(change: Change, movementsOf: string) {
  const { db, householdId } = change
  const took = db.select().from(pantryMovement).where(and(eq(pantryMovement.householdId, householdId), like(pantryMovement.id, `${movementsOf}%`))).all()
  for (const movement of took) setMovement(change, movement.id, null)
}

function refuseIfServed(change: Change, sauceId: string) {
  const { db, householdId } = change
  const onDinner = db.select().from(schema.dinner).where(and(eq(schema.dinner.householdId, householdId), isNull(schema.dinner.removedAt))).all().find((d) => d.sauceIds.includes(sauceId))
  const onDay = db.select().from(plannedDinner).where(and(eq(plannedDinner.householdId, householdId), isNull(plannedDinner.removedAt), isNull(plannedDinner.cookedAt))).all()
    .find((p) => p.sauceIds?.includes(sauceId) && p.day >= today(db, householdId, change.now))
  const used = onDinner ?? (onDay && change.need('dinner', onDay.dinnerId!))
  if (used) throw new RuleError('is-planned', `This sauce goes with ${used.name}. Take it off that dinner first.`)
}

function upcoming(change: Change, dinnerId: string) {
  return change.db
    .select()
    .from(plannedDinner)
    .where(and(eq(plannedDinner.householdId, change.householdId), eq(plannedDinner.dinnerId, dinnerId), isNull(plannedDinner.removedAt), isNull(plannedDinner.cookedAt)))
    .all()
    .filter((p) => p.day >= today(change.db, change.householdId, change.now))
}
