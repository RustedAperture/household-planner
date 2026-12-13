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
  await expect(page.getByText('Boil 400 g spaghetti.')).toBeVisible()
  await expect.poll(() => app.read('dinner', { plannedId: one }).servings).toBe(4)

  await page.getByRole('link', { name: 'Edit dinner' }).click()
  await page.getByLabel('Amount of Spaghetti').fill('500 g')
  await expect(page.getByLabel('Step 1', { exact: true })).toHaveValue('Boil 500 g spaghetti.')
  await button(page, `Only for ${monthDay(addDays(today, 1))}`).click()
  await expect(page.getByRole('heading', { name: 'Garlic pasta' })).toBeVisible()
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
  // Tapped quickly, before the first answer is back.
  await button(page, 'One more: Dinners of Salmon').dblclick()
  await expect.poll(() => app.read('pantry').items[0]!.dinnersLeft).toBe(4)
  await button(page, 'Salmon').click()
  await page.getByRole('radio', { name: 'Use soon' }).click()
  await button(page, 'Done').click()
  await expect(page.getByRole('region', { name: 'Use soon' })).toContainText('Salmon')
  await button(page, 'Salmon').click()
  await button(page, 'Used up').click()
  await expect(button(page, 'Salmon')).toHaveCount(0)
  await button(page, 'Undo').click()
  await expect(page.getByRole('group', { name: 'Dinners of Salmon' })).toContainText('4')

  await button(page, 'Add an item').click()
  await page.getByRole('dialog').getByLabel('Name').fill('Rice')
  await button(page, 'Next').click()
  const rice = page.getByRole('dialog', { name: 'Rice' })
  await rice.getByRole('radio', { name: 'In or low' }).click()
  await rice.getByLabel('Where').selectOption('Pantry')
  await rice.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('radiogroup', { name: 'Stock of Rice' }).getByRole('radio', { name: 'Low' }).click()
  await button(page, 'Low').click()
  await expect(button(page, 'Rice')).toBeVisible()
  await expect(button(page, 'Salmon')).toHaveCount(0)
})

test('a sauce is added, served with a dinner, made as a batch and corrected', async ({ app, browser }) => {
  const dinnerId = addPasta(app)
  const { today } = app.read('home')
  const { plannedId } = app.run('planDinner', { day: today, dinnerId })
  app.run('addPantryItem', { name: 'Cashews', dinnersLeft: 3 })
  const { page } = await app.phone(browser, 'alex')

  await page.goto('/dinners')
  await button(page, 'Sauces').click()
  await page.getByRole('link', { name: 'Add a sauce' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Cashew cream')
  await button(page, 'One more: Dinners a batch makes').click()
  await page.getByPlaceholder('Amount').fill('200 g')
  await page.getByPlaceholder('Ingredient').fill('Cashews')
  await page.getByLabel('Step 1', { exact: true }).fill('Blend 200 g cashews.')
  await button(page, 'Save sauce').click()
  await expect(page.getByText('Makes 2 dinners', { exact: true })).toBeVisible()

  await page.goto(`/dinner?planned=${plannedId}`)
  await button(page, 'Add sauce').click()
  await page.getByRole('checkbox', { name: 'Cashew cream' }).click()
  await button(page, `Only for ${monthDay(today)}`).click()
  await expect(page.getByRole('region', { name: 'Cashew cream', exact: true })).toContainText('200 g')
  await expect(page.getByText('Blend 200 g cashews.')).toBeVisible()
  expect(app.read('dinner', { dinnerId }).sauces).toEqual([])

  await page.goto(`/dinner?id=${app.read('sauces')[0]!.id}`)
  await button(page, 'Made a batch').click()
  const sheet = page.getByRole('dialog', { name: 'Cashew cream made' })
  await sheet.getByRole('button', { name: 'One more: Cashew cream' }).click()
  await sheet.getByRole('button', { name: 'One fewer: Cashews' }).click()
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.getByText('Makes 2 dinners, 3 dinners left at home')).toBeVisible()
  expect(Object.fromEntries(app.read('pantry').items.map((i) => [i.name, i.dinnersLeft]))).toEqual({ 'Cashew cream': 3, Cashews: 1 })

  await page.goto(`/dinner?planned=${plannedId}`)
  await expect(page.getByRole('region', { name: 'Cashew cream', exact: true })).toContainText('From your batch')
  await button(page, 'Start cooking').click()
  await button(page, 'Cooked').click()
  await page.getByRole('link', { name: 'Rate dinner' }).click()
  await expect(page.getByRole('region', { name: 'Dinners left in the pantry' })).toContainText('Cashew cream')
  expect(app.read('sauces')[0]!.dinnersLeft).toBe(2)
})

test('a batch whose answer was lost is counted once when the person taps again', async ({ app, browser }) => {
  const sauceId = randomUUID()
  app.run('addSauce', { sauceId, name: 'Cashew cream', makes: 2, recipe: { ingredients: [], steps: [] } })
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/dinner?id=${sauceId}`)
  await page.route('**/api/change', async (route) => {
    await route.fetch({ maxRetries: 2 })
    await route.abort()
  }, { times: 1 })
  await button(page, 'Made a batch').click()
  await expect(page.getByText(/No signal/)).toBeVisible()
  await button(page, 'Made a batch').click()
  const sheet = page.getByRole('dialog', { name: 'Cashew cream made' })
  await expect(sheet.getByRole('group', { name: 'Cashew cream' })).toContainText('2')
  await sheet.getByRole('button', { name: 'Done' }).click()
  await button(page, 'Made a batch').click()
  await expect(sheet.getByRole('group', { name: 'Cashew cream' })).toContainText('4')
})

test('saving a batch or a rating keeps what the other person counted meanwhile', async ({ app, browser }) => {
  const { today } = app.read('home')
  const sauceId = randomUUID()
  app.run('addSauce', { sauceId, name: 'Cashew cream', makes: 2, recipe: { ingredients: [{ food: 'Cashews' }], steps: [] } })
  const dinnerId = randomUUID()
  app.run('addDinner', { dinnerId, name: 'Curry', type: 'Carb', recipe: { ingredients: [{ food: 'Cashews' }], steps: [] } })
  const { plannedId } = app.run('planDinner', { day: today, dinnerId })
  app.run('addPantryItem', { name: 'Cashews', dinnersLeft: 5 })
  const cashews = () => app.read('pantry').items.find((i) => i.name === 'Cashews')!.dinnersLeft
  const { page } = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  const samCounts = async (dinnersLeft: number) => {
    await sam.page.goto('/pantry')
    while (cashews()! < dinnersLeft) {
      const next = cashews()! + 1
      await button(sam.page, 'One more: Dinners of Cashews').click()
      await expect.poll(cashews).toBe(next)
    }
  }

  await page.goto(`/dinner?id=${sauceId}`)
  await button(page, 'Made a batch').click()
  const sheet = page.getByRole('dialog', { name: 'Cashew cream made' })
  await expect(sheet.getByRole('group', { name: 'Cashews' })).toContainText('4')
  await samCounts(6)
  await expect(sheet.getByRole('group', { name: 'Cashews' })).toContainText('6')
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toHaveCount(0)
  expect(cashews()).toBe(6)

  app.run('markCooked', { plannedId })
  await page.goto(`/rate?planned=${plannedId}`)
  await expect(page.getByRole('group', { name: 'Cashews' })).toContainText('5')
  await samCounts(7)
  await expect(page.getByRole('group', { name: 'Cashews' })).toContainText('7')
  await button(page, 'Save').click()
  await expect(button(page, 'Save')).toHaveCount(0)
  expect(cashews()).toBe(7)
})

test('a note on a planned day shows on both phones before it is cooked', async ({ app, browser }) => {
  app.run('planDinner', { day: app.read('home').today, dinnerId: addPasta(app) })
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  await alex.page.getByRole('link', { name: 'Open Garlic pasta' }).click()
  await button(alex.page, 'Add a note').click()
  await alex.page.getByRole('textbox', { name: 'Note' }).fill('Use the good olive oil.')
  await button(alex.page, 'Save note').click()
  await expect(alex.page.getByRole('region', { name: 'Note for this day' })).toContainText('Use the good olive oil.')
  await expect(sam.page.getByText('Use the good olive oil.')).toBeVisible()
})

test('a bagel has kinds, and the chosen one goes on the list', async ({ app, browser }) => {
  app.run('addPantryItem', { name: 'Cream cheese', trackBy: 'level', level: 'in' })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/dinners')
  await button(page, 'Breakfast').click()
  await button(page, 'Add a breakfast').click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Name', { exact: true }).fill('Bagels')
  await sheet.getByRole('button', { name: 'Add a kind' }).click()
  await sheet.getByLabel('Name of this kind').fill('Salmon bagel')
  for (const food of ['Cream cheese', 'Smoked salmon']) {
    await sheet.getByLabel('Things to buy', { exact: true }).fill(food)
    await sheet.getByRole('button', { name: 'Add to things to buy' }).click()
  }
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Salmon bagel: needs bagels, smoked salmon')).toBeVisible()

  await button(page, 'Add Bagels to list').click()
  await button(page, /^Salmon bagel/).last().click()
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
  await expect(page.getByText('Salmon bagel: ready to make')).toBeVisible()
  await button(page, /^Bagels/).click()
  await button(page, 'Smoked salmon used up').click()
  await expect(page.getByRole('dialog').getByText('Needs smoked salmon')).toBeVisible()
})
