import { addAmounts, type Amount } from './amounts'
import { daysBetween, type Day } from './dates'
import { foodKey, isStaple } from './food'
import type { Level } from './pantry'
import type { Ingredient } from './recipe'

export interface DinnerToCook {
  plannedId: string
  day: Day
  name: string
  ingredients: Ingredient[]
  readyMade?: { foodKey: string; name: string; missing: number }[]
}

export interface PantryStock {
  foodKeys: string[]
  trackBy: 'dinners' | 'level'
  dinnersLeft: number | null
  level: Level | null
  checkedOn: Day | null
}

export interface Need extends Amount {
  plannedId: string
  foodKey: string
}

export interface NeededItem extends Amount {
  foodKey: string
  name: string
  isOptional: boolean
  covers: number
  needs: Need[]
}

export interface ListPlan {
  buy: NeededItem[]
  /** The pantry cannot say, so the list asks "Still have it?" */
  ask: NeededItem[]
  /** Dinner and food pairs that are covered by what is at home. */
  atHome: { plannedId: string; foodKey: string }[]
}

/** After this long, "in stock" for a staple is a guess. */
const SURE_FOR_DAYS = 60

const NEVER_BOUGHT = new Set(['water'])

interface Use {
  plannedId: string
  ingredient: Ingredient
}

export function planList(dinners: readonly DinnerToCook[], pantry: readonly PantryStock[], today: Day, buyAnyway: ReadonlySet<string> = new Set()): ListPlan {
  const plan: ListPlan = { buy: [], ask: [], atHome: [] }
  const uses = new Map<string, Use[]>()
  for (const dinner of [...dinners].sort((a, b) => a.day.localeCompare(b.day))) {
    for (const ingredient of dinner.ingredients) {
      const food = foodKey(ingredient.food)
      if (!food || NEVER_BOUGHT.has(food)) continue
      const all = uses.get(food) ?? []
      const same = all.find((u) => u.plannedId === dinner.plannedId)
      // A recipe can name one food twice, such as oil for the pan and for the dressing. It is still one dinner.
      if (same) Object.assign(same.ingredient, addAmounts(same.ingredient, ingredient) ?? { amount: null, unit: '' }, { isOptional: same.ingredient.isOptional && ingredient.isOptional })
      else uses.set(food, [...all, { plannedId: dinner.plannedId, ingredient: { ...ingredient } }])
    }
  }

  for (const [food, all] of uses) {
    const stock = pantry.find((p) => p.foodKeys.includes(food))
    const isLevel = stock ? stock.trackBy === 'level' : isStaple(food)
    let toBuy = all
    let isSure = true
    if (!buyAnyway.has(food)) {
      if (isLevel) {
        const isInStock = stock?.level === 'in'
        const isFresh = stock?.checkedOn != null && daysBetween(stock.checkedOn, today) <= SURE_FOR_DAYS
        if (isInStock && isFresh) toBuy = []
        else isSure = stock?.level === 'out'
      } else if (stock?.dinnersLeft) {
        toBuy = all.slice(stock.dinnersLeft)
      }
    }
    plan.atHome.push(...all.filter((u) => !toBuy.includes(u)).map((u) => ({ plannedId: u.plannedId, foodKey: food })))
    if (toBuy.length > 0) (isSure ? plan.buy : plan.ask).push(toItem(food, toBuy))
  }
  for (const dinner of dinners) {
    for (const item of dinner.readyMade ?? []) {
      if (item.missing <= 0) {
        plan.atHome.push({ plannedId: dinner.plannedId, foodKey: item.foodKey })
        continue
      }
      const need = { plannedId: dinner.plannedId, foodKey: item.foodKey, amount: item.missing, unit: '' }
      const found = plan.buy.find((b) => b.foodKey === item.foodKey)
      if (found) {
        Object.assign(found, addAmounts(found, need) ?? { amount: null, unit: '' })
        found.isOptional = false
        found.covers += item.missing
        const oldNeed = found.needs.find((n) => n.plannedId === need.plannedId)
        if (oldNeed) Object.assign(oldNeed, addAmounts(oldNeed, need) ?? { amount: null, unit: '' })
        else found.needs.push(need)
      } else plan.buy.push({ ...need, name: item.name, isOptional: false, covers: item.missing, needs: [need] })
    }
  }
  return plan
}

function toItem(food: string, uses: Use[]): NeededItem {
  const total = uses
    .map((u): Amount | null => ({ amount: u.ingredient.amount, unit: u.ingredient.unit }))
    .reduce((sum, next) => (sum && next ? addAmounts(sum, next) : null))
  return {
    foodKey: food,
    name: uses[0]!.ingredient.food,
    amount: total?.amount ?? null,
    unit: total?.unit ?? '',
    isOptional: uses.every((u) => u.ingredient.isOptional),
    covers: uses.length,
    needs: uses.map((u) => ({ plannedId: u.plannedId, foodKey: food, amount: u.ingredient.amount, unit: u.ingredient.unit })),
  }
}
