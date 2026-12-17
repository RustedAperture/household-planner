import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expect, test } from './app'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })

test('a breakfast shows its recipes as tabs', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex')
  await page.goto('/dinners?show=breakfast')
  await page.getByRole('link', { name: /^Pancake breakfast/ }).click()
  await expect(page.getByRole('heading', { name: 'Pancake breakfast' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^(Main|Side)/ })).toHaveText(['Main', 'Side'])
  await expect(page.getByText(/^Whisk 200 g flour/)).toBeVisible()
  await expect(page.getByRole('region', { name: 'To buy' })).toContainText('Flour')
  await expect(page.getByRole('region', { name: 'At home' })).toContainText('Butter')
  await button(page, 'Side').click()
  await expect(page.getByText('Chop the apples and toss with the berries.')).toBeVisible()
})

test('adding a breakfast asks servings and scales the list', async ({ demo, browser }) => {
  const tripId = demo.read('trips').open[0]!.id
  const { page } = await demo.phone(browser, 'alex')
  await page.goto('/dinners?show=breakfast')
  await button(page, 'Add Pancake breakfast to list').click()
  const sheet = page.getByRole('dialog', { name: 'Pancake breakfast' })
  await expect(sheet.getByRole('group', { name: 'Servings' })).toContainText('2')
  await expect(sheet).toContainText('Flour100 g')
  await sheet.getByRole('button', { name: 'One more: Servings' }).click()
  await expect(sheet).toContainText('Flour150 g')
  await sheet.getByRole('button', { name: 'One fewer: Servings' }).click()
  await expect(sheet).toContainText('Flour100 g')
  await expect(sheet.getByRole('checkbox', { name: 'Butter' })).not.toBeChecked()
  await expect(sheet.getByRole('checkbox', { name: 'Eggs' })).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Add to list' }).click()
  await expect(sheet).toHaveCount(0)
  const added = demo.list(tripId).filter((i) => ['Flour', 'Butter', 'Apples', 'Berries'].includes(i.name))
  expect(added.map((i) => [i.name, i.amount, i.unit])).toEqual([['Flour', 100, 'g'], ['Apples', 2, ''], ['Berries', 150, 'g']])
})

test('a breakfast is built from library recipes', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex')
  await page.goto('/dinners?show=breakfast')
  await page.getByRole('link', { name: 'Add a breakfast' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Fruit and toast')
  await expect(button(page, 'Save')).toBeDisabled()
  await button(page, 'Add recipe').click()
  const picker = page.getByRole('dialog', { name: 'Add recipe' })
  await picker.getByLabel('Search recipes').fill('fruit')
  await picker.getByRole('button', { name: /^Fruit salad/ }).click()
  await expect(page.getByLabel('Label for Fruit salad')).toHaveValue('Main')

  await button(page, 'Add recipe').click()
  await button(page, 'New recipe').click()
  await expect(page.getByLabel('Import from link')).toBeVisible()
  await page.getByLabel('Name', { exact: true }).fill('Toast')
  await page.getByPlaceholder('Ingredient').fill('Bread')
  await button(page, 'Save recipe').click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Fruit and toast')
  await expect(page.getByLabel('Label for Toast')).toHaveValue('Side')
  await button(page, 'Save').click()

  await expect(page.getByRole('heading', { name: 'Fruit and toast' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^(Main|Side)/ })).toHaveText(['Main', 'Side'])
  await button(page, 'Back').click()
  await expect(page.getByRole('link', { name: /^Fruit and toast/ })).toContainText('Needs apples, berries, bread')
})

test('a breakfast with nothing open to shop for starts a trip, then its food is used up', async ({ app, browser }) => {
  app.run('addPantryItem', { name: 'Cream cheese', trackBy: 'level', level: 'in' })
  const recipe = { ingredients: ['Bagels', 'Cream cheese', 'Smoked salmon'].map((food) => ({ food })), steps: [] }
  app.run('saveUsual', { usualId: randomUUID(), area: 'Breakfast', name: 'Salmon bagel', recipes: [{ label: 'Main', recipeId: randomUUID(), new: { name: 'Salmon bagel', recipe } }] })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/dinners?show=breakfast')
  await expect(page.getByText('Needs bagels, smoked salmon')).toBeVisible()

  await button(page, 'Add Salmon bagel to list').click()
  await expect(page.getByRole('checkbox', { name: 'Cream cheese' })).not.toBeChecked()
  await button(page, 'Start a trip with these').click()
  await expect(page.getByRole('region', { name: 'Also on the list' })).toContainText('BagelsSmoked salmon')
  await button(page, 'Make the list').click()
  for (const [food, department] of [['Bagels', 'Bakery'], ['Smoked salmon', 'Meat & Fish']] as const) {
    await button(page, new RegExp(`^${department}, `)).click()
    await page.getByRole('checkbox', { name: food }).click()
    await expect(page.getByRole('checkbox', { name: food })).toBeChecked()
  }

  await page.goto('/dinners?show=breakfast')
  await expect(page.getByText('Ready to make')).toBeVisible()
  await page.getByRole('link', { name: /^Salmon bagel/ }).click()
  await button(page, 'Smoked salmon used up').click()
  await expect(page.getByText('Needs smoked salmon')).toBeVisible()
})

test('a removed breakfast comes back with undo, and Back skips its screens', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex')
  await page.goto('/')
  await page.getByRole('banner').getByRole('link', { name: 'Food', exact: true }).click()
  await button(page, 'Breakfast').click()
  const pancakes = page.getByRole('link', { name: /^Pancake breakfast/ })
  await pancakes.click()
  await page.getByRole('link', { name: 'Edit breakfast' }).click()
  await button(page, 'Remove breakfast').click()
  await expect(page).toHaveURL(/\/dinners\?show=breakfast$/)
  await expect(pancakes).toHaveCount(0)
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
  await expect(pancakes).toBeVisible()

  await page.goBack()
  await expect.poll(() => new URL(page.url()).pathname).toBe('/')
})
