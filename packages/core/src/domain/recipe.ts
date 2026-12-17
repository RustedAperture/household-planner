import { type Amount, formatAmount, isUnit, NUMBER_PATTERN, parseAmount, parseNumber } from './amounts'
import { foodKey, foodWords } from './food'
import { type Measures, measureText } from './measures'

export interface Ingredient extends Amount {
  id: string
  food: string
  isOptional?: boolean
}

export interface Step {
  id: string
  /** An amount that scales is written as {i:INGREDIENT_ID}. Every other number is plain text and never scales. */
  text: string
  minutes?: number | null
}

export interface Recipe {
  ingredients: Ingredient[]
  steps: Step[]
}

/** The details changed for one day. Anything not listed still follows the dinner. */
export interface DayChange {
  ingredients?: Record<string, Partial<Omit<Ingredient, 'id'>> | null>
  addedIngredients?: Ingredient[]
  /** Ids, when someone moved them. One that is not here comes after the rest. */
  ingredientOrder?: string[]
  steps?: Record<string, Partial<Omit<Step, 'id'>> | null>
  addedSteps?: Step[]
  /** Ids, when someone moved them. One that is not here comes after the rest. */
  stepOrder?: string[]
}

/** What follows the number in "2 minutes", "2-minute", "2 to 3 hrs", "2:30", "300°" or "2-inch". None of them scale. */
const FIXED_SIZE = new RegExp(`^(?:\\s*\\(?(?:[-‐‑–—]|to|or)\\s*${NUMBER_PATTERN})?[\\s)‐‑-]*(?:(?:more|extra|full)\\s+)?(?:["”″°]|:\\d|(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|degrees?|cm|mm|inch|inches)\\b)`, 'i')

/** What comes before the second number of "2–3 cloves". Scaling only that one would give "2–6 cloves". */
const RANGE_START = new RegExp(`${NUMBER_PATTERN}\\s*(?:[-‐‑–—]|to|or)\\s*$`, 'i')

const TOKEN = /\{i:([^}]+)\}/g

export function scaleIngredients(ingredients: readonly Ingredient[], from: number, to: number): Ingredient[] {
  if (from === to) return [...ingredients]
  return ingredients.map((i) => ({ ...i, amount: i.amount === null ? null : (i.amount * to) / from }))
}

export function stepText(text: string, ingredients: readonly Ingredient[], measures?: Measures): string {
  return text.replace(TOKEN, (_, id: string) => {
    const found = ingredients.find((i) => i.id === id)
    return found ? (measures ? measureText(found, measures) : formatAmount(found)) : ''
  })
}

/**
 * Links each amount in a typed step to its ingredient. An amount is linked only when exactly one
 * ingredient has that amount and is named soon after it, so times and pan sizes are never linked.
 * With `all`, for a step nobody touched, its full name has to follow the amount. A missed link leaves the
 * step as it was written, and a wrong one would change it later without anyone noticing.
 */
export function linkStep(text: string, ingredients: readonly Ingredient[], all?: readonly Ingredient[]): string {
  const pattern = new RegExp(`(?<![\\w{:.])${NUMBER_PATTERN}(?:\\s*[A-Za-z]+)?`, 'g')
  const linked = [...text.matchAll(TOKEN)].map((t) => [t.index, t.index + t[0].length] as const)
  return text.replace(pattern, (match, offset: number) => {
    if (linked.some(([start, end]) => start <= offset && offset < end)) return match
    const [bare] = new RegExp(`^${NUMBER_PATTERN}`).exec(match)!
    if (FIXED_SIZE.test(text.slice(offset + bare.length)) || RANGE_START.test(text.slice(0, offset))) return match
    const rest = text.slice(offset + match.length)
    // "2 tbsp. olive oil" goes on after its full stop. "Cook 2 minutes. Eggs" does not.
    const sentence = (isUnit(match.slice(bare.length).trim()) ? rest.replace(/^\./, '') : rest).split(/[.;!?]/)[0]!
    const after = foodWords(sentence.split(/\s+/).slice(0, 5).join(' '))
    const isSame = (i: Ingredient, amount: Amount) =>
      i.amount !== null && amount.amount !== null && Math.abs(i.amount - amount.amount) < 0.001 && i.unit === amount.unit
    const named = (i: Ingredient, words: string[]) => foodWords(i.food).some((w) => words.includes(w))

    const withUnit = ingredients.filter((i) => isSame(i, parseAmount(match)))
    const nearest = all ? withUnit.find((i) => i === namedInFull(all, sentence)) : byDistance(withUnit, after)
    if (nearest) return `{i:${nearest.id}}`

    // "2 eggs" has no unit, so the word after the number is the food itself.
    const words = foodWords(match.slice(bare.length)).concat(after)
    const isNamed = (i: Ingredient) => (all ? i === namedInFull(all, match.slice(bare.length) + sentence) : named(i, words.slice(0, 2)))
    const unitless = ingredients.filter((i) => isSame(i, { amount: parseNumber(bare), unit: '' }) && isNamed(i))
    return unitless.length === 1 ? `{i:${unitless[0]!.id}}${match.slice(bare.length)}` : match
  })
}

function byDistance(candidates: Ingredient[], after: string[]): Ingredient | null {
  const ranked = candidates
    .map((i) => ({ i, at: Math.min(...foodWords(i.food).map((w) => after.indexOf(w)).filter((n) => n >= 0)) }))
    .filter(({ at }) => Number.isFinite(at))
    .sort((a, b) => a.at - b.at)
  return ranked.length > 1 && ranked[0]!.at === ranked[1]!.at ? null : (ranked[0]?.i ?? null)
}

/** The only one whose full name the phrase starts with, unless it goes on with a word of another one: "rice vinegar" is not rice. */
function namedInFull(ingredients: readonly Ingredient[], phrase: string): Ingredient | null {
  const words = foodWords(phrase.split(',')[0]!)
  const named = ingredients.filter((i) => {
    const name = foodWords(i.food)
    const next = words[name.length]
    return name.length > 0 && name.every((w, n) => w === words[n]) && !ingredients.some((other) => other !== i && next && foodWords(other.food).includes(next))
  })
  return named.length === 1 ? named[0]! : null
}

const isEqual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

function changedFields<T extends { id: string }>(before: T, after: T, fields: readonly (keyof T)[]): Partial<T> | undefined {
  const changed = fields.filter((f) => !isEqual(before[f], after[f]))
  if (changed.length === 0) return undefined
  // null stands for "cleared", because JSON drops undefined and the old value would come back.
  return Object.fromEntries(changed.map((f) => [f, after[f] ?? null])) as Partial<T>
}

function compare<T extends { id: string }>(before: readonly T[], after: readonly T[], fields: readonly (keyof T)[]) {
  const changes: Record<string, Partial<T> | null> = {}
  for (const item of before) {
    const now = after.find((a) => a.id === item.id)
    const change = now ? changedFields(item, now, fields) : null
    if (change !== undefined) changes[item.id] = change
  }
  return { changes, added: after.filter((a) => !before.some((b) => b.id === a.id)) }
}

/** The ids in their new order, or undefined when the changes alone already give that order. */
function movedOrder<T extends { id: string }>(before: T[], after: T[], { changes, added }: { changes: Record<string, Partial<T> | null>; added: T[] }): string[] | undefined {
  const order = after.map((i) => i.id)
  return isEqual(order, applyChanges(before, changes, added).map((i) => i.id)) ? undefined : order
}

export function changeForDay(dinner: Recipe, edited: Recipe): DayChange {
  const ingredients = compare(dinner.ingredients, edited.ingredients, ['food', 'amount', 'unit', 'isOptional'])
  const steps = compare(dinner.steps, edited.steps, ['text', 'minutes'])
  const ingredientOrder = movedOrder(dinner.ingredients, edited.ingredients, ingredients)
  const stepOrder = movedOrder(dinner.steps, edited.steps, steps)
  return {
    ...(Object.keys(ingredients.changes).length > 0 && { ingredients: ingredients.changes }),
    ...(ingredients.added.length > 0 && { addedIngredients: ingredients.added }),
    ...(ingredientOrder && { ingredientOrder }),
    ...(Object.keys(steps.changes).length > 0 && { steps: steps.changes }),
    ...(steps.added.length > 0 && { addedSteps: steps.added }),
    ...(stepOrder && { stepOrder }),
  }
}

function applyChanges<T extends { id: string }>(items: T[], changes: Record<string, Partial<Omit<T, 'id'>> | null> = {}, added: T[] = []): T[] {
  // The same one is in both when it was kept for this day and later put back in the dinner.
  return [...items.filter((i) => changes[i.id] !== null && !added.some((a) => a.id === i.id)).map((i) => ({ ...i, ...changes[i.id] })), ...added]
}

function inOrder<T extends { id: string }>(items: T[], order: string[] | undefined): T[] {
  if (!order) return items
  const place = (i: T) => (order.includes(i.id) ? order.indexOf(i.id) : order.length)
  return items.toSorted((a, b) => place(a) - place(b))
}

export function recipeForDay(dinner: Recipe, change: DayChange | null | undefined): Recipe {
  if (!change) return dinner
  return {
    ingredients: inOrder(applyChanges(dinner.ingredients, change.ingredients, change.addedIngredients), change.ingredientOrder),
    steps: inOrder(applyChanges(dinner.steps, change.steps, change.addedSteps), change.stepOrder),
  }
}

export const isDayChangeEmpty = (change: DayChange): boolean => Object.keys(change).length === 0

/** What an ingredient was in the original dinner, for "Was 2 cloves". */
export function originalOf(ingredient: Ingredient, original: Recipe | null): string | null {
  const before = original?.ingredients.find((i) => i.id === ingredient.id)
  if (!before) return null
  if (foodKey(before.food) !== foodKey(ingredient.food)) return before.food
  return isEqual([before.amount, before.unit], [ingredient.amount, ingredient.unit]) ? null : formatAmount(before)
}

/** The amounts in a day's change are for as many servings as the dinner's own. */
export function scaleDayChange(change: DayChange, from: number, to: number): DayChange {
  if (from === to) return change
  const scale = <T extends { amount?: number | null }>(i: T): T => (i.amount ? { ...i, amount: (i.amount * to) / from } : i)
  return {
    ...change,
    ...(change.ingredients && { ingredients: Object.fromEntries(Object.entries(change.ingredients).map(([id, i]) => [id, i && scale(i)])) }),
    ...(change.addedIngredients && { addedIngredients: change.addedIngredients.map(scale) }),
  }
}

/**
 * Puts what a person typed onto the stored recipe. Only details they changed are converted back to
 * the stored number of servings, so the rest keep their exact amounts. What they changed comes back
 * if the stored recipe has lost it since.
 */
export function editRecipe(stored: Recipe, shown: Recipe, edited: Recipe, shownServings: number, storedServings: number): Recipe {
  const change = keepForDay(changeForDay(shown, edited), shown, stored)
  return recipeForDay(stored, scaleDayChange(change, shownServings, storedServings))
}

/** What was changed for one day stays on that day, also when the dinner itself loses that ingredient or step. */
export function keepForDay(day: DayChange, before: Recipe, after: Recipe): DayChange {
  const shown = recipeForDay(before, day)
  const keep = <T extends { id: string }>(items: T[], left: T[], changes: Record<string, object | null> = {}, added: T[] = []) =>
    [...added, ...items.filter((i) => changes[i.id] && ![...left, ...added].some((other) => other.id === i.id))]
  const addedIngredients = keep(shown.ingredients, after.ingredients, day.ingredients, day.addedIngredients)
  const addedSteps = keep(shown.steps, after.steps, day.steps, day.addedSteps)
  return { ...day, ...(addedIngredients.length > 0 && { addedIngredients }), ...(addedSteps.length > 0 && { addedSteps }) }
}
