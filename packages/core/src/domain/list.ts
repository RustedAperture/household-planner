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

export function planList(dinners: readonly DinnerToCook[], pantry: readonly PantryStock[], today: Day, buyAnyway: ReadonlySet<string> = new Set()): ListPlan {
  const plan: ListPlan = { buy: [], ask: [], atHome: [] }
  const uses = new Map<string, { plannedId: string; ingredient: Ingredient }[]>()
  for (const dinner of [...dinners].sort((a, b) => a.day.localeCompare(b.day))) {
    for (const ingredient of dinner.ingredients) {
      const food = foodKey(ingredient.food)
      if (food && !NEVER_BOUGHT.has(food)) uses.set(food, [...(uses.get(food) ?? []), { plannedId: dinner.plannedId, ingredient }])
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
  return plan
}

function toItem(food: string, uses: { plannedId: string; ingredient: Ingredient }[]): NeededItem {
  const total = uses
    .map((u): Amount | null => ({ amount: u.ingredient.amount, unit: u.ingredient.unit }))
    .reduce((sum, next) => (sum && next ? addAmounts(sum, next) : null))
  return {
    foodKey: food,
    name: uses[0]!.ingredient.food,
    amount: total?.amount ?? null,
    unit: total?.unit ?? '',
    isOptional: uses.every((u) => u.ingredient.isOptional),
    covers: new Set(uses.map((u) => u.plannedId)).size,
    needs: uses.map((u) => ({ plannedId: u.plannedId, foodKey: food, amount: u.ingredient.amount, unit: u.ingredient.unit })),
  }
}
