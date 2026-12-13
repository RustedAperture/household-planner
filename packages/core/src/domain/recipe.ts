import { type Amount, formatAmount, isUnit, NUMBER_PATTERN, parseAmount, parseNumber } from './amounts'
import { foodKey, foodWords } from './food'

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
  steps?: Record<string, Partial<Omit<Step, 'id'>> | null>
  addedSteps?: Step[]
}

/** What follows the number in "2 minutes", "2-minute", "2 to 3 hrs", "2:30", "300°" or "2-inch". None of them scale. */
const FIXED_SIZE = new RegExp(`^(?:\\s*\\(?(?:[-‐‑–—]|to|or)\\s*${NUMBER_PATTERN})?[\\s)‐‑-]*(?:(?:more|extra|full)\\s+)?(?:["”″°]|:\\d|(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|degrees?|cm|mm|inch|inches)\\b)`, 'i')

const TOKEN = /\{i:([^}]+)\}/g

export function scaleIngredients(ingredients: readonly Ingredient[], from: number, to: number): Ingredient[] {
  if (from === to) return [...ingredients]
  return ingredients.map((i) => ({ ...i, amount: i.amount === null ? null : (i.amount * to) / from }))
}

export function stepText(text: string, ingredients: readonly Ingredient[]): string {
  return text.replace(TOKEN, (_, id: string) => {
    const found = ingredients.find((i) => i.id === id)
    return found ? formatAmount(found) : ''
  })
}

/**
 * Links each amount in a typed step to its ingredient. An amount is linked only when exactly one
 * ingredient has that amount and is named soon after it, so times and pan sizes are never linked.
 */
export function linkStep(text: string, ingredients: readonly Ingredient[]): string {
  const pattern = new RegExp(`(?<![\\w{:.])${NUMBER_PATTERN}(?:\\s*[A-Za-z]+)?`, 'g')
  const linked = [...text.matchAll(TOKEN)].map((t) => [t.index, t.index + t[0].length] as const)
  return text.replace(pattern, (match, offset: number) => {
    if (linked.some(([start, end]) => start <= offset && offset < end)) return match
    const [bare] = new RegExp(`^${NUMBER_PATTERN}`).exec(match)!
    if (FIXED_SIZE.test(text.slice(offset + bare.length))) return match
    const rest = text.slice(offset + match.length)
    // "2 tbsp. olive oil" goes on after its full stop. "Cook 2 minutes. Eggs" does not.
    const sentence = (isUnit(match.slice(bare.length).trim()) ? rest.replace(/^\./, '') : rest).split(/[.;!?]/)[0]!
    const after = foodWords(sentence.split(/\s+/).slice(0, 5).join(' '))
    const isSame = (i: Ingredient, amount: Amount) =>
      i.amount !== null && amount.amount !== null && Math.abs(i.amount - amount.amount) < 0.001 && i.unit === amount.unit
    const named = (i: Ingredient, words: string[]) => foodWords(i.food).some((w) => words.includes(w))

    const withUnit = ingredients.filter((i) => isSame(i, parseAmount(match)))
    const nearest = byDistance(withUnit, after)
    if (nearest) return `{i:${nearest.id}}`

    // "2 eggs" has no unit, so the word after the number is the food itself.
    const words = foodWords(match.slice(bare.length)).concat(after)
    const unitless = ingredients.filter((i) => isSame(i, { amount: parseNumber(bare), unit: '' }) && named(i, words.slice(0, 2)))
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

export function changeForDay(dinner: Recipe, edited: Recipe): DayChange {
  const ingredients = compare(dinner.ingredients, edited.ingredients, ['food', 'amount', 'unit', 'isOptional'])
  const steps = compare(dinner.steps, edited.steps, ['text', 'minutes'])
  return {
    ...(Object.keys(ingredients.changes).length > 0 && { ingredients: ingredients.changes }),
    ...(ingredients.added.length > 0 && { addedIngredients: ingredients.added }),
    ...(Object.keys(steps.changes).length > 0 && { steps: steps.changes }),
    ...(steps.added.length > 0 && { addedSteps: steps.added }),
  }
}

function applyChanges<T extends { id: string }>(items: T[], changes: Record<string, Partial<Omit<T, 'id'>> | null> = {}, added: T[] = []): T[] {
  return [...items.filter((i) => changes[i.id] !== null).map((i) => ({ ...i, ...changes[i.id] })), ...added]
}

export function recipeForDay(dinner: Recipe, change: DayChange | null | undefined): Recipe {
  if (!change) return dinner
  return {
    ingredients: applyChanges(dinner.ingredients, change.ingredients, change.addedIngredients),
    steps: applyChanges(dinner.steps, change.steps, change.addedSteps),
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

/**
 * Puts what a person typed onto the stored recipe. Only details they changed are converted back to
 * the stored number of servings, so the rest keep their exact amounts.
 */
export function editRecipe(stored: Recipe, shown: Recipe, edited: Recipe, shownServings: number, storedServings: number): Recipe {
  const change = changeForDay(shown, edited)
  const back = <T extends { amount?: number | null }>(i: T): T => (i.amount ? { ...i, amount: (i.amount * storedServings) / shownServings } : i)
  return recipeForDay(stored, {
    ...change,
    ...(change.ingredients && { ingredients: Object.fromEntries(Object.entries(change.ingredients).map(([id, i]) => [id, i && back(i)])) }),
    ...(change.addedIngredients && { addedIngredients: change.addedIngredients.map(back) }),
  })
}

/** Forgets one-day details that were just changed for every date, so the new value shows on that day too. */
export function dropEdited(day: DayChange, change: DayChange): DayChange {
  const drop = <T extends object>(from: Record<string, T | null> = {}, edits: Record<string, object | null> = {}) =>
    Object.fromEntries(
      Object.entries(from).flatMap(([id, detail]): [string, T | null][] => {
        const edit = edits[id]
        if (edit === undefined) return [[id, detail]]
        if (edit === null || detail === null) return []
        const left = Object.entries(detail).filter(([field]) => !(field in edit))
        return left.length > 0 ? [[id, Object.fromEntries(left) as T]] : []
      }),
    )
  const ingredients = drop(day.ingredients, change.ingredients)
  const steps = drop(day.steps, change.steps)
  return {
    ...(Object.keys(ingredients).length > 0 && { ingredients }),
    ...(day.addedIngredients && { addedIngredients: day.addedIngredients }),
    ...(Object.keys(steps).length > 0 && { steps }),
    ...(day.addedSteps && { addedSteps: day.addedSteps }),
  }
}
