import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, eq, isNull, like } from 'drizzle-orm'
import { z } from 'zod'
import { cookedRecipes, foodKey } from '../../domain'
import { RuleError, type Change } from '../change'
import { plannedMeal } from '../dinners'
import { day, id, name, note, servings, tags } from '../inputs'
import { standIns } from '../items'
import { householdOf, today } from '../periods'
import { isListed, recipesToCook } from '../recipes'
import { mutation } from '../runner'
import { addBatch, batchItemFor, batchMovement, cookMovement, pantryItemFor, pantryItems, setMovement, takeBatch, takeCooked } from '../stock'
import { bakesOn, latestBake, nextTrip } from '../trips'
import { refuseParts } from './pantry'
import { checkRecipes, details, insertRecipe, needPlanned, needRecipe, newRecipe, oneSpelling, recipeEntry, recipeList, refuseRepeats } from './recipes'
import { householdServings, setHouseholdServings } from './settings'

const { plannedDinner, pantryMovement } = schema

const DINNER_TYPES = ['Protein', 'Vegetarian protein', 'Vegetarian', 'Carb'] as const
const stars = z.int().min(1).max(5)

/** In order. An entry with `new` adds that recipe to the library first. */
const recipesWithNew = z
  .array(recipeEntry.extend({ new: newRecipe.pick({ name: true, source: true, sourceUrl: true, recipe: true }).extend({ servings: servings.optional() }).optional() }))
  .min(1)
  .max(10)

/** Adds the `new` recipes to the library, written for these servings unless they say, and gives back the list to store. */
function addListed(change: Change, entries: z.output<typeof recipesWithNew>, servings: number) {
  const recipes = entries.map(({ label, recipeId }) => ({ label, recipeId }))
  refuseRepeats(recipes)
  for (const r of entries) {
    if (r.new) insertRecipe(change, { ...r.new, recipeId: r.recipeId, servings: r.new.servings ?? servings, note: '', tags: [] })
  }
  checkRecipes(change, recipes)
  return recipes
}

function plannedOn(change: Change, on: string) {
  return change.db.select().from(plannedDinner).where(and(eq(plannedDinner.householdId, change.householdId), eq(plannedDinner.day, on), isNull(plannedDinner.removedAt))).get()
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
      note: details.note.default(''),
      tags: tags.default([]),
      photoId: id.nullish(),
      /** In order. An entry with `new` adds that recipe to the library first, written for the dinner's servings unless it says. */
      recipes: recipesWithNew,
      /** Also plans it for this day. */
      day: day.optional(),
    }),
    run(change, input) {
      const recipes = addListed(change, input.recipes, input.servings)
      change.insert('dinner', {
        id: input.dinnerId,
        name: input.name,
        type: input.type,
        servings: input.servings,
        recipes,
        tags: oneSpelling(change, input.tags, { entity: 'dinner', id: input.dinnerId }),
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
        tags: oneSpelling(change, input.tags, { entity: 'dinner', id: input.dinnerId }),
        photoId: input.photoId ?? null,
        preferredItemId,
        createdAt: change.now,
      })
      if (input.day) setDay(change, input.day, input.dinnerId, 2)
      return { dinnerId: input.dinnerId }
    },
  }),

  /** Puts a recipe on the next shopping trip. The list offers what it needs; it never changes by itself. */
  putOnTrip: mutation({
    area: 'dinners',
    input: z.object({ bakeId: id, recipeId: id }),
    run(change, { bakeId, recipeId }) {
      needRecipe(change, recipeId)
      const next = nextTrip(change.db, change.householdId, today(change.db, change.householdId, change.now))
      if (!next) throw new RuleError('no-trip', 'Start a shopping trip first.')
      if (bakesOn(change.db, change.householdId, next.id).some((b) => b.recipeId === recipeId && b.bakedAt === null)) throw new RuleError('already-on-trip', 'It is already on this trip.')
      change.insert('tripBake', { id: bakeId, tripId: next.id, recipeId, createdAt: change.now })
      return { bakeId, tripId: next.id }
    },
  }),

  takeOffTrip: mutation({
    area: 'dinners',
    input: z.object({ bakeId: id }),
    run(change, { bakeId }) {
      const bake = change.need('tripBake', bakeId)
      if (bake.removedAt !== null) return
      if (bake.bakedAt !== null) throw new RuleError('made', 'It is already made. Undo Made it first.')
      if (change.need('trip', bake.tripId).doneAt !== null) throw new RuleError('changed-since', 'Shopping is done on that trip.')
      change.update('tripBake', bakeId, { removedAt: change.now })
    },
  }),

  /** Chooses a dinner's recipes, for every date or for one planned day. */
  setRecipes: mutation({
    area: 'dinners',
    input: z.object({ dinnerId: id, plannedId: id.nullish(), scope: z.enum(['all', 'day']), recipes: recipeList }),
    run(change, input) {
      checkRecipes(change, input.recipes)
      const dinner = change.need('dinner', input.dinnerId)
      if (input.scope === 'all' && dinner.type !== 'Easy' && input.recipes.length === 0) throw new RuleError('bad-input', 'A dinner needs at least one recipe.')
      const planned = input.plannedId ? needPlanned(change, input.plannedId) : null
      if (planned && planned.dinnerId !== dinner.id) throw new RuleError('changed-since', 'That day’s dinner has changed.')
      if (input.scope === 'day' && !planned) throw new RuleError('bad-input', 'Choose the day to change.')
      if (input.scope === 'day' && planned!.cookedAt) throw new RuleError('already-cooked', 'This dinner is already cooked, so that day keeps the version you made.')
      if (input.scope === 'day') change.update('plannedDinner', planned!.id, { recipes: input.recipes })
      else {
        change.update('dinner', dinner.id, { recipes: input.recipes })
        if (planned && !planned.cookedAt) change.update('plannedDinner', planned.id, { recipes: null })
      }
    },
  }),

  /** A whole recipe made on its own. Its ingredients come out of the pantry and its servings go in. */
  makeBatch: mutation({
    area: 'dinners',
    input: z.object({ batchId: id, recipeId: id }),
    run(change, { batchId, recipeId }) {
      const recipe = needRecipe(change, recipeId)
      change.insert('recipeBatch', { id: batchId, recipeId, foods: [...new Set(recipe.recipe.ingredients.map((i) => foodKey(i.food)))], servings: recipe.servings, madeAt: change.now, madeBy: change.actor.userId })
      takeBatch(change, change.need('recipeBatch', batchId), pantryItems(change.db, change.householdId))
      addBatch(change, batchMovement(batchId, 'made'), recipe, recipe.servings, change.now)
      return { batchId }
    },
  }),

  undoBatch: mutation({
    area: 'dinners',
    input: z.object({ batchId: id }),
    run(change, { batchId }) {
      const batch = change.need('recipeBatch', batchId)
      if (batch.removedAt !== null) return
      change.update('recipeBatch', batchId, { removedAt: change.now })
      takeBack(change, batchMovement(batchId, ''))
    },
  }),

  /**
   * Made it, for the recipe on its latest trip: one off each counted food, as a batch takes. When a
   * dinner lists the recipe, it is a batch for those dinners too.
   */
  markMade: mutation({
    area: 'dinners',
    input: z.object({ recipeId: id }),
    run(change, { recipeId }) {
      const recipe = needRecipe(change, recipeId)
      const latest = latestBake(change.db, change.householdId, recipeId)
      if (!latest) throw new RuleError('not-on-trip', 'Put it on a trip first.')
      if (latest.bakedAt !== null) throw new RuleError('made', 'It is already made. Put it on a trip again first.')
      const swapped = standIns(change.db, change.householdId).filter((s) => s.plannedId === latest.id)
      const foods = [...new Set(recipe.recipe.ingredients.map((i) => foodKey(i.food)).map((food) => foodKey(swapped.find((s) => s.food === food)?.name ?? food)))]
      change.update('tripBake', latest.id, { bakedAt: change.now, bakedBy: change.actor.userId, foods })
      takeBatch(change, { id: latest.id, foods, madeAt: change.now }, pantryItems(change.db, change.householdId))
      if (isListed(change.db, change.householdId, recipeId)) addBatch(change, batchMovement(latest.id, 'made'), recipe, recipe.servings, change.now)
      return { bakeId: latest.id }
    },
  }),

  undoMade: mutation({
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
      /** Snacks only. */
      kinds: z.array(z.object({ name, foods: z.array(name).min(1).max(20) })).max(20).default([]),
      /** Breakfasts only, in order. An entry with `new` adds that recipe to the library first, written for 2 servings unless it says. */
      recipes: recipesWithNew.optional(),
      photoId: id.nullish(),
    }),
    run(change, { usualId, recipes: entries, ...input }) {
      const key = foodKey(input.name)
      if (!key) throw new RuleError('bad-name', 'Give it a name.')
      const isBreakfast = input.area === 'Breakfast'
      if (isBreakfast && input.kinds.length > 0) throw new RuleError('bad-input', 'A breakfast is made of recipes, not kinds.')
      if (isBreakfast && !entries) throw new RuleError('bad-input', 'A breakfast needs at least one recipe.')
      if (!isBreakfast && entries) throw new RuleError('bad-input', 'A snack has kinds, not recipes.')
      const recipes = entries ? addListed(change, entries, 2) : null
      const stored = change.find('usual', usualId)
      // A saved breakfast keeps its key: a moved one has its old item's, and food tracked by level under it must stay so. A snack turned breakfast starts afresh.
      const fields = { ...input, recipes, foodKey: stored?.area === 'Breakfast' && isBreakfast ? stored.foodKey : key }
      if (stored) change.update('usual', usualId, { ...fields, removedAt: null })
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
    // Strict, so an app from before recipes moved is refused for its source, not half saved.
    input: z.strictObject({ dinnerId: id, name: name.optional(), type: z.enum(DINNER_TYPES).optional(), servings: servings.optional(), note: details.note.optional(), tags: tags.optional(), photoId: details.photoId.optional() }),
    run(change, { dinnerId, ...patch }) {
      const dinner = change.need('dinner', dinnerId)
      if (dinner.type === 'Easy' && patch.type) throw new RuleError('bad-type', 'An easy dinner has no other type.')
      change.update('dinner', dinnerId, { ...patch, ...(patch.tags && { tags: oneSpelling(change, patch.tags, { entity: 'dinner', id: dinnerId }) }) })
    },
  }),

  removeDinner: mutation({
    area: 'dinners',
    input: z.object({ dinnerId: id }),
    run(change, { dinnerId }) {
      change.need('dinner', dinnerId)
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
      return setDay(change, input.day, dinner.id, input.servings ?? dinner.servings)
    },
  }),

  planRecipes: mutation({
    area: 'dinners',
    input: z.object({ day, recipeIds: z.array(id).min(1), mainRecipeId: id, category: z.enum(schema.RECIPE_CATEGORIES).optional(), usualServings: householdServings.optional(), servings: servings.optional(), stockLimits: z.record(id, z.number().min(0).max(50)).optional() }),
    run(change, { day: on, recipeIds, mainRecipeId, category, usualServings, servings, stockLimits }) {
      const recipes = recipeIds.map((recipeId) => ({ recipeId, label: recipeId === mainRecipeId ? 'Main' : 'Side' }))
      checkRecipes(change, recipes)
      if (!recipeIds.includes(mainRecipeId)) throw new RuleError('bad-input', 'Choose the main from the recipes for this day.')
      if (stockLimits && Object.keys(stockLimits).some((recipeId) => !recipeIds.includes(recipeId))) throw new RuleError('bad-input', 'Adjust stock only for recipes on this day.')
      const main = needRecipe(change, mainRecipeId)
      const before = plannedOn(change, on)
      if (before?.cookedAt) throw new RuleError('already-cooked', 'That day’s dinner is already cooked. Undo Cooked first.')
      if (!main.category) {
        if (!category) throw new RuleError('category-required', 'Choose a category for the main recipe.')
        change.update('recipe', main.id, { category })
      }
      let mealSize = householdOf(change.db, change.householdId).usualServings
      if (mealSize === null && usualServings !== undefined) {
        if (change.actor.agentId && !householdOf(change.db, change.householdId).agentAccess.settings) {
          throw new RuleError('not-allowed', 'The household has not allowed agents to change Settings.')
        }
        setHouseholdServings(change, usualServings)
        mealSize = usualServings
      }
      const limits = stockLimits ?? Object.fromEntries(Object.entries(before?.stockLimits ?? {}).filter(([id]) => recipeIds.includes(id)))
      if (before) {
        const kept = Object.fromEntries(Object.entries(before.dayChanges ?? {}).filter(([recipeId]) => recipeIds.includes(recipeId)))
        change.update('plannedDinner', before.id, { recipes, mainRecipeId, dayChanges: kept, stockLimits: limits, ...(servings !== undefined && { servings }) })
        return { plannedId: before.id }
      }
      const plannedId = randomUUID()
      change.insert('plannedDinner', { id: plannedId, day: on, recipes, mainRecipeId, mealSize, servings: servings ?? mealSize ?? 2, stockLimits: limits })
      return { plannedId }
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
      const dinner = plannedMeal(change.db, planned)
      if (!dinner) throw new RuleError('eating-out', 'Nothing is cooked on this day.')
      if (planned.day > today(change.db, change.householdId, change.now)) throw new RuleError('too-early', 'This dinner is planned for a later day.')
      // Only this day, so it takes the batch even if an earlier day was never marked cooked.
      const made = recipesToCook(change.db, change.householdId, planned.day, planned.day).get(plannedId) ?? []
      const recipes = made.map(({ recipeId, label, name, fresh, fromBatch, readyMade }) => ({
        recipeId, label, name, recipe: fresh, fromBatch,
        ...(readyMade?.isBoughtWhole && planned.servings > fromBatch && {
          readyMadeShortfall: { foodKey: readyMade.foodKey, meals: (planned.servings - fromBatch) / readyMade.mealSize },
        }),
      }))
      // Stars from before Undo Cooked stay only for recipes still cooked that day.
      const ratings = planned.ratings && Object.fromEntries(Object.entries(planned.ratings).filter(([recipeId]) => recipes.some((r) => r.recipeId === recipeId)))
      change.update('plannedDinner', plannedId, { cookedAt: change.now, cookedBy: change.actor.userId, cooked: { name: dinner.name, servings: planned.servings, recipes }, ratings })
      takeCooked(change, change.need('plannedDinner', plannedId), pantryItems(change.db, change.householdId), made.flatMap((r) => r.stock ?? []))
    },
  }),

  undoCooked: mutation({
    area: 'dinners',
    input: z.object({ plannedId: id }),
    run(change, { plannedId }) {
      const planned = needPlanned(change, plannedId)
      if (!planned.cookedAt) return
      change.update('plannedDinner', plannedId, { cookedAt: null, cookedBy: null, cooked: null, leftovers: null })
      takeBack(change, cookMovement(plannedId, ''))
      takeBack(change, `leftover:${plannedId}:`)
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
      previousRating: stars.optional(),
      previousRatings: z.record(id, stars).optional(),
      /** Stars for the recipes named; the others keep theirs. Null clears one. */
      ratings: z.record(id, stars.nullable()).optional(),
      /** Stars for an easy dinner, which counts only for one. */
      rating: stars.nullable().optional(),
      /** Left out, the note stays as it was. */
      note: note.optional(),
      /** Corrections to what is left. A batch counts servings, which can be part of one. */
      left: z.array(z.object({ pantryItemId: id, dinnersLeft: z.number().min(0).max(99) })).max(80).default([]),
      leftovers: z.array(z.object({ recipeId: id, place: z.enum(['Fridge', 'Freezer']), meals: z.number().min(0.5).max(99).multipleOf(0.5) })).optional(),
    }),
    run(change, input) {
      const planned = needPlanned(change, input.plannedId)
      if (!planned.cookedAt) throw new RuleError('not-cooked', 'Mark the dinner as cooked before rating it.')
      if (change.actor.agentId && (input.leftovers !== undefined || input.left.length > 0) && !householdOf(change.db, change.householdId).agentAccess.pantry) {
        throw new RuleError('not-allowed', 'The household has not allowed agents to change the pantry.')
      }
      const dinner = plannedMeal(change.db, planned)
      const isEasy = !planned.mainRecipeId && dinner?.type === 'Easy'
      // An app from before recipes had their own stars still sends one rating for the whole dinner.
      if (!isEasy && input.rating !== undefined) throw new RuleError('bad-input', 'Rate each recipe of this dinner, not the dinner. An app open since before recipes needs reloading.')
      const cooked = new Set(cookedRecipes(planned.cooked!, planned.dinnerId ?? planned.id).map((r) => r.recipeId))
      if (Object.keys({ ...input.previousRatings, ...input.ratings }).some((recipeId) => !cooked.has(recipeId))) throw new RuleError('bad-input', 'Rate only the recipes cooked that day.')
      // Another phone may have saved or cleared the stars while this form was open.
      const isFirstSave = planned.ratings === null && planned.rating === null
      const ratings = Object.fromEntries(Object.entries({ ...(isFirstSave ? input.previousRatings : planned.ratings), ...input.ratings }).filter((entry): entry is [string, number] => entry[1] !== null))
      const rating = input.rating === undefined ? (isFirstSave ? input.previousRating ?? null : planned.rating) : input.rating
      change.update('plannedDinner', planned.id, { ratings, rating: isEasy ? rating : null, note: input.note ?? planned.note })
      if (input.leftovers) {
        refuseRepeats(input.leftovers)
        const size = planned.mealSize ?? householdOf(change.db, change.householdId).usualServings ?? 2
        if (input.leftovers.some((r) => !cooked.has(r.recipeId))) throw new RuleError('bad-input', 'Record leftovers only for recipes cooked that day.')
        for (const old of planned.leftovers ?? []) {
          if (!input.leftovers.some((r) => r.recipeId === old.recipeId)) setMovement(change, `leftover:${planned.id}:${old.recipeId}`, null)
        }
        for (const r of input.leftovers) {
          const item = batchItemFor(change, change.need('recipe', r.recipeId), r.place, size)
          setMovement(change, `leftover:${planned.id}:${r.recipeId}`, { pantryItemId: item.id, kind: 'bought', amount: r.meals * size, at: planned.cookedAt })
        }
        change.update('plannedDinner', planned.id, { leftovers: input.leftovers, mealSize: size })
      }
      for (const { pantryItemId, dinnersLeft } of input.left) {
        const item = change.need('pantryItem', pantryItemId)
        refuseParts(item, dinnersLeft)
        if (item.dinnersLeft === dinnersLeft) continue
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

function upcoming(change: Change, dinnerId: string) {
  return change.db
    .select()
    .from(plannedDinner)
    .where(and(eq(plannedDinner.householdId, change.householdId), eq(plannedDinner.dinnerId, dinnerId), isNull(plannedDinner.removedAt), isNull(plannedDinner.cookedAt)))
    .all()
    .filter((p) => p.day >= today(change.db, change.householdId, change.now))
}
