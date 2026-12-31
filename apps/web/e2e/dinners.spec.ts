import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { savePhoto } from '@planner/core/photos'
import type { Page } from '@playwright/test'
import { addDays, longDate, monthDay, shortDate } from '@planner/core/domain'
import { schema } from '@planner/database'
import sharp from 'sharp'
import { expect, test, type App } from './app'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })

function addPasta(app: App) {
  const dinnerId = randomUUID()
  const recipeId = randomUUID()
  const recipe = { ingredients: [{ food: 'Spaghetti', amount: 200, unit: 'g' }, { food: 'Parsley', amount: 1, unit: 'bunch' }], steps: [{ text: 'Boil 200 g spaghetti.', minutes: 9 }] }
  app.run('addDinner', { dinnerId, name: 'Garlic pasta', type: 'Carb', servings: 2, recipes: [{ label: 'Main', recipeId, new: { name: 'Garlic pasta', recipe } }] })
  return { dinnerId, recipeId }
}

/** A one-recipe dinner whose recipe has the dinner's name. */
function addOneRecipeDinner(app: App, name: string, recipe: { ingredients: { food: string; amount: number; unit: string }[]; steps: { text: string; minutes?: number }[] }) {
  const dinnerId = randomUUID()
  const recipeId = randomUUID()
  app.run('addDinner', { dinnerId, name, type: 'Vegetarian', recipes: [{ label: 'Main', recipeId, new: { name, recipe } }] })
  return { dinnerId, recipeId }
}

test('a dinner is planned, cooked and rated, and the other phone follows along', async ({ app, browser }) => {
  const { recipeId } = addPasta(app)
  app.run('updateRecipe', { recipeId, category: 'Carb' })
  app.run('addPantryItem', { name: 'Spaghetti', dinnersLeft: 2 })
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  const { page } = alex

  await page.getByRole('link', { name: 'Add recipe', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Tonight' })).toBeVisible()
  await page.getByRole('checkbox', { name: 'Garlic pasta' }).click()
  await button(page, 'Add recipe').click()
  await expect(page.getByRole('heading', { name: 'Garlic pasta' })).toBeVisible()
  await expect(sam.page.getByRole('heading', { name: 'Garlic pasta' })).toBeVisible()

  await page.getByRole('link', { name: 'Start cooking' }).click()
  await expect(page.getByText('Boil 200 g spaghetti.')).toBeVisible()
  await button(page, 'Start a 9 minute timer').click()
  await expect(button(page, /left. Stop the timer/)).toBeVisible()
  await button(page, 'Rate dinner').click()
  await expect(page.getByRole('radiogroup', { name: 'Main: Garlic pasta' })).toBeVisible()
  await expect(sam.page.getByText('Cooked tonight')).toBeVisible()
  expect(app.read('pantry').items[0]!.dinnersLeft).toBe(1)

  await page.getByRole('radio', { name: '4 out of 5' }).click()
  await page.getByLabel('Notes').fill('More garlic next time.')
  await button(page, 'Save').click()
  await expect(page.getByRole('link', { name: 'Change rating' })).toBeVisible()
  expect(app.read('recipe', { recipeId }).recipe.rating).toBe(4)
})

test('a dinner is built from recipes, shows each in a tab, and one day swaps a recipe', async ({ app, browser }) => {
  const fries = randomUUID()
  app.run('addRecipe', { recipeId: fries, name: 'Fries', recipe: { ingredients: [{ food: 'Potatoes', amount: 500, unit: 'g' }], steps: [{ text: 'Bake the potatoes.', minutes: 25 }] } })
  app.run('addRecipe', { recipeId: randomUUID(), name: 'Salad', recipe: { ingredients: [{ food: 'Lettuce', amount: 1, unit: '' }], steps: [] } })
  const { page } = await app.phone(browser, 'alex')
  const tabs = page.getByRole('button', { name: /^(Main|Side)/ })
  const mainTab = page.getByRole('button', { name: /^Main/ })

  await page.goto('/dinners/new')
  await page.getByLabel('Name', { exact: true }).fill('Burgers')
  await button(page, 'Add recipe').click()
  await button(page, 'New recipe').click()
  await expect(page.getByLabel('Import from link')).toBeVisible()
  await page.getByLabel('Name', { exact: true }).fill('Beef patties')
  await page.getByPlaceholder('Amount').fill('500 g')
  await page.getByPlaceholder('Ingredient').fill('Ground beef')
  await page.getByLabel('Step 1', { exact: true }).fill('Fry the patties.')
  await page.getByLabel('Timer for step 1, in minutes').fill('8')
  await button(page, 'Save recipe').click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Burgers')
  await expect(page.getByLabel('Label for Beef patties')).toHaveValue('Main')
  await button(page, 'Add recipe').click()
  const picker = page.getByRole('dialog', { name: 'Add recipe' })
  await picker.getByLabel('Search recipes').fill('zzz')
  await expect(picker.getByText('No recipes match.')).toBeVisible()
  await picker.getByLabel('Search recipes').fill('fri')
  await picker.getByRole('button', { name: /^Fries/ }).click()
  await expect(page.getByLabel('Label for Fries')).toHaveValue('Side')
  await button(page, 'Save dinner').click()

  await expect(tabs).toHaveText(['Main', 'Side'])
  await button(page, 'Start a 8 minute timer').click()
  await button(page, 'Side').click()
  await expect(page.getByText('Bake the potatoes.')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`tab=${fries}`))
  await expect(mainTab.getByRole('img', { name: 'Timer running' })).toBeVisible()
  await mainTab.click()
  await expect(button(page, /left. Stop the timer/)).toBeVisible()

  const dinnerId = app.read('dinners').find((d) => d.name === 'Burgers')!.id
  const { plannedId } = app.run('planDinner', { day: app.read('home').today, dinnerId })
  await page.goto(`/dinner?planned=${plannedId}`)
  await button(page, 'Change recipes').click()
  await button(page, 'Swap Fries').click()
  await page.getByRole('dialog', { name: 'Pick a recipe' }).getByRole('button', { name: /^Salad/ }).click()
  await page.getByRole('dialog', { name: 'Change recipes' }).getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await button(page, 'Side').click()
  await expect(page.getByRole('link', { name: 'Salad' })).toBeVisible()
  expect(app.read('dinner', { plannedId }).recipes.map((r) => r.name)).toEqual(['Beef patties', 'Salad'])

  app.run('addDinner', { dinnerId: randomUUID(), name: 'Fish and chips', type: 'Protein', recipes: [{ label: 'Side', recipeId: fries }] })
  await page.goto(`/dinner?id=${dinnerId}&tab=${fries}`)
  await expect(page.getByRole('link', { name: 'Fries' })).toBeVisible()
  await page.getByRole('link', { name: 'Edit recipe' }).click()
  await expect(page.getByText('Used in 2 dinners')).toBeVisible()
})

test('each recipe is rated on its own, and the dinner shows their average', async ({ app, browser }) => {
  const recipe = { ingredients: [{ food: 'Potatoes', amount: 500, unit: 'g' }], steps: [] }
  const dinnerId = randomUUID()
  app.run('addDinner', { dinnerId, name: 'Burgers', type: 'Protein', recipes: [{ label: 'Main', recipeId: randomUUID(), new: { name: 'Beef patties', recipe } }, { label: 'Side', recipeId: randomUUID(), new: { name: 'Fries', recipe } }] })
  const { plannedId } = app.run('planDinner', { day: app.read('home').today, dinnerId })
  app.run('markCooked', { plannedId })
  const { page } = await app.phone(browser, 'alex')

  await page.goto(`/rate?planned=${plannedId}`)
  await page.getByRole('radiogroup', { name: 'Main: Beef patties' }).getByRole('radio', { name: '5 out of 5' }).click()
  await page.getByRole('radiogroup', { name: 'Side: Fries' }).getByRole('radio', { name: '3 out of 5' }).click()
  await button(page, 'Save').click()
  await expect(button(page, 'Save')).toHaveCount(0)

  expect(app.read('dinners').find((d) => d.id === dinnerId)?.rating).toBe(4)
  await page.goto('/dinners')
  await expect(page.getByRole('link', { name: /Fries/ }).getByRole('img', { name: '3 out of 5' })).toBeVisible()
})

test('a change for one day leaves the other days alone, and servings scale the steps', async ({ app, browser }) => {
  const { dinnerId, recipeId } = addPasta(app)
  const { today } = app.read('home')
  const [one, two] = [1, 2].map((n) => app.run('planDinner', { day: addDays(today, n), dinnerId }).plannedId as string)
  const amountOn = (query: { plannedId: string } | { dinnerId: string }) => app.read('dinner', query).recipes[0]!.ingredients[0]!.amount
  const { page } = await app.phone(browser, 'alex')

  await page.goto(`/dinner?planned=${one}`)
  // With a slow signal the form must still open for the servings that were just chosen.
  await page.route('**/api/change', async (route) => {
    await new Promise((done) => setTimeout(done, 400))
    await route.continue()
  })
  await button(page, 'One more: Servings').click()
  await button(page, 'One more: Servings').click()
  await page.getByRole('link', { name: 'Edit recipe' }).click()
  await expect(page.getByRole('group', { name: 'Serves' })).toHaveText('4')
  await page.unroute('**/api/change')
  await page.getByLabel('Amount of Spaghetti').fill('500 g')
  await expect(page.getByLabel('Step 1', { exact: true })).toHaveValue('Boil 500 g spaghetti.')
  const onlyThisDay = button(page, `Only for ${monthDay(addDays(today, 1))}`)
  await page.getByLabel('Note').fill('Salt the water.')
  await onlyThisDay.click()
  await expect(page.getByText('Only ingredients and steps can be for one day.')).toBeVisible()
  await page.getByLabel('Note').fill('')
  await onlyThisDay.click()
  await expect(page.getByRole('heading', { name: 'Garlic pasta' })).toBeVisible()
  await expect(page.getByText('500 g', { exact: true })).toBeVisible()
  expect(amountOn({ plannedId: two })).toBe(200)

  await page.goto(`/recipe/edit?id=${recipeId}&planned=${two}`)
  await page.getByLabel('Amount of Spaghetti').fill('300 g')
  await button(page, 'Save for all dates').click()
  await expect(page.getByText('300 g', { exact: true })).toBeVisible()
  expect(amountOn({ dinnerId })).toBe(300)
  expect(amountOn({ plannedId: one })).toBe(500)

  await page.goto(`/recipe/edit?id=${recipeId}&planned=${one}`)
  await page.getByLabel('Note').fill('Salt the water.')
  await button(page, 'Save for all dates').click()
  await expect(page.getByRole('heading', { name: 'Garlic pasta' })).toBeVisible()
  expect([app.read('recipe', { recipeId }).recipe.note, amountOn({ plannedId: two })]).toEqual(['Salt the water.', 300])

  await page.goto(`/recipe/edit?id=${recipeId}&planned=${one}`)
  await button(page, 'Save for all dates').click()
  // 500 g for the 4 servings of that day is 250 g for 2.
  await expect.poll(() => amountOn({ plannedId: two })).toBe(250)
  await expect(page.getByRole('heading', { name: 'Garlic pasta' })).toBeVisible()

  await button(page, 'History').click()
  await button(page, 'See the original recipe').click()
  await expect(page.getByRole('dialog', { name: 'Original recipe' })).toContainText('200 g')
})

test('a batch that covers part of a day leaves the rest to edit at the servings made fresh', async ({ app, browser }) => {
  const { dinnerId, recipeId } = addPasta(app)
  const { plannedId } = app.run('planDinner', { day: addDays(app.read('home').today, 1), dinnerId, servings: 4 })
  app.run('makeBatch', { batchId: randomUUID(), recipeId })
  const { page } = await app.phone(browser, 'alex')

  await page.goto(`/dinner?planned=${plannedId}`)
  await expect(page.getByText('2 from your batch, the rest made fresh')).toBeVisible()
  await expect(page.getByText('200 g', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Edit recipe' }).click()
  await expect(page.getByRole('group', { name: 'Serves' })).toHaveText('2')
  await page.getByLabel('Amount of Spaghetti').fill('240 g')
  await button(page, /^Only for/).click()
  await expect(page.getByText('240 g', { exact: true })).toBeVisible()
  expect(app.read('recipe', { recipeId }).ingredients[0]!.amount).toBe(200)
})

test('ingredients go in the order they were dragged into, past the edge of the screen, for one day or all of them', async ({ app, browser }) => {
  const foods = Array.from({ length: 18 }, (_, i) => `Food ${i + 1}`)
  const { dinnerId, recipeId } = addOneRecipeDinner(app, 'Big stew', { ingredients: foods.map((food, i) => ({ food, amount: i + 1, unit: '' })), steps: [] })
  const { plannedId } = app.run('planDinner', { day: app.read('home').today, dinnerId })
  const { page } = await app.phone(browser, 'alex')
  const handle = (name: string) => page.getByRole('button', { name: new RegExp(`^Move ${name},`) })
  const typed = () => page.getByLabel('Ingredient', { exact: true }).evaluateAll((all) => all.map((i) => (i as HTMLInputElement).value))
  const foodsOf = (query: { plannedId: string } | { dinnerId: string }) => app.read('dinner', query).recipes[0]!.ingredients.map((i) => i.food)

  await page.goto(`/recipe/edit?id=${recipeId}&planned=${plannedId}`)
  await handle('Food 18').scrollIntoViewIfNeeded()
  const box = (await handle('Food 18').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, 20, { steps: 8 })
  await expect(handle('Food 1')).toBeInViewport()
  const topOf = async (name: string) => (await handle(name).boundingBox())!.y
  await expect.poll(async () => (await topOf('Food 18')) < (await topOf('Food 1'))).toBe(true)
  await page.mouse.up()
  const turned = ['Food 18', ...foods.slice(0, -1)]
  expect(await typed()).toEqual(turned)
  await button(page, /^Only for/).click()
  await expect(page.getByRole('heading', { name: 'Big stew' })).toBeVisible()
  expect(foodsOf({ plannedId })).toEqual(turned)
  expect(foodsOf({ dinnerId })).toEqual(foods)

  await page.goto(`/recipe/edit?id=${recipeId}`)
  await handle('Food 1').press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await button(page, 'One more: Serves').click()
  await button(page, 'Save').click()
  await expect.poll(() => app.read('recipe', { recipeId }).recipe.servings).toBe(3)
  const saved = app.read('recipe', { recipeId }).ingredients
  expect(saved[0]!.amount).toBe(2)
  expect(saved.slice(0, 4).map((i) => i.food)).toEqual(['Food 2', 'Food 3', 'Food 1', 'Food 4'])
})

test('steps go in the order they were dragged into, with their timers, for one day or all of them', async ({ app, browser }) => {
  const { dinnerId, recipeId } = addOneRecipeDinner(app, 'Quick curry', { ingredients: [], steps: [{ text: 'Chop.' }, { text: 'Fry.' }, { text: 'Simmer.', minutes: 20 }] })
  const { plannedId } = app.run('planDinner', { day: app.read('home').today, dinnerId })
  const { page } = await app.phone(browser, 'alex')
  const handle = (n: number) => page.getByRole('button', { name: `Move step ${n} of 3` })
  const saved = (query: { plannedId: string } | { dinnerId: string }) => app.read('dinner', query).recipes[0]!.steps.map((s) => [s.text, s.minutes ?? null])

  await page.goto(`/recipe/edit?id=${recipeId}&planned=${plannedId}`)
  if (process.env.SHOTS) await page.getByRole('region', { name: 'Steps' }).screenshot({ path: `${process.env.SHOTS}/step-order.png` })
  // The bar with the two save buttons covers the bottom of the page.
  await handle(2).evaluate((grip) => grip.scrollIntoView({ block: 'center' }))
  const from = (await handle(3).boundingBox())!
  const to = (await handle(1).boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y - 4, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByLabel('Step 1', { exact: true })).toHaveValue('Simmer.')
  await button(page, /^Only for/).click()
  await expect(page.getByRole('heading', { name: 'Quick curry' })).toBeVisible()
  expect(saved({ plannedId })).toEqual([['Simmer.', 20], ['Chop.', null], ['Fry.', null]])
  expect(saved({ dinnerId })).toEqual([['Chop.', null], ['Fry.', null], ['Simmer.', 20]])

  await page.goto(`/recipe/edit?id=${recipeId}`)
  await handle(1).press('ArrowDown')
  await button(page, 'Save').click()
  await expect.poll(() => saved({ dinnerId })).toEqual([['Fry.', null], ['Chop.', null], ['Simmer.', 20]])
})

test('two people editing one recipe are told before anything is replaced', async ({ app, browser }) => {
  const { recipeId } = addPasta(app)
  const amount = () => app.read('recipe', { recipeId }).ingredients[0]!.amount
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/recipe/edit?id=${recipeId}`)
  await page.getByLabel('Amount of Spaghetti').fill('300 g')
  const open = app.read('recipe', { recipeId })
  app.run('editRecipe', { recipeId, plannedId: null, scope: 'all', servings: 2, seenRev: open.rev, recipe: { ingredients: [{ id: open.ingredients[0]!.id, food: 'Spaghetti', amount: 180, unit: 'g' }], steps: [] } }, app.sam)
  await button(page, 'Save').click()
  await expect(page.getByRole('dialog', { name: 'Replace their change?' })).toContainText('Sam')
  expect(amount()).toBe(180)
  await button(page, 'Replace it').click()
  await expect.poll(amount).toBe(300)
})

test('dinners are added by hand, moved, swapped and cleared', async ({ app, browser }) => {
  app.run('addRecipe', { recipeId: randomUUID(), name: 'Black beans', recipe: { ingredients: [{ food: 'Black beans', amount: 1, unit: 'can' }], steps: [] } })
  const { page } = await app.phone(browser, 'alex')
  const { today } = app.read('home')
  await page.goto('/dinners/new')
  await page.getByLabel('Name', { exact: true }).fill('Bean tacos')
  await page.getByRole('combobox', { name: 'Type' }).selectOption('Vegetarian')
  await button(page, 'Save dinner').click()
  await expect(page.getByText('Add a recipe first.')).toBeVisible()
  await button(page, 'Add recipe').click()
  await page.getByRole('dialog', { name: 'Add recipe' }).getByRole('button', { name: /^Black beans/ }).click()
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

test('a recipe is added in its own tab, found by its tag, made as a batch, and kept while a dinner uses it', async ({ app, browser }) => {
  app.run('addRecipe', { recipeId: randomUUID(), name: 'Pesto', source: 'Kitchen', tags: ['Sauce'], recipe: { ingredients: [], steps: [] } })
  app.run('addPantryItem', { name: 'Potatoes', dinnersLeft: 3 })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/dinners')
  await expect(page.getByRole('button', { name: /^(Breakfast|Snacks|Recipes)$/ })).toHaveText(['Recipes', 'Breakfast', 'Snacks'])

  await button(page, 'Recipes').click()
  await page.getByRole('link', { name: 'New recipe' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Fries')
  await page.getByLabel('Servings').fill('4')
  await page.getByPlaceholder('Amount').fill('500 g')
  await page.getByPlaceholder('Ingredient').fill('Potatoes')
  await page.getByLabel('Step 1', { exact: true }).fill('Bake 500 g potatoes.')
  const typed = page.getByLabel('Tags', { exact: true })
  await typed.fill('Side')
  await typed.press('Enter')
  await button(page, 'Save recipe').click()
  await expect(page.getByRole('heading', { name: 'Fries' })).toBeVisible()
  await button(page, 'One more: Servings').click()
  await expect(page.getByRole('region', { name: 'Ingredients' })).toContainText('625 g')
  await expect(page.getByText('Bake 625 g potatoes.')).toBeVisible()

  await page.goto('/dinners?show=recipes')
  const recipes = page.getByRole('listitem')
  await expect(recipes).toHaveCount(2)
  const search = page.getByRole('searchbox', { name: 'Search recipes' })
  await search.fill('PES kitchen sauce')
  await expect(recipes).toHaveText([/Pesto/])
  await button(page, 'Side').click()
  await expect(page.getByText('No recipe matches.')).toBeVisible()
  await search.clear()
  await expect(recipes).toHaveText([/Fries/])
  await page.getByRole('link', { name: /Fries/ }).click()

  await button(page, 'Made a batch').click()
  const sheet = page.getByRole('dialog', { name: 'Fries made' })
  await expect(sheet.getByRole('group', { name: 'Fries' })).toContainText('4')
  await sheet.getByRole('button', { name: 'One fewer: Potatoes' }).click()
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.getByText(/4 portions left/)).toBeVisible()
  expect(Object.fromEntries(app.read('pantry').items.map((i) => [i.name, i.dinnersLeft]))).toEqual({ Fries: 4, Potatoes: 1 })

  const friesId = app.read('recipes').find((r) => r.name === 'Fries')!.id
  app.run('addDinner', { dinnerId: randomUUID(), name: 'Burgers', type: 'Protein', recipes: [{ label: 'Side', recipeId: friesId }] })
  // The test writes straight to the database, which tells no open screen.
  await page.reload()
  await expect(page.getByRole('region', { name: 'Used in' })).toContainText('Burgers')
  await button(page, 'Remove recipe').click()
  await page.getByRole('dialog', { name: 'Remove Fries?' }).getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByText('This recipe is in Burgers. Take it off that dinner first.')).toBeVisible()
  expect(app.read('recipes').map((r) => r.name)).toContain('Fries')
})

test('a recipe is edited from its own screen', async ({ app, browser }) => {
  const recipeId = randomUUID()
  app.run('addRecipe', { recipeId, name: 'Fries', servings: 2, recipe: { ingredients: [{ food: 'Potatoes', amount: 500, unit: 'g' }], steps: [{ text: 'Bake 500 g potatoes.' }] } })
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/recipe?id=${recipeId}`)
  await page.getByRole('link', { name: 'Edit recipe' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Oven fries')
  await button(page, 'One more: Serves').click()
  await page.getByLabel('Amount of Potatoes').fill('600 g')
  await button(page, 'Save').click()
  await expect(page.getByRole('heading', { name: 'Oven fries' })).toBeVisible()
  await expect(page.getByText('Bake 600 g potatoes.')).toBeVisible()
  expect(app.read('recipe', { recipeId }).recipe).toMatchObject({ name: 'Oven fries', servings: 3 })
})

test('a photo is cropped when it is added, and again later from the whole photo', async ({ app, browser }) => {
  const { dinnerId } = addPasta(app)
  const { page } = await app.phone(browser, 'alex')
  // Red on the left, blue on the right.
  const half = (background: string) => sharp({ create: { width: 400, height: 400, channels: 3, background } }).png().toBuffer()
  const photo = await sharp({ create: { width: 800, height: 400, channels: 3, background: 'red' } }).composite([{ input: await half('blue'), left: 400, top: 0 }]).png().toBuffer()
  const coloursOf = async () => {
    const response = await page.request.get(`${app.url}/api/photos/${app.read('dinner', { dinnerId }).dinner.photoId}`)
    const { data, info } = await sharp(await response.body()).raw().toBuffer({ resolveWithObject: true })
    const at = (x: number) => (data[x * info.channels]! > 128 ? 'red' : 'blue')
    return { size: [info.width, info.height], left: at(5), right: at(info.width - 6) }
  }
  const sheet = page.getByRole('dialog', { name: 'Crop photo' })
  const dragBy = async (share: number) => {
    // Waits until the sheet has stopped sliding up.
    await sheet.getByRole('group').hover()
    const frame = (await sheet.getByRole('group').boundingBox())!
    const y = frame.y + frame.height / 2
    await page.mouse.move(frame.x + frame.width / 2, y)
    await page.mouse.down()
    await page.mouse.move(frame.x + frame.width * (0.5 + share), y, { steps: 5 })
    await page.mouse.up()
  }

  await page.goto(`/dinner/edit?id=${dinnerId}`)
  const chooser = page.waitForEvent('filechooser')
  await button(page, 'Add a photo').click()
  await (await chooser).setFiles({ name: 'dinner.png', mimeType: 'image/png', buffer: photo })
  await expect(sheet.getByRole('slider', { name: 'Zoom' })).toBeEnabled()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/crop.png` })
  await dragBy(0.6)
  await sheet.getByRole('button', { name: 'Use photo' }).click()
  await expect(sheet).toHaveCount(0)
  await button(page, 'Save').click()
  await expect.poll(() => app.read('dinner', { dinnerId }).dinner.photoId).not.toBeNull()
  expect(await coloursOf()).toEqual({ size: [400, 400], left: 'red', right: 'red' })
  const { photoId } = app.read('dinner', { dinnerId }).dinner

  await page.goto(`/dinner/edit?id=${dinnerId}`)
  await button(page, 'Crop photo').click()
  await sheet.getByRole('slider', { name: 'Zoom' }).fill('2')
  await dragBy(-0.9)
  await sheet.getByRole('button', { name: 'Use photo' }).click()
  await expect(sheet).toHaveCount(0)
  await button(page, 'Save').click()
  await expect.poll(() => app.read('dinner', { dinnerId }).dinner.photoId).not.toBe(photoId)
  expect(await coloursOf()).toEqual({ size: [200, 200], left: 'blue', right: 'blue' })
})

test('a batch whose answer was lost is counted once when the person taps again', async ({ app, browser }) => {
  const recipeId = randomUUID()
  app.run('addRecipe', { recipeId, name: 'Cashew cream', servings: 2, recipe: { ingredients: [], steps: [] } })
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/recipe?id=${recipeId}`)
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
  const recipeId = randomUUID()
  app.run('addRecipe', { recipeId, name: 'Cashew cream', servings: 2, recipe: { ingredients: [{ food: 'Cashews' }], steps: [] } })
  const dinnerId = randomUUID()
  app.run('addDinner', { dinnerId, name: 'Curry', type: 'Carb', recipes: [{ label: 'Main', recipeId: randomUUID(), new: { name: 'Curry', recipe: { ingredients: [{ food: 'Cashews' }], steps: [] } } }] })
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

  await page.goto(`/recipe?id=${recipeId}`)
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

test('a recipe is tagged, then found by its tag and category', async ({ app, browser }) => {
  const { recipeId } = addPasta(app)
  app.run('updateRecipe', { recipeId, category: 'Carb', tags: ['Italian'] })
  app.run('addRecipe', { recipeId: randomUUID(), name: 'Frozen dumplings', category: 'Easy', tags: ['Asian'], recipe: { ingredients: [], steps: [] } })
  const { page } = await app.phone(browser, 'alex')
  const recipes = page.getByRole('listitem')
  await page.goto(`/recipe/edit?id=${recipeId}`)
  const typed = page.getByLabel('Tags', { exact: true })
  await typed.fill('Date night')
  await typed.press('Enter')
  await typed.fill('Leftovers')
  await button(page, 'Save').click()
  await expect(page.getByText('Italian, Date night, Leftovers')).toBeVisible()

  await page.goto('/dinners')
  await expect(recipes).toHaveCount(2)
  await button(page, 'Italian').click()
  await expect(recipes).toHaveText([/Garlic pasta/])
  await button(page, 'Easy').click()
  await expect(recipes).toHaveText([/Frozen dumplings/])
  await button(page, 'Carb').click()
  await expect(recipes).toHaveText([/Garlic pasta/])
  await button(page, 'All').click()
  await page.getByLabel('Search recipes').fill('asian')
  await expect(recipes).toHaveText([/Frozen dumplings/])
})

test('saving a dinner keeps what the other person changed while it was open', async ({ app, browser }) => {
  const { dinnerId, recipeId } = addPasta(app)
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/dinner/edit?id=${dinnerId}`)
  await page.getByLabel('Note').fill('Extra garlic')
  app.run('updateDinner', { dinnerId, tags: ['Italian'] }, app.sam)
  app.run('editRecipe', { recipeId, scope: 'all', servings: 2, recipe: { ingredients: [{ food: 'Spaghetti', amount: 300, unit: 'g' }], steps: [] }, seenRev: app.read('recipe', { recipeId }).rev }, app.sam)
  await button(page, 'Save').click()
  await expect(page.getByRole('heading', { name: 'Garlic pasta' })).toBeVisible()
  const { dinner, recipes } = app.read('dinner', { dinnerId })
  expect(dinner).toMatchObject({ note: 'Extra garlic', tags: ['Italian'] })
  expect(recipes[0]!.ingredients.map((i) => i.text)).toEqual(['300 g'])
})

test('a recipe goes on a trip, its list buys what it needs, and it is made', async ({ app, browser }) => {
  const { today } = app.read('home')
  const tripId = randomUUID()
  app.run('createTrip', { tripId, shopOn: today, firstDinner: addDays(today, 1), lastDinner: addDays(today, 1) })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/dinners?show=recipes')
  await page.getByRole('link', { name: 'New recipe' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Brownies')
  await page.getByPlaceholder('Amount').fill('1 cup')
  await page.getByPlaceholder('Ingredient').fill('Chocolate chips')
  await button(page, 'Save recipe').click()
  await button(page, 'Put on a trip').click()
  await expect(button(page, 'Made it')).toBeVisible()

  await page.goto(`/trip?id=${tripId}`)
  const ask = page.getByRole('region', { name: 'Dinners changed' })
  await expect(ask).toContainText('Add chocolate chips')
  await ask.getByRole('button', { name: 'Update list' }).click()
  await expect(ask).toHaveCount(0)
  expect(app.list(tripId).map((i) => i.name)).toEqual(['Chocolate chips'])
  await expect(page.getByRole('region', { name: 'Recipes' })).toContainText('Brownies')

  await page.getByRole('link', { name: /Chocolate chips/ }).click()
  await page.getByRole('dialog', { name: 'Chocolate chips' }).getByRole('link', { name: /Brownies/ }).click()
  await button(page, 'Made it').click()
  const sheet = page.getByRole('dialog', { name: 'Brownies made' })
  await sheet.getByRole('button', { name: 'Done' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.getByText(`Made ${shortDate(today)}`)).toBeVisible()
  expect(app.read('recipes')[0]!.bake!.bakedAt).not.toBeNull()
  await expect(button(page, 'Put on a trip')).toBeVisible()
  await button(page, 'Undo').click()
  await expect(button(page, 'Made it')).toBeVisible()

  await page.goto(`/trip?id=${tripId}`)
  await button(page, 'Take Brownies off this trip').click()
  await expect(page.getByRole('region', { name: 'Recipes' })).toHaveCount(0)
  await expect(ask).toContainText('Remove chocolate chips')
})

const recipePage = (recipe: Record<string, unknown>) =>
  `<html><head><script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage' }, { '@type': 'Recipe', ...recipe }] })}</script></head><body>A long story first.</body></html>`

const chowMein = recipePage({
  name: 'Chow mein',
  recipeYield: ['4', '4 servings'],
  recipeIngredient: ['18 oz thick chow mein noodles', '1 onion (sliced)'],
  recipeInstructions: [{ '@type': 'HowToStep', text: 'Boil 18 oz noodles.' }],
  publisher: { '@type': 'Organization', name: 'Made With Lau' },
  image: '/photo.jpg',
})

test('a recipe link fills the new recipe form', async ({ importApp: app, pages, browser }) => {
  pages.add('/photo.jpg', { type: 'image/jpeg', body: await sharp({ create: { width: 60, height: 40, channels: 3, background: '#c63' } }).jpeg().toBuffer() })
  pages.add('/chow-mein', { body: chowMein })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/recipes/new')
  await page.getByLabel('Import from link').fill(`${pages.url}/chow-mein`)
  await button(page, 'Import').click()

  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Chow mein')
  await expect(page.getByLabel('Servings')).toHaveValue('4')
  await expect(page.getByLabel('Amount of thick chow mein noodles')).toHaveValue('18 oz')
  await expect(page.getByLabel('Step 1', { exact: true })).toHaveValue('Boil 18 oz noodles.')
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('Made With Lau')
  await expect(page.getByLabel('Link', { exact: true })).toHaveValue(`${pages.url}/chow-mein`)
  await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue('onion: sliced')
  await expect(button(page, 'Change photo')).toBeVisible()

  await button(page, 'Save recipe').click()
  await expect(page.getByRole('heading', { name: 'Chow mein' })).toBeVisible()
  const saved = app.db.select().from(schema.recipe).all().find((r) => r.name === 'Chow mein')!
  expect(saved.recipe.ingredients).toHaveLength(2)
  expect(saved.recipe.steps[0]!.text).toContain('{i:')
  expect(saved).toMatchObject({ servings: 4, note: 'onion: sliced', source: 'Made With Lau', sourceUrl: `${pages.url}/chow-mein` })
  expect(saved.photoId).not.toBeNull()

  pages.add('/chow-mein', { body: recipePage({ name: 'Different name', recipeYield: '2 servings', recipeIngredient: ['1 carrot'], recipeInstructions: ['Drain carefully.'], image: '/photo.jpg' }) })
  await page.goto(`/recipe/edit?id=${saved.id}`)
  await button(page, 'Reimport recipe').click()
  await expect(page.getByText('Drain carefully.', { exact: true })).toBeVisible()
  await page.getByRole('checkbox', { name: 'Steps' }).uncheck()
  await page.getByRole('checkbox', { name: 'Photo' }).uncheck()
  await expect(button(page, 'Apply to draft')).toBeDisabled()
  await page.getByRole('checkbox', { name: 'Ingredients' }).check()
  await expect(button(page, 'Apply to draft')).toBeEnabled()
  await button(page, 'Cancel').click()
  await expect(page.getByLabel('Step 1', { exact: true })).toHaveValue('Boil 18 oz noodles.')
  await button(page, 'Reimport recipe').click()
  await button(page, 'Apply to draft').click()
  await expect(page.getByLabel('Step 1', { exact: true })).toHaveValue('Drain carefully.')
  await button(page, 'Save').click()
  await expect(page.getByRole('heading', { name: 'Chow mein' })).toBeVisible()
  const refreshed = app.db.select().from(schema.recipe).all().find((r) => r.id === saved.id)!
  expect(refreshed.recipe.ingredients).toEqual(saved.recipe.ingredients)
  expect(refreshed.recipe.steps[0]?.text).toBe('Drain carefully.')
  expect(refreshed.photoId).toBeTruthy()
  expect(refreshed.photoId).not.toBe(saved.photoId)
})

test('an import keeps a photo picked by hand but not one from an earlier import', async ({ importApp: app, pages, browser }) => {
  pages.add('/photo.jpg', { type: 'image/jpeg', body: await sharp({ create: { width: 60, height: 40, channels: 3, background: '#c63' } }).jpeg().toBuffer() })
  pages.add('/chow-mein', { body: chowMein })
  pages.add('/toast', { body: recipePage({ name: 'Toast', recipeIngredient: ['2 slices bread'] }) })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/recipes/new')
  const importLink = async (path: string, name: string) => {
    await page.getByLabel('Import from link').fill(`${pages.url}${path}`)
    await button(page, 'Import').click()
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(name)
  }

  const chooser = page.waitForEvent('filechooser')
  await button(page, 'Add a photo').click()
  await (await chooser).setFiles({ name: 'dinner.png', mimeType: 'image/png', buffer: await sharp({ create: { width: 80, height: 80, channels: 3, background: 'blue' } }).png().toBuffer() })
  await page.getByRole('dialog', { name: 'Crop photo' }).getByRole('button', { name: 'Use photo' }).click()
  await importLink('/toast', 'Toast')
  await expect(button(page, 'Change photo')).toBeVisible()

  await importLink('/chow-mein', 'Chow mein')
  await importLink('/toast', 'Toast')
  await expect(button(page, 'Add a photo')).toBeVisible()
})

test('a site that refuses the app opens the paste box', async ({ importApp: app, pages, browser }) => {
  pages.add('/blocked', { status: 403 })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/recipes/new')
  await page.getByLabel('Import from link').fill(`${pages.url}/blocked`)
  await button(page, 'Import').click()

  await expect(page.getByText('That site turned the app away. Paste the recipe text instead.')).toBeVisible()
  await page.getByLabel('Paste the recipe text').fill('Toast\n\nIngredients\n2 slices bread\n\nMethod\nToast the bread.')
  await button(page, 'Fill in').click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Toast')
  await expect(page.getByLabel('Amount of bread')).toHaveValue('2 slices')
  await expect(page.getByLabel('Step 1', { exact: true })).toHaveValue('Toast the bread.')
  await expect(page.getByLabel('Link', { exact: true })).toHaveValue(`${pages.url}/blocked`)
})

test('offline, the paste box is open and Import waits for a connection', async ({ importApp: app, browser }) => {
  const { page, context } = await app.phone(browser, 'alex')
  await page.goto('/recipes/new')
  // Offline, the form's code could not load.
  await expect(page.getByLabel('Import from link')).toBeVisible()
  await context.setOffline(true)

  await expect(page.getByText('Needs a connection')).toBeVisible()
  await page.getByLabel('Paste the recipe text').fill('Toast\n\nIngredients\n2 slices bread')
  await button(page, 'Fill in').click()
  await expect(page.getByLabel('Amount of bread')).toHaveValue('2 slices')
})

test('a link that is already saved says so', async ({ importApp: app, pages, browser }) => {
  pages.add('/chow-mein', { body: chowMein })
  const recipeId = randomUUID()
  app.run('addRecipe', { recipeId, name: 'Chow mein', sourceUrl: `${pages.url}/chow-mein`, recipe: { ingredients: [], steps: [] } })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/recipes/new')
  await page.getByLabel('Import from link').fill(`${pages.url}/chow-mein`)
  await button(page, 'Import').click()

  await expect(page.getByText('Already saved as')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Chow mein' })).toHaveAttribute('href', `/recipe?id=${recipeId}`)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Chow mein')
})

const prepGroup = (page: Page) => page.getByRole('radiogroup', { name: 'Prep ahead' })

test('importing a page whose steps say overnight sets Prep ahead, and the recipe shows it', async ({ importApp: app, pages, browser }) => {
  pages.add('/ribs', { body: recipePage({ name: 'Sticky ribs', recipeIngredient: ['1 rack ribs'], recipeInstructions: [{ '@type': 'HowToStep', text: 'Marinate overnight.' }] }) })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/recipes/new')
  await page.getByLabel('Import from link').fill(`${pages.url}/ribs`)
  await button(page, 'Import').click()
  await expect(prepGroup(page).getByRole('radio', { name: 'Overnight' })).toBeChecked()

  await button(page, 'Save recipe').click()
  await expect(page.getByRole('heading', { name: 'Sticky ribs' })).toBeVisible()
  await expect(page.getByText('Overnight', { exact: true })).toBeVisible()
})

test('an import whose steps do not mention prep keeps the Prep ahead set by hand', async ({ importApp: app, pages, browser }) => {
  pages.add('/toast', { body: recipePage({ name: 'Toast', recipeIngredient: ['2 slices bread'], recipeInstructions: [{ '@type': 'HowToStep', text: 'Toast the bread.' }] }) })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/recipes/new')
  await prepGroup(page).getByRole('radio', { name: 'Overnight' }).check()
  await page.getByLabel('Import from link').fill(`${pages.url}/toast`)
  await button(page, 'Import').click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Toast')
  await expect(prepGroup(page).getByRole('radio', { name: 'Overnight' })).toBeChecked()
})

test('a hint offers the prep the steps say, and Set it fills it in', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/recipes/new')
  const hint = page.getByText('Steps say 4 hours ahead. Set it?')
  await page.getByLabel('Step 1', { exact: true }).fill('Chill 4 hours.')
  await expect(hint).toBeVisible()
  await button(page, 'Set it').click()
  await expect(prepGroup(page).getByRole('radio', { name: 'Hours ahead' })).toBeChecked()
  await expect(page.getByLabel('Hours', { exact: true })).toHaveValue('4')
  await expect(hint).toHaveCount(0)
})

test('choosing None hides the hint until the steps change', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/recipes/new')
  await page.getByLabel('Step 1', { exact: true }).fill('Chill 4 hours.')
  await button(page, 'Set it').click()
  await prepGroup(page).getByRole('radio', { name: 'None' }).click()
  await expect(page.getByText(/^Steps say/)).toHaveCount(0)
  await page.getByLabel('Step 1', { exact: true }).fill('Chill 6 hours.')
  await expect(page.getByText('Steps say 6 hours ahead. Set it?')).toBeVisible()
})

test('a recipe set to None loses its Overnight tag', async ({ app, browser }) => {
  const recipeId = randomUUID()
  app.run('addRecipe', { recipeId, name: 'Ribs', prepAhead: { kind: 'overnight' }, recipe: { ingredients: [{ food: 'Ribs', amount: 1, unit: 'rack' }], steps: [{ text: 'Cook.' }] } })
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/recipe?id=${recipeId}`)
  await expect(page.getByText('Overnight', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Edit recipe' }).click()
  await prepGroup(page).getByRole('radio', { name: 'None' }).click()
  await button(page, 'Save').click()
  await expect(page.getByRole('heading', { name: 'Ribs' })).toBeVisible()
  await expect(page.getByText('Overnight', { exact: true })).toHaveCount(0)
  expect(app.read('recipe', { recipeId }).recipe.prepAhead).toBeNull()
})

test('a dinner tab shows how far ahead its recipe needs prep', async ({ app, browser }) => {
  const dinnerId = randomUUID()
  const recipeId = randomUUID()
  app.run('addRecipe', { recipeId, name: 'Braise', prepAhead: { kind: 'hours', hours: 4 }, recipe: { ingredients: [{ food: 'Beef', amount: 1, unit: 'kg' }], steps: [{ text: 'Braise.' }] } })
  app.run('addDinner', { dinnerId, name: 'Braise', type: 'Protein', recipes: [{ label: 'Main', recipeId }] })
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/dinner?id=${dinnerId}`)
  await expect(page.getByText('4 h ahead', { exact: true })).toBeVisible()
})

test('the weekly plan saves a dinner time', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/settings/weekly')
  await page.getByLabel('Dinner time').fill('18:30')
  await button(page, 'Save').click()
  await expect(page).toHaveURL(/\/settings$/)
  expect(app.read('settings').dinnerTime).toBe(1110)
  await page.goto('/settings/weekly')
  await expect(page.getByLabel('Dinner time')).toHaveValue('18:30')
})

test('emptying Hours does not save the recipe', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/recipes/new')
  await page.getByLabel('Name', { exact: true }).fill('Stew')
  await prepGroup(page).getByRole('radio', { name: 'Hours ahead' }).click()
  await page.getByLabel('Hours', { exact: true }).fill('')
  await button(page, 'Save recipe').click()
  expect(app.read('recipes')).toHaveLength(0)
  await expect(page.getByLabel('Hours', { exact: true })).toBeVisible()
})

test('cups and spoons read Loose or Exact for each recipe, and the choice is kept', async ({ app, browser }) => {
  const pancakes = randomUUID()
  const rice = randomUUID()
  app.run('addRecipe', { recipeId: pancakes, name: 'Pancakes', servings: 4, recipe: { ingredients: [{ food: 'Milk', amount: 0.75, unit: 'cup' }], steps: [{ text: 'Whisk in ¾ cup milk.' }] } })
  app.run('addRecipe', { recipeId: rice, name: 'Plain rice', servings: 4, recipe: { ingredients: [{ food: 'Rice', amount: 300, unit: 'g' }], steps: [] } })
  const { page } = await app.phone(browser, 'alex')

  await page.goto(`/recipe?id=${pancakes}`)
  await button(page, 'One fewer: Servings').click()
  await button(page, 'One fewer: Servings').click()
  await expect(page.getByText('⅓ cup', { exact: true })).toBeVisible()
  await expect(page.getByText('Whisk in ⅓ cup milk.')).toBeVisible()
  await page.getByRole('radio', { name: 'Exact' }).click()
  await expect(page.getByText('¼ cup + 2 tbsp', { exact: true })).toBeVisible()
  await expect(page.getByText('Whisk in ¼ cup + 2 tbsp milk.')).toBeVisible()
  await expect.poll(() => app.read('recipe', { recipeId: pancakes }).recipe.measures).toBe('exact')

  await page.reload()
  await expect(page.getByRole('radio', { name: 'Exact' })).toBeChecked()
  await expect(page.getByText('¾ cup', { exact: true })).toBeVisible()

  await page.goto(`/recipe?id=${rice}`)
  await expect(page.getByRole('heading', { name: 'Plain rice' })).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: 'Cups & spoons' })).toHaveCount(0)
})

test('the cups and spoons choice on one dinner tab leaves the other tab alone', async ({ app, browser }) => {
  const dinnerId = randomUUID()
  const sauce = randomUUID()
  const side = randomUUID()
  const recipe = (steps: { text: string }[]) => ({ ingredients: [{ food: 'Milk', amount: 0.375, unit: 'cup' }], steps })
  app.run('addDinner', { dinnerId, name: 'Supper', type: 'Carb', servings: 4, recipes: [{ label: 'Sauce', recipeId: sauce, new: { name: 'White sauce', recipe: recipe([]) } }, { label: 'Side', recipeId: side, new: { name: 'Soft rolls', recipe: recipe([]) } }] })
  const { page } = await app.phone(browser, 'alex')

  await page.goto(`/dinner?id=${dinnerId}&tab=${sauce}`)
  await page.getByRole('radio', { name: 'Exact' }).click()
  await expect(page.getByText('¼ cup + 2 tbsp', { exact: true })).toBeVisible()
  await page.goto(`/dinner?id=${dinnerId}&tab=${side}`)
  await expect(page.getByRole('radio', { name: 'Loose' })).toBeChecked()
  await expect(page.getByText('⅓ cup', { exact: true })).toBeVisible()
})

test('a planned dinner uses its first recipe photo until it has its own', async ({ app, browser }) => {
  const { dinnerId, recipeId } = addPasta(app)
  const photoId = randomUUID()
  const data = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#b54' } }).jpeg().toBuffer()
  await savePhoto(app.db, app.folder, app.alex, photoId, 'dinner', data)
  app.run('updateRecipe', { recipeId, photoId })
  const { plannedId } = app.run('planDinner', { day: app.read('home').today, dinnerId })
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/dinner?planned=${plannedId}`)
  await expect(page.locator(`img[src="/api/photos/${photoId}?small"]`)).toBeVisible()
  const own = randomUUID()
  await savePhoto(app.db, app.folder, app.alex, own, 'dinner', data)
  app.run('updateDinner', { dinnerId, photoId: own })
  expect(app.read('dinner', { plannedId }).dinner.displayPhotoId).toBe(own)
})

test('recipe picker keeps choices across search and puts the main first', async ({ app, browser }) => {
  const photoFolder = process.env.RECIPE_PLANNING_PHOTOS
  for (const name of ['Fries', 'Salad', 'Chicken']) {
    const photoId = randomUUID()
    const data = photoFolder ? await readFile(join(photoFolder, `${name.toLowerCase()}.jpg`))
      : await sharp({ create: { width: 180, height: 180, channels: 3, background: { Fries: '#ebaa45', Salad: '#70aa56', Chicken: '#ad6033' }[name]! } }).jpeg().toBuffer()
    await savePhoto(app.db, app.folder, app.alex, photoId, 'dinner', data)
    app.run('addRecipe', { recipeId: randomUUID(), name, photoId, recipe: { ingredients: [], steps: [] } })
  }
  const { page } = await app.phone(browser, 'alex')
  if (process.env.RECIPE_PLANNING_SCREENSHOT) {
    await expect(page.getByText('Nothing planned', { exact: true })).toBeVisible()
    await page.screenshot({ path: process.env.RECIPE_PLANNING_SCREENSHOT })
  }
  await page.getByRole('button', { name: /nothing planned/i }).nth(1).click()
  const search = page.getByLabel('Search recipes')
  for (const name of ['Fries', 'Salad', 'Chicken']) {
    await search.fill(name)
    await page.getByRole('checkbox', { name }).click()
  }
  await page.getByRole('button', { name: 'Make Chicken main' }).click()
  if (process.env.RECIPE_PLANNING_SCREENSHOT) {
    await search.clear()
    await page.screenshot({ path: process.env.RECIPE_PLANNING_SCREENSHOT.replace(/\.png$/, '-picker.png') })
  }
  await button(page, 'Add 3 recipes').click()
  const category = page.getByRole('dialog', { name: 'Category for Chicken' })
  await expect(category).toBeVisible()
  await category.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('checkbox', { name: 'Chicken' })).toBeChecked()
  await button(page, 'Add 3 recipes').click()
  await category.getByRole('button', { name: 'Protein', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Chicken, Fries and Salad' })).toBeVisible()
  const images = page.getByRole('region', { name: /./ }).filter({ has: page.getByRole('heading', { name: 'Chicken, Fries and Salad' }) }).locator('img')
  await expect(images).toHaveCount(3)
  await expect.poll(() => images.evaluateAll((nodes) => nodes.every((n) => (n as HTMLImageElement).complete && (n as HTMLImageElement).naturalWidth > 0 && getComputedStyle(n).clipPath.startsWith('polygon')))).toBe(true)
  if (process.env.RECIPE_PLANNING_SCREENSHOT) {
    await page.getByRole('status').filter({ hasText: 'Meal planned' }).waitFor({ state: 'hidden' })
    await page.screenshot({ path: process.env.RECIPE_PLANNING_SCREENSHOT.replace(/\.png$/, '-planned.png') })
  }
  await page.getByRole('link', { name: 'Open dinner', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Chicken', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('link', { name: 'Change recipes', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Chicken' }).click()
  await expect(page.getByText('Main', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Make Fries main' })).toHaveCount(0)
})

test('recipe planning records leftovers without stars and undo restores the prior stock', async ({ app, browser }) => {
  const name = 'Roast chicken'
  app.run('addRecipe', { recipeId: randomUUID(), name, category: 'Protein', recipe: { ingredients: [], steps: [] } })
  const { page } = await app.phone(browser, 'alex')
  await page.getByRole('link', { name: 'Add recipe', exact: true }).click()
  await page.getByLabel('People you usually cook for').fill('4')
  await page.getByRole('checkbox', { name }).click()
  await button(page, 'Add recipe').click()
  await page.getByRole('link', { name: 'Start cooking' }).click()
  await button(page, 'Rate dinner').click()
  const options = page.getByRole('radiogroup', { name: 'Any leftovers?' })
  await expect(options.getByRole('radio', { name: 'No' })).toBeChecked()
  await options.getByRole('radio', { name: 'Yes' }).click()
  await page.getByRole('checkbox', { name: 'Leftover Roast chicken' }).click()
  await page.getByLabel('Store Roast chicken in').selectOption('Freezer')
  if (process.env.RECIPE_PLANNING_SCREENSHOT) {
    await page.screenshot({ path: process.env.RECIPE_PLANNING_SCREENSHOT.replace(/\.png$/, '-leftovers.png') })
  }
  await button(page, 'Save').click()
  await expect.poll(() => app.read('pantry').items).toMatchObject([{ name, place: 'Freezer', mealsLeft: 0.5 }])
  await page.getByRole('link', { name: 'Change rating' }).click()
  await expect(page.getByLabel('Store Roast chicken in')).toHaveValue('Freezer')
  await page.getByLabel('Store Roast chicken in').selectOption('Fridge')
  await button(page, 'Save').click()
  await expect.poll(() => app.read('pantry').items).toMatchObject([{ name, place: 'Fridge', mealsLeft: 0.5 }])
  await page.getByRole('region', { name: 'Tonight', exact: true }).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => app.read('pantry').items).toHaveLength(0)
})

test('recipe planning fits missing and multiple photos on phone and desktop', async ({ app, browser }) => {
  const { today } = app.read('home')
  const recipeIds: string[] = []
  for (const [index, color] of ['#3a684d', '#a67534', '#567aab', '#8c6289', ''].entries()) {
    const recipeId = randomUUID()
    const photoId = color ? randomUUID() : undefined
    if (photoId) {
      const data = await sharp({ create: { width: 160, height: 144, channels: 3, background: color } }).jpeg().toBuffer()
      await savePhoto(app.db, app.folder, app.alex, photoId, 'dinner', data)
    }
    app.run('addRecipe', { recipeId, photoId, name: index === 0 ? 'Slow roasted chicken with lemon and garden herbs' : `Recipe ${index + 1}`, category: 'Protein', recipe: { ingredients: [], steps: [] } })
    recipeIds.push(recipeId)
  }
  const counts = [0, 1, 2, 4]
  for (const [index, count] of counts.entries()) {
    const choices = [...recipeIds.slice(0, count), recipeIds[4]!]
    app.run('planRecipes', { day: addDays(today, index), recipeIds: choices, mainRecipeId: choices[0]! })
  }
  const { page } = await app.phone(browser, 'alex')
  for (const viewport of [{ width: 390, height: 780 }, { width: 1240, height: 800 }]) {
    await page.setViewportSize(viewport)
    for (const [index, count] of counts.entries()) {
      const day = addDays(today, index)
      await page.goto(`/?day=${day}`)
      const card = page.getByRole('region', { name: index === 0 ? 'Tonight' : longDate(day), exact: true })
      const heading = card.getByRole('heading')
      await expect(heading).toBeVisible()
      const images = card.locator('img')
      await expect(images).toHaveCount(count)
      if (count > 1) {
        await expect.poll(() => images.first().evaluate((image) => {
          const points = getComputedStyle(image).clipPath.match(/^polygon\((.*)\)$/)?.[1]?.split(',')
          if (!points) return 0
          const topRight = parseFloat(points[1]!)
          const bottomRight = parseFloat(points[2]!)
          return Math.atan2(image.clientHeight, Math.abs(topRight - bottomRight)) * 180 / Math.PI
        })).toBeCloseTo(60, 1)
      }
      const [cardBox, textBox] = await Promise.all([card.boundingBox(), heading.boundingBox()])
      expect(textBox!.x + textBox!.width).toBeLessThan(cardBox!.x + cardBox!.width)
    }
  }
})

test('finishing cooking pre-fills the last recipe rating and saves it untouched', async ({ app, browser }) => {
  const { dinnerId, recipeId } = addPasta(app)
  const { today } = app.read('home')
  for (const [offset, stars] of [[-2, 2], [-1, 4]] as const) {
    const { plannedId } = app.run('planDinner', { day: addDays(today, offset), dinnerId })
    app.run('markCooked', { plannedId })
    app.run('rateDinner', { plannedId, ratings: { [recipeId]: stars } })
  }
  app.run('updateRecipe', { recipeId, category: 'Carb' })
  const { page } = await app.phone(browser, 'alex')
  await page.getByRole('link', { name: 'Add recipe', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Garlic pasta' }).click()
  await button(page, 'Add recipe').click()
  await page.getByRole('link', { name: 'Start cooking' }).click()
  await button(page, 'Rate dinner').click()
  await expect(page.getByRole('radio', { name: '4 out of 5' })).toBeChecked()
  await expect(page.getByRole('radio', { name: 'No', exact: true })).toBeChecked()
  if (process.env.RATING_SCREENSHOT) await page.screenshot({ path: process.env.RATING_SCREENSHOT, scale: 'css' })
  await button(page, 'Save').click()
  await expect(page.getByRole('link', { name: 'Change rating' })).toBeVisible()
  expect(app.read('home').days.find((d) => d.day === today)?.planned?.rating).toBe(4)
  await page.getByRole('link', { name: 'Change rating' }).click()
  await page.getByRole('radio', { name: '1 out of 5', exact: true }).click()
  await button(page, 'Save').click()
  await expect.poll(() => app.read('recipe', { recipeId }).recipe.rating).toBe(1)
})
