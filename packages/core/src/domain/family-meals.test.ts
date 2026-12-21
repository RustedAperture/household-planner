import { expect, it } from 'vitest'
import { estimateMeals } from './family-meals'

it.each([[6, 4, 1.5], [4, 2, 2], [5, 4, 1.5], [1, 6, 0.5]])('estimates %s portions for a household of %s as %s meals', (portions, size, meals) => {
  expect(estimateMeals(portions, size)).toBe(meals)
})
