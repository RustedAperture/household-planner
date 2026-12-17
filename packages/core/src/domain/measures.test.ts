import { describe, expect, it } from 'vitest'
import { measureText } from './measures'
import { stepText } from './recipe'

describe('measureText', () => {
  it.each([
    [0.375, 'cup', '¼ cup + 2 tbsp', '⅓ cup'],
    [0.125, 'cup', '2 tbsp', '2 tbsp'],
    [0.5, 'cup', '½ cup', '½ cup'],
    [0.9375, 'cup', '¾ cup + 3 tbsp', '1 cup'],
    [1.125, 'cup', '1 cup + 2 tbsp', '1 cup'],
    [1.5, 'cup', '1½ cups', '1½ cups'],
    [6, 'tbsp', '¼ cup + 2 tbsp', '⅓ cup'],
    [2.6667, 'tbsp', '2 tbsp + 2 tsp', '2½ tbsp'],
    [1.3333, 'tbsp', '1 tbsp + 1 tsp', '1½ tbsp'],
    [1.5, 'tsp', '½ tbsp', '½ tbsp'],
    [0.75, 'tsp', '¾ tsp', '¾ tsp'],
    [0.3333, 'tsp', '⅓ tsp', '⅓ tsp'],
    [0.0625, 'tsp', '0.06 tsp', '0.06 tsp'],
    [300, 'g', '300 g', '300 g'],
    [0.125, 'tsp', '⅛ tsp', '⅛ tsp'],
    [2, 'cup', '2 cups', '2 cups'],
    [0.3333, 'cup', '⅓ cup', '⅓ cup'],
    [4, 'tbsp', '¼ cup', '¼ cup'],
    [7.5, 'tbsp', '⅓ cup + 2 tbsp', '½ cup'],
    [0.4167, 'cup', '¼ cup + 2½ tbsp', '¼ cup + 2½ tbsp'],
    [1.6667, 'tsp', '1½ tsp + ⅛ tsp', '1¾ tsp'],
    [1.875, 'tsp', '1¾ tsp + ⅛ tsp', '2 tsp'],
    [2.2, 'tsp', '2¼ tsp', '2¼ tsp'],
    [1.2, 'tsp', '1¼ tsp', '1¼ tsp'],
    [null, 'cup', 'cup', 'cup'],
  ] as const)('%s %s reads %s exact and %s loose', (amount, unit, exact, loose) => {
    expect(measureText({ amount, unit }, 'exact')).toBe(exact)
    expect(measureText({ amount, unit }, 'loose')).toBe(loose)
  })
})

describe('stepText with a measuring mode', () => {
  const cup = { id: 'a', food: 'Flour', amount: 0.9375, unit: 'cup' } as Parameters<typeof stepText>[1][number]

  it('uses the measuring sizes', () => {
    expect(stepText('Add {i:a}.', [cup], 'loose')).toBe('Add 1 cup.')
  })

  it('keeps formatAmount without a mode', () => {
    expect(stepText('Add {i:a}.', [cup])).toBe('Add 0.94 cup.')
  })
})
