import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { addDays, longDate, monthDay } from '@planner/core/domain'
import { expect, test, type App } from './app'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })

function addPasta(app: App) {
  const dinnerId = randomUUID()
  app.run('addDinner', { dinnerId, name: 'Garlic pasta', type: 'Carb', servings: 2, recipe: { ingredients: [{ food: 'Spaghetti', amount: 200, unit: 'g' }, { food: 'Parsley', amount: 1, unit: 'bunch' }], steps: [{ text: 'Boil 200 g spaghetti.', minutes: 9 }] } })
  return dinnerId
}

test('a dinner is planned, cooked and rated, and the other phone follows along', async ({ app, browser }) => {
  addPasta(app)
  app.run('addPantryItem', { name: 'Spaghetti', dinnersLeft: 2 })
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  const { page } = alex

  await button(page, 'Pick a dinner').or(page.getByRole('link', { name: 'Pick a dinner' })).click()
  await expect(page.getByRole('heading', { name: 'Tonight' })).toBeVisible()
  await button(page, /Garlic pasta/).click()
  await expect(page.getByRole('heading', { name: 'Garlic pasta' })).toBeVisible()
  await expect(sam.page.getByRole('heading', { name: 'Garlic pasta' })).toBeVisible()

  await page.getByRole('link', { name: 'Start cooking' }).click()
  await expect(page.getByText('Boil 200 g spaghetti.')).toBeVisible()
  await button(page, 'Start a 9 minute timer').click()
  await expect(button(page, /left. Stop the timer/)).toBeVisible()
  await button(page, 'Cooked').click()
  await expect(page.getByText('Cooked tonight')).toBeVisible()
  await expect(sam.page.getByText('Cooked tonight')).toBeVisible()
  expect(app.read('pantry').items[0]!.dinnersLeft).toBe(1)

  await page.getByRole('link', { name: 'Rate dinner' }).click()
  await page.getByRole('radio', { name: '4 out of 5' }).click()
  await button(page, 'Yes').click()
  await page.getByLabel('Notes').fill('More garlic next time.')
  await button(page, 'Save').click()
  await expect(page.getByRole('link', { name: 'Change rating' })).toBeVisible()
  expect(app.read('dinners')[0]).toMatchObject({ rating: 4, isFavourite: true })
})

test('a change for one day leaves the other days alone, and servings scale the steps', async ({ app, browser }) => {
  const dinnerId = addPasta(app)
  const { today } = app.read('home')
  const [one, two] = [1, 2].map((n) => app.run('planDinner', { day: addDays(today, n), dinnerId }).plannedId as string)
  const { page } = await app.phone(browser, 'alex')

  await page.goto(`/dinner?planned=${one}`)
  await button(page, 'One more: Servings').click()
  await button(page, 'One more: Servings').click()
  await button(page, 'Steps').click()
  await expect(page.getByText('Boil 400 g spaghetti.')).toBeVisible()
  await expect.poll(() => app.read('dinner', { plannedId: one }).servings).toBe(4)

  await page.getByRole('link', { name: 'Edit dinner' }).click()
  await page.getByLabel('Amount of Spaghetti').fill('500 g')
  await expect(page.getByLabel('Step 1', { exact: true })).toHaveValue('Boil 500 g spaghetti.')
  await button(page, `Only for ${monthDay(addDays(today, 1))}`).click()
  await expect(page.getByRole('heading', { name: 'Garlic pasta' })).toBeVisible()
  await button(page, 'Ingredients').click()
  await expect(page.getByText('500 g', { exact: true })).toBeVisible()
  expect(app.read('dinner', { plannedId: two }).ingredients[0]!.amount).toBe(200)

  await page.goto(`/dinner/edit?planned=${two}`)
  await page.getByLabel('Amount of Spaghetti').fill('250 g')
  await button(page, 'Save for all dates').click()
  await expect(page.getByText('250 g', { exact: true })).toBeVisible()
  expect(app.read('dinner', { dinnerId }).ingredients[0]!.amount).toBe(250)
  expect(app.read('dinner', { plannedId: one }).ingredients[0]!.amount).toBe(500)
})

test('two people editing one recipe are told before anything is replaced', async ({ app, browser }) => {
  const dinnerId = addPasta(app)
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/dinner/edit?id=${dinnerId}`)
  await page.getByLabel('Amount of Spaghetti').fill('300 g')
  const open = app.read('dinner', { dinnerId })
  app.run('editRecipe', { dinnerId, plannedId: null, scope: 'all', servings: 2, seenRev: open.rev, recipe: { ingredients: [{ id: open.ingredients[0]!.id, food: 'Spaghetti', amount: 180, unit: 'g' }], steps: [] } }, app.sam)
  await button(page, 'Save').click()
  await expect(page.getByRole('dialog', { name: 'Replace their change?' })).toContainText('Sam')
  expect(app.read('dinner', { dinnerId }).ingredients[0]!.amount).toBe(180)
  await button(page, 'Replace it').click()
  await expect.poll(() => app.read('dinner', { dinnerId }).ingredients[0]!.amount).toBe(300)
})

test('dinners are added by hand, moved, swapped and cleared', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  const { today } = app.read('home')
  await page.goto('/dinners/new')
  await page.getByLabel('Name', { exact: true }).fill('Bean tacos')
  await page.getByRole('combobox', { name: 'Type' }).selectOption('Vegetarian')
  await page.getByPlaceholder('Amount').fill('1 can')
  await page.getByPlaceholder('Ingredient').fill('Black beans')
  await page.getByLabel('Step 1', { exact: true }).fill('Warm 1 can black beans.')
  await button(page, 'Save dinner').click()
  await expect(page.getByRole('heading', { name: 'Bean tacos' })).toBeVisible()
  await button(page, 'Plan this dinner').click()
  await button(page, 'Plan it').click()
  await expect(page.getByText('Tonight')).toBeVisible()

  await page.goto('/dinners/new')
  await page.getByRole('radio', { name: 'Easy' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Frozen pizza')
  await button(page, 'One more: At home now').click()
  await button(page, 'Save dinner').click()
  await expect(page.getByText('1 in the freezer')).toBeVisible()

  const tomorrow = addDays(today, 1)
  app.run('planDinner', { day: tomorrow, dinnerId: app.read('dinners').find((d) => d.name === 'Frozen pizza')!.id })
  await page.goto(`/pick?day=${today}`)
  await button(page, 'Move').click()
  await page.getByLabel('New day').fill(tomorrow)
  await expect(page.getByText(/Frozen pizza moves to/)).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Move' }).click()
  await expect.poll(() => app.read('home').days.filter((d) => d.planned).map((d) => [d.day, d.planned!.dinner!.name])).toEqual([[today, 'Frozen pizza'], [tomorrow, 'Bean tacos']])

  await page.goto(`/pick?day=${tomorrow}`)
  await expect(page.getByRole('heading', { name: longDate(tomorrow) })).toBeVisible()
  await button(page, 'Clear').click()
  await button(page, 'Undo').click()
  await expect.poll(() => app.read('home').days.filter((d) => d.planned).length).toBe(2)
})

test('pantry counts are corrected, used up and put back', async ({ app, browser }) => {
  app.run('addPantryItem', { name: 'Salmon', place: 'Freezer', dinnersLeft: 2 })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/pantry')
  await button(page, /Salmon/).click()
  await button(page, 'One more: Dinners left').click()
  await expect.poll(() => app.read('pantry').items[0]!.dinnersLeft).toBe(3)
  await button(page, 'Used up').click()
  await expect(button(page, /Salmon/)).toHaveCount(0)
  await button(page, 'Undo').click()
  await expect(button(page, /Salmon 3 dinners/)).toBeVisible()

  await button(page, 'Add an item').click()
  await page.getByRole('dialog').getByLabel('Name').fill('Rice')
  await page.getByRole('radio', { name: 'In or low' }).click()
  await button(page, 'Save').click()
  await button(page, /Rice/).click()
  await page.getByRole('radio', { name: 'Low', exact: true }).click()
  await button(page, 'Close').click()
  await button(page, 'Low').click()
  await expect(button(page, /Rice/)).toBeVisible()
  await expect(button(page, /Salmon/)).toHaveCount(0)
})
