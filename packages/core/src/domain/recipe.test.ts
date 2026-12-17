import { describe, expect, it, test } from 'vitest'
import { addAmounts, formatAmount, parseAmount } from './amounts'
import { changeForDay, editRecipe, linkStep, originalOf, recipeForDay, scaleIngredients, stepText, type Ingredient, type Recipe } from './recipe'
import { breakfastFoods, cookedRecipes, planBatches, type DayRecipe } from './recipes'

const pasta: Recipe = {
  ingredients: [
    { id: 'mush', food: 'Mushrooms', amount: 300, unit: 'g' },
    { id: 'butter', food: 'Butter', amount: 30, unit: 'g' },
    { id: 'parm', food: 'Parmesan', amount: 30, unit: 'g' },
    { id: 'oil', food: 'Olive oil', amount: 0.5, unit: 'tbsp' },
    { id: 'garlic', food: 'Garlic', amount: 2, unit: 'clove' },
    { id: 'egg', food: 'Eggs', amount: 2, unit: '' },
    { id: 'salt', food: 'Salt', amount: null, unit: '' },
  ],
  steps: [
    { id: 's1', text: 'Brown {i:mush} mushrooms in {i:butter} butter and {i:oil} oil.', minutes: 5 },
    { id: 's2', text: 'Add {i:garlic} garlic for 2 minutes.' },
  ],
}

test.each([
  ['300 g', { amount: 300, unit: 'g' }],
  ['1 1/2 cups', { amount: 1.5, unit: 'cup' }],
  ['½ tbsp', { amount: 0.5, unit: 'tbsp' }],
  ['3', { amount: 3, unit: '' }],
  ['125ml', { amount: 125, unit: 'mL' }],
  ['a pinch', { amount: null, unit: 'a pinch' }],
  ['', { amount: null, unit: '' }],
])('reads %j', (text, amount) => {
  expect(parseAmount(text)).toEqual(amount)
})

test.each([
  [{ amount: 1.5, unit: 'cup' }, '1½ cups'],
  [{ amount: 2 / 3, unit: 'cup' }, '⅔ cup'],
  [{ amount: 277.5, unit: 'mL' }, '278 mL'],
  [{ amount: 1.25, unit: 'kg' }, '1.25 kg'],
  [{ amount: 3, unit: 'bunch' }, '3 bunches'],
  [{ amount: null, unit: '' }, ''],
])('shows %o as %s', (amount, text) => {
  expect(formatAmount(amount)).toBe(text)
})

test('only adds amounts that can be added', () => {
  expect(addAmounts({ amount: 800, unit: 'g' }, { amount: 0.7, unit: 'kg' })).toEqual({ amount: 1.5, unit: 'kg' })
  expect(addAmounts({ amount: 2, unit: 'tbsp' }, { amount: 100, unit: 'mL' })).toEqual({ amount: 130, unit: 'mL' })
  expect(addAmounts({ amount: 300, unit: 'g' }, { amount: 2, unit: 'clove' })).toBeNull()
  expect(addAmounts({ amount: null, unit: '' }, { amount: 2, unit: 'clove' })).toBeNull()
})

describe('scaling', () => {
  it('scales ingredients and the linked amounts in steps, but not times', () => {
    const four = scaleIngredients(pasta.ingredients, 2, 4)
    expect(stepText(pasta.steps[0]!.text, four)).toBe('Brown 600 g mushrooms in 60 g butter and 1 tbsp oil.')
    expect(stepText(pasta.steps[1]!.text, four)).toBe('Add 4 cloves garlic for 2 minutes.')
  })

  it('leaves a missing amount missing', () => {
    expect(scaleIngredients(pasta.ingredients, 2, 4).find((i) => i.id === 'salt')!.amount).toBeNull()
  })
})

describe('linking typed steps', () => {
  test.each([
    ['Brown 300 g mushrooms in 30 g butter and ½ tbsp oil.', 'Brown {i:mush} mushrooms in {i:butter} butter and {i:oil} oil.'],
    ['Stir in 30 g Parmesan.', 'Stir in {i:parm} Parmesan.'],
    ['Whisk 2 eggs, then rest 2 minutes.', 'Whisk {i:egg} eggs, then rest 2 minutes.'],
    ['Bake at 300 degrees in a 30 cm pan.', 'Bake at 300 degrees in a 30 cm pan.'],
    ['Simmer 30 minutes with 150 g butter.', 'Simmer 30 minutes with 150 g butter.'],
    ...['Cook 2 minutes. Eggs should be set.', 'Cook 2 minutes, eggs last.', 'After a 2-minute rest, add the eggs.', 'Fry 2–3 minutes, add eggs.', 'Fry 1 to 2 min with eggs.', 'Cut 2-inch pieces, add eggs.', 'Braise 2 hrs, eggs last.', 'Heat to 2° with eggs.', 'Cook 2:00, eggs last.', 'Boil 2‑minute eggs.', 'Cut into 2" pieces, add eggs.', 'Cook for 2 (or 3) minutes with eggs.', 'Cook for 1 (or 2) minutes, eggs last.', 'Boil (2 to 3) minutes with eggs.', 'Boil 2m, eggs last.', 'Microwave 2s, eggs last.'].map((text) => [text, text]),
    ...['Add 1-2 cloves garlic.', 'Add 1 to 2 cloves garlic.', 'Whisk 1 or 2 eggs.', 'Heat ¼–½ tbsp olive oil.'].map((text) => [text, text]),
    ['Heat ½ tbsp. olive oil, then 2 eggs.', 'Heat {i:oil}. olive oil, then {i:egg} eggs.'],
  ])('%s', (typed, linked) => {
    expect(linkStep(typed, pasta.ingredients)).toBe(linked)
    expect(stepText(linked, pasta.ingredients)).toBe(typed)
  })

  const ingredient = (food: string, amount: number, unit: string) => ({ id: food, food, amount, unit })
  const unchanged = [ingredient('Olive oil', 2, 'tbsp'), ingredient('Garlic', 2, 'tbsp'), ingredient('Chicken broth', 1, 'cup'), ingredient('Rice vinegar', 1, 'tbsp'), ingredient('Red onion', 2, ''), ingredient('Cream', 2, 'cup'), ingredient('Red pepper flakes', 2, 'tsp')]
  test.each([
    ['Heat 1 tbsp olive oil.', [ingredient('Chili oil', 1, 'tbsp')], 'Heat 1 tbsp olive oil.'],
    ['Fry 1 tbsp garlic with ginger.', [ingredient('Ginger', 1, 'tbsp')], 'Fry 1 tbsp garlic with ginger.'],
    ['Add 1 tsp chili oil.', [ingredient('Chili oil', 1, 'tsp'), ingredient('Chili flakes', 1, 'tsp')], 'Add {i:Chili oil} chili oil.'],
    ['Brown 500 g chicken breast.', [ingredient('Chicken breast', 500, 'g')], 'Brown {i:Chicken breast} chicken breast.'],
    ['Add 150 g rice.', [ingredient('Rice', 150, 'g')], 'Add {i:Rice} rice.'],
    ['Whisk 2 eggs.', [ingredient('Eggs', 2, '')], 'Whisk {i:Eggs} eggs.'],
    ['Add 1 tbsp rice vinegar.', [ingredient('Rice', 1, 'tbsp')], 'Add 1 tbsp rice vinegar.'],
    ['Beat in 1 cup rice cheese.', [ingredient('Rice', 1, 'cup'), ingredient('Rice cheese (soft)', 2, 'cup')], 'Beat in 1 cup rice cheese.'],
    ['Add 1 tsp pepper flakes.', [ingredient('Pepper', 1, 'tsp')], 'Add 1 tsp pepper flakes.'],
    ['Add 1 tbsp chopped red onion.', [ingredient('Chopped green onion', 1, 'tbsp')], 'Add 1 tbsp chopped red onion.'],
    ['Stir in 1 cup cream, cheese and herbs.', [ingredient('Cream cheese', 1, 'cup')], 'Stir in 1 cup cream, cheese and herbs.'],
  ])('in a step nobody touched, %s', (text, changed, linked) => {
    expect(linkStep(text, changed, [...unchanged, ...changed])).toBe(linked)
  })
})

describe('changing one day', () => {
  const edited: Recipe = {
    ingredients: pasta.ingredients
      .filter((i) => i.id !== 'salt')
      .map((i) => (i.id === 'garlic' ? { ...i, amount: 3 } : i))
      .concat({ id: 'chili', food: 'Chili', amount: 1, unit: '' }),
    steps: pasta.steps.map((s) => (s.id === 's1' ? { ...s, minutes: undefined } : s)),
  }
  const change = JSON.parse(JSON.stringify(changeForDay(pasta, edited)))

  it('stores only what differs and rebuilds the same dinner', () => {
    expect(change.ingredients).toEqual({ garlic: { amount: 3 }, salt: null })
    const day = recipeForDay(pasta, change)
    expect(day.ingredients).toEqual(edited.ingredients)
    expect(day.steps[0]!.minutes).toBeNull()
  })

  it('keeps the one-day detail when the dinner later changes for all dates', () => {
    const later: Recipe = {
      ...pasta,
      ingredients: pasta.ingredients.map((i) => (i.id === 'garlic' ? { ...i, amount: 5 } : i.id === 'mush' ? { ...i, amount: 400 } : i)),
    }
    const day = recipeForDay(later, change)
    expect(day.ingredients.find((i) => i.id === 'garlic')!.amount).toBe(3)
    expect(day.ingredients.find((i) => i.id === 'mush')!.amount).toBe(400)
  })

  it.each([
    ['ingredients', { id: 'chili', food: 'Chili', amount: 1, unit: '' }],
    ['steps', { id: 'chili', text: 'Add chili.' }],
  ] as const)('keeps a new order of %s for one day, with what the dinner gains later at the end', (part, gained) => {
    const turned: Recipe = { ...pasta, [part]: pasta[part].toReversed() }
    const ids = (recipe: Recipe) => recipe[part].map((i) => i.id)
    const order = JSON.parse(JSON.stringify(changeForDay(pasta, turned)))
    expect(ids(recipeForDay(pasta, order))).toEqual(ids(turned))
    const later: Recipe = { ...pasta, [part]: [gained, ...pasta[part].slice(1)] }
    expect(ids(recipeForDay(later, order))).toEqual([...ids(turned).slice(0, -1), 'chili'])
  })

  it('saves a new order together with a new ingredient', () => {
    const typed: Recipe = { ...pasta, ingredients: [pasta.ingredients[6]!, { id: 'chili', food: 'Chili', amount: 2, unit: '' }, ...pasta.ingredients.slice(0, 6)] }
    const saved = editRecipe(pasta, { ...pasta, ingredients: scaleIngredients(pasta.ingredients, 2, 4) }, { ...typed, ingredients: scaleIngredients(typed.ingredients, 2, 4) }, 4, 2)
    expect(saved.ingredients).toEqual(typed.ingredients)
  })

  it('shows what an ingredient was before', () => {
    expect(originalOf({ id: 'garlic', food: 'Garlic', amount: 3, unit: 'clove' }, pasta)).toBe('2 cloves')
    expect(originalOf({ id: 'garlic', food: 'Shallot', amount: 2, unit: 'clove' }, pasta)).toBe('Garlic')
    expect(originalOf(pasta.ingredients[0]!, pasta)).toBeNull()
  })
})

describe('batches', () => {
  const peanut: DayRecipe = { recipeId: 'peanut', label: 'Sauce', name: 'Peanut sauce', servings: 4, recipe: { ingredients: [{ id: 'nut', food: 'Peanuts', amount: 100, unit: 'g' }], steps: [{ id: 's', text: 'Blend.' }] } }
  const day = (plannedId: string, on: string, servings: number, label = 'Sauce') => ({ plannedId, day: on, servings, recipes: [{ ...peanut, label }] })
  const planned = (days: ReturnType<typeof day>[], left: number) => {
    const plan = planBatches(days, new Map(left > 0 ? [['peanut', left]] : []))
    return days.map((d) => plan.get(d.plannedId)![0]!).map((r) => [r.fromBatch, r.fresh.ingredients.map((i) => i.amount)])
  }

  it('covers each day from a batch in day order', () => {
    expect(planned([day('wed', '2026-12-16', 2), day('mon', '2026-12-14', 2), day('tue', '2026-12-15', 2)], 8)).toEqual([[2, []], [2, []], [2, []]])
  })

  it('makes the rest of a day fresh when the batch runs short', () => {
    expect(planned([day('mon', '2026-12-14', 3)], 2)).toEqual([[2, [25]]])
  })

  it('gives a batch shared by two dinners to the first day, and the next one is made fresh', () => {
    expect(planned([day('tue', '2026-12-15', 2), day('mon', '2026-12-14', 2, 'Side')], 2)).toEqual([[0, [50]], [2, []]])
  })

  it('scales a fresh recipe to the day without a batch', () => {
    expect(planned([day('mon', '2026-12-14', 6)], 0)).toEqual([[0, [150]]])
  })

  it('keeps the steps when nothing is made fresh', () => {
    expect(planBatches([day('mon', '2026-12-14', 2)], new Map([['peanut', 8]])).get('mon')![0]!.fresh.steps).toEqual(peanut.recipe.steps)
  })

  it('reads a dinner cooked before recipes moved', () => {
    const recipe = (food: string) => ({ ingredients: [{ id: food, food, amount: 1, unit: '' }], steps: [] })
    const old = {
      name: 'Wings',
      servings: 3,
      recipe: recipe('Chicken wings'),
      sauces: [
        { sauceId: 'dip', name: 'Garlic dip', makes: 1, isFresh: true, recipe: recipe('Sour cream') },
        { sauceId: 'peanut', name: 'Peanut sauce', makes: 4, isFresh: false, recipe: recipe('Peanuts') },
      ],
    }
    expect(cookedRecipes(old, 'wings')).toEqual([
      { recipeId: 'wings', label: 'Main', name: 'Wings', recipe: recipe('Chicken wings'), fromBatch: 0 },
      { recipeId: 'dip', label: 'Sauce', name: 'Garlic dip', recipe: recipe('Sour cream'), fromBatch: 0 },
      { recipeId: 'peanut', label: 'Sauce', name: 'Peanut sauce', recipe: { ingredients: [], steps: [] }, fromBatch: 3 },
    ])
    const cooked = { name: 'Wings', servings: 2, recipes: [{ recipeId: 'wings', label: 'Main', name: 'Wings', recipe: recipe('Chicken wings'), fromBatch: 0 }] }
    expect(cookedRecipes(cooked, 'wings')).toBe(cooked.recipes)
  })
})

describe('breakfastFoods', () => {
  const eggs = (amount: number | null, extra: Partial<Ingredient> = {}): Ingredient => ({ id: 'e', food: 'Eggs', amount, unit: '', ...extra })

  it('scales each recipe to the servings', () => {
    expect(breakfastFoods([{ servings: 4, ingredients: [eggs(4)] }], 2)).toEqual([{ name: 'Eggs', amount: 2, unit: '', isOptional: false }])
  })

  it('adds the same food across recipes', () => {
    const foods = breakfastFoods([{ servings: 2, ingredients: [eggs(2)] }, { servings: 2, ingredients: [eggs(1, { food: 'egg' })] }], 2)
    expect(foods).toEqual([{ name: 'Eggs', amount: 3, unit: '', isOptional: false }])
  })

  it('keeps an ingredient with no amount without one', () => {
    expect(breakfastFoods([{ servings: 3, ingredients: [eggs(null)] }], 5)[0]!.amount).toBeNull()
  })

  it('keeps the first amount when units cannot be added', () => {
    const foods = breakfastFoods([{ servings: 2, ingredients: [eggs(2)] }, { servings: 2, ingredients: [eggs(100, { unit: 'g' })] }], 2)
    expect(foods).toEqual([{ name: 'Eggs', amount: 2, unit: '', isOptional: false }])
  })

  it.each([
    [true, false, false],
    [false, true, false],
    [true, true, true],
  ])('is optional only when every use is: %s and %s', (first, second, expected) => {
    const foods = breakfastFoods([{ servings: 2, ingredients: [eggs(1, { isOptional: first })] }, { servings: 2, ingredients: [eggs(1, { isOptional: second })] }], 2)
    expect(foods[0]!.isOptional).toBe(expected)
  })
})
