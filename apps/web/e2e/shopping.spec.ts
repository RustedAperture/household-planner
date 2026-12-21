import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { addDays, longDate } from '@planner/core/domain'
import { expect, swipe, test, waitUntilSaved } from './app'

const box = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true })
const row = (page: Page, name: string) => page.getByRole('link', { name: new RegExp(`^${name}`) })
const department = (page: Page, name: string) => page.getByRole('group', { name: 'Department' }).getByRole('button', { name: new RegExp(`^${name}, `) })
const openList = async (page: Page, tripId: string) => {
  await page.goto(`/trip?id=${tripId}`)
  await expect(page.getByRole('heading', { name: 'Saturday, December 12' })).toBeVisible()
}

const changesWaiting = (page: Page) =>
  page.evaluate(() => new Promise<number>((resolve) => {
    const open = indexedDB.open('planner')
    open.onsuccess = () => {
      const count = open.result.transaction('changes').objectStore('changes').count()
      count.onsuccess = () => resolve(count.result)
    }
  }))

test('one phone sees the other phone’s changes without reloading', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk', 'Butter'])
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  await openList(alex.page, tripId)
  await openList(sam.page, tripId)

  await box(alex.page, 'Milk').click()
  await expect(box(sam.page, 'Milk')).toBeChecked()
  await expect(sam.page.getByRole('img', { name: 'Alex' })).toHaveCount(2)

  await alex.page.getByRole('button', { name: 'Undo' }).click()
  await expect(box(sam.page, 'Milk')).not.toBeChecked()

  await sam.page.getByLabel('Add an item').fill('Eggs')
  await sam.page.keyboard.press('Enter')
  await expect(box(alex.page, 'Eggs')).toBeVisible()
})

test('changes made with no signal survive closing the page, then sync', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk', 'Cheddar', 'Butter'])
  const { page, context } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  await waitUntilSaved(page)

  await context.setOffline(true)
  await box(page, 'Milk').click()
  await expect(box(page, 'Milk')).toBeChecked()
  await page.getByLabel('Add an item').fill('Daikon')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Daikon added to Produce')).toBeVisible()
  // The list stays where it was, though Produce comes first.
  await expect(box(page, 'Milk')).toBeVisible()
  await expect(page.getByText('No signal, 2 changes waiting')).toBeVisible()
  await page.close()

  const reopened = await context.newPage()
  await reopened.goto(`/trip?id=${tripId}`)
  await expect(box(reopened, 'Daikon')).toBeVisible()
  await department(reopened, 'Dairy & Eggs').click()
  await expect(box(reopened, 'Milk')).toBeChecked()
  await expect(reopened.getByText('No signal, 2 changes waiting')).toBeVisible()
  await box(reopened, 'Butter').click()
  await expect(reopened.getByText('No signal, 3 changes waiting')).toBeVisible()
  expect(app.list(tripId).flatMap((i) => i.marks)).toEqual([])

  await context.setOffline(false)
  await expect(reopened.getByText(/No signal/)).toBeHidden({ timeout: 20_000 })
  expect(app.list(tripId).filter((i) => i.marks.length > 0).map((i) => i.name).sort()).toEqual(['Butter', 'Milk'])
  expect(app.list(tripId).filter((i) => i.name === 'Daikon')).toHaveLength(1)
})

test('the app opens on its first screen with no signal and offers the saved list', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const { page, context } = await app.phone(browser, 'alex')
  // Cloudflare kept this file, and then a phone never hears of a new version.
  expect((await page.request.get(`${app.url}/serwist/sw.js`)).headers()['cache-control']).toBe('no-store')
  await waitUntilSaved(page)
  // Nobody opened the list on this phone. The app saves the next one by itself.
  await expect.poll(() => page.evaluate(async () => {
    // Opening it first would make an empty one in the app's place.
    if (!(await indexedDB.databases()).some((d) => d.name === 'planner')) return 0
    return new Promise((resolve) => {
    const open = indexedDB.open('planner')
    open.onsuccess = () => {
      const count = open.result.transaction('lists').objectStore('lists').count()
      count.onsuccess = () => (open.result.close(), resolve(count.result))
    }
    })
  })).toBe(1)
  await page.close()

  await context.setOffline(true)
  const opened = await context.newPage()
  await opened.goto('/trips')
  await opened.getByRole('link', { name: /Open the Sat, Dec 12 list/ }).click()
  await expect(box(opened, 'Milk')).toBeVisible()
  expect(tripId).toBeTruthy()
})

test('two phones offline at once: Purchased beats Skip, and nothing is lost', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk', 'Butter'])
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  await openList(alex.page, tripId)
  await openList(sam.page, tripId)
  await alex.context.setOffline(true)
  await sam.context.setOffline(true)

  await swipe(alex.page, row(alex.page, 'Milk'), -140)
  await expect(alex.page.getByRole('button', { name: 'Put back Milk' })).toBeVisible()
  await box(sam.page, 'Milk').click()
  await box(sam.page, 'Butter').click()
  await box(alex.page, 'Butter').click()

  await sam.context.setOffline(false)
  await expect(sam.page.getByText(/No signal/)).toBeHidden({ timeout: 20_000 })
  await alex.context.setOffline(false)
  await expect(box(alex.page, 'Milk')).toBeChecked({ timeout: 20_000 })
  await expect(box(sam.page, 'Milk')).toBeChecked()

  // Both bought butter. Alex takes their own tick back, and Sam's still counts.
  await alex.page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => app.list(tripId).find((i) => i.name === 'Butter')!.marks.map((m) => m.userId)).toEqual([app.sam.userId])
  await expect(box(alex.page, 'Butter')).toBeChecked()
})

test('recipe planning refreshes an offline list on reconnect', async ({ app, browser }) => {
  const { today } = app.read('home')
  const first = addDays(today, 1)
  const tripId = randomUUID()
  app.run('createTrip', { tripId, shopOn: today, firstDinner: first, lastDinner: first })
  app.run('addItem', { tripId, itemId: randomUUID(), name: 'Carrots', department: 'Produce' })
  const { page, context } = await app.phone(browser, 'alex')
  await page.goto(`/trip?id=${tripId}`)
  await expect(box(page, 'Carrots')).toBeVisible()
  await waitUntilSaved(page)
  await context.setOffline(true)
  const recipeId = randomUUID()
  app.run('addRecipe', { recipeId, name: 'Roast beets', category: 'Vegetarian', recipe: { ingredients: [{ food: 'Beets', amount: 2 }], steps: [] } }, app.sam)
  app.run('planRecipes', { day: first, recipeIds: [recipeId], mainRecipeId: recipeId }, app.sam)
  expect(app.list(tripId)).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Beets', amount: 2 })]))
  await context.setOffline(false)
  await expect(department(page, 'Other')).toBeVisible({ timeout: 20_000 })
  await expect(box(page, 'Carrots')).toBeVisible()
  await department(page, 'Other').click()
  await expect(box(page, 'Beets')).toBeVisible()
})

test('a purchase made with no signal brings back a list the other person deleted', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk', 'Butter'])
  const { page, context } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  await waitUntilSaved(page)
  await context.setOffline(true)
  await box(page, 'Milk').click()
  await expect(page.getByText('No signal, 1 change waiting')).toBeVisible()
  app.run('removeTrip', { tripId }, app.sam)
  await context.setOffline(false)
  await expect(page.getByText(/No signal/)).toBeHidden({ timeout: 20_000 })
  await expect(box(page, 'Milk')).toBeChecked()
  expect(app.list(tripId).filter((i) => i.marks.length > 0).map((i) => i.name)).toEqual(['Milk'])
})

test('a tick on a list that is not on screen is still sent', async ({ app, browser }) => {
  app.addTrip(['Eggs'], '2026-12-05')
  const tripId = app.addTrip(['Milk'])
  const { page, context } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  await waitUntilSaved(page)
  await context.setOffline(true)
  await box(page, 'Milk').click()
  await page.getByRole('button', { name: 'Back' }).click()
  app.run('finishTrip', { tripId, isDone: true }, app.sam)
  await context.setOffline(false)
  await expect.poll(() => app.list(tripId)[0]!.marks.length, { timeout: 25_000 }).toBe(1)
})

test('an untick for a deleted list does not stay waiting for ever', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const { page, context } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  await box(page, 'Milk').click()
  await expect.poll(() => app.list(tripId)[0]!.marks.length).toBe(1)
  await waitUntilSaved(page)
  await context.setOffline(true)
  await box(page, 'Milk').click()
  await expect(page.getByText('No signal, 1 change waiting')).toBeVisible()
  app.run('clearItem', { itemId: app.list(tripId)[0]!.id, seen: app.list(tripId)[0]!.marks.map((m) => m.id) })
  app.run('removeTrip', { tripId }, app.sam)
  await context.setOffline(false)
  await expect(page.getByText('That trip is no longer here.')).toBeVisible({ timeout: 20_000 })
})

test('an answer lost on the way back does not repeat the change', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const { page } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  let isLost = false
  await page.route('**/api/shopping/sync', async (route) => {
    if (isLost || !route.request().postData()?.includes('addItem')) return route.continue()
    isLost = true
    await route.fetch({ maxRetries: 2 })
    await route.abort()
  })
  await page.getByLabel('Add an item').fill('Eggs')
  await page.keyboard.press('Enter')
  await expect.poll(() => isLost).toBe(true)
  await expect(page.getByText(/No signal/)).toBeHidden({ timeout: 20_000 })
  expect(app.list(tripId).filter((i) => i.name === 'Eggs')).toHaveLength(1)
})

test('a power cut on the server loses nothing the phone was told is saved', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk', 'Butter'])
  const { page } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  await box(page, 'Milk').click()
  await expect(box(page, 'Milk')).toBeChecked()
  await expect.poll(() => changesWaiting(page)).toBe(0)
  await app.halt()
  await box(page, 'Butter').click()
  await expect(page.getByText('No signal, 1 change waiting')).toBeVisible()
  await app.boot()
  await expect(page.getByText(/No signal/)).toBeHidden({ timeout: 20_000 })
  expect(app.list(tripId).every((i) => i.marks.length === 1)).toBe(true)
})

test('an expired login keeps the list and its waiting changes', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const { page, context } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  await waitUntilSaved(page)
  await context.setOffline(true)
  await box(page, 'Milk').click()
  await context.clearCookies()
  await context.setOffline(false)
  await expect(page.getByText('Signed out, 1 change waiting')).toBeVisible({ timeout: 20_000 })
  await page.getByRole('link', { name: 'Sign in' }).click()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(box(page, 'Milk')).toBeChecked()
  await expect.poll(() => app.list(tripId)[0]!.marks.length).toBe(1)
})

test('a removed person’s phone clears what it saved', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const { page } = await app.phone(browser, 'sam')
  await openList(page, tripId)
  app.run('removeMember', { memberId: app.sam.memberId })
  await box(page, 'Milk').click()
  await expect(page.getByText(/You are not in this household any more/)).toBeVisible()
  const saved = await page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('planner')
    open.onsuccess = () => {
      const tx = open.result.transaction(['lists', 'changes'])
      const counts = ['lists', 'changes'].map((name) => tx.objectStore(name).count())
      tx.oncomplete = () => resolve([...counts.map((c) => c.result), localStorage.getItem('planner-member')])
    }
  }))
  expect(saved).toEqual([0, 0, null])
})

test('rows do not move under a finger when the other phone adds something', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const storeId = randomUUID()
  app.run('saveStore', { storeId, name: 'Corner Market', bestFor: '', loyalty: '' })
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  await openList(alex.page, tripId)
  await openList(sam.page, tripId)
  await box(alex.page, 'Milk').hover()
  await alex.page.mouse.down()
  // A named store goes above "Any store", so showing the butter now would push milk down.
  app.run('addItem', { tripId, itemId: randomUUID(), name: 'Butter', storeId }, app.sam)
  await expect(box(sam.page, 'Butter')).toBeVisible()
  await alex.page.waitForTimeout(2_500)
  await expect(box(alex.page, 'Butter')).toBeHidden()
  await alex.page.mouse.up()
  await expect(box(alex.page, 'Butter')).toBeVisible()
})

test('rows do not move under a finger when a check goes away or the signal drops', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk', 'Butter'])
  for (const item of app.list(tripId)) app.run('updateItem', { itemId: item.id, quotedCents: null })
  const { page, context } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  await expect(page.getByRole('region', { name: 'Check' })).toBeVisible()
  const top = async () => Math.round((await box(page, 'Butter').boundingBox())!.y + (await page.locator('[data-frame]').evaluate((el) => el.scrollTop)))
  const before = await top()
  await box(page, 'Milk').click()
  await context.setOffline(true)
  await expect(box(page, 'Milk')).toBeChecked()
  for (let i = 0; i < 5; i++) {
    expect(await top()).toBe(before)
    await page.waitForTimeout(150)
  }
  await expect(page.getByText(/No signal/)).toBeVisible()
})

test('a trip’s dates are changed, and "Shopping is done" can be taken back', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/trips')
  await page.getByRole('button', { name: 'Change dates of Saturday, December 12' }).click()
  await page.getByLabel('Shopping day').fill('2026-12-13')
  await page.getByRole('button', { name: 'Save' }).click()
  const moved = page.getByRole('button', { name: 'Change dates of Sunday, December 13' })
  await expect(moved).toBeVisible()
  await page.getByRole('button', { name: 'Shopping is done' }).click()
  await expect(page.getByRole('heading', { name: 'Earlier trips' })).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(moved).toBeVisible()
  expect(app.read('trips').open).toMatchObject([{ id: tripId, shopOn: '2026-12-13' }])
})

test('a page of the first version that is still open can save its shopping data', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await openList(page, app.addTrip(['Milk']))
  await expect.poll(() => changesWaiting(page)).toBe(0)
  const opened = await page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('planner', 1)
    open.onsuccess = () => resolve('saved')
    open.onerror = () => resolve(open.error?.name)
  }))
  expect(opened).toBe('saved')
})

test('signing out asks first when changes are not saved yet', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const { page } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  await page.route('**/api/shopping/sync', (route) => route.abort())
  await box(page, 'Milk').click()
  await expect(page.getByText('No signal, 1 change waiting')).toBeVisible()
  await page.goto('/settings/household')
  await page.getByText('Alex (you)').click()
  await page.getByRole('button', { name: 'Sign out of this phone' }).click()
  await expect(page.getByText('Some changes or receipt photos on this phone are not saved yet.')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.unroute('**/api/shopping/sync')
  await expect.poll(() => app.list(tripId)[0]!.marks.length, { timeout: 25_000 }).toBe(1)
})

test('a removed phone stays empty when an answer was still on its way', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const { page } = await app.phone(browser, 'sam')
  await openList(page, tripId)
  let letGo = () => {}
  const held = new Promise<void>((resolve) => (letGo = resolve))
  let isHeld = false
  await page.route('**/api/shopping/sync', async (route) => {
    const response = await route.fetch()
    isHeld = true
    await held
    await route.fulfill({ response }).catch(() => {})
  })
  await box(page, 'Milk').click()
  await expect.poll(() => isHeld).toBe(true)
  app.run('removeMember', { memberId: app.sam.memberId })
  // Turning the screen on again is what makes the app ask the server who it is.
  await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByText(/You are not in this household any more/)).toBeVisible()
  letGo()
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('planner')
    open.onsuccess = () => {
      const count = open.result.transaction('lists').objectStore('lists').count()
      count.onsuccess = () => resolve(count.result)
    }
  }))).toBe(0)
})

test('a row does not move under a finger when the other phone puts back what I just ticked', async ({ app, browser }) => {
  // Long enough that the avatar of a ticked row needs a second line.
  const long = 'Sourdough sandwich bread with seeds'
  const tripId = app.addTrip([long, 'Milk'])
  for (const item of app.list(tripId)) app.run('updateItem', { itemId: item.id, department: 'Dairy & Eggs' })
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  await openList(alex.page, tripId)
  await openList(sam.page, tripId)
  const top = async () => Math.round((await box(alex.page, 'Milk').boundingBox())!.y)
  const unticked = await top()
  await box(alex.page, long).click()
  await expect(box(alex.page, long)).toBeChecked()
  await expect(box(sam.page, long)).toBeChecked()
  await box(alex.page, 'Milk').hover()
  await alex.page.mouse.down()
  const held = await top()
  expect(held).toBeGreaterThan(unticked)
  await box(sam.page, long).click()
  await expect.poll(() => app.list(tripId).flatMap((i) => i.marks).length).toBe(0)
  await alex.page.waitForTimeout(2_000)
  expect(await top()).toBe(held)
  await alex.page.mouse.up()
  await expect(box(alex.page, long)).not.toBeChecked()
})

test('a row does not move under a finger when the other phone changes its department', async ({ app, browser }) => {
  const tripId = app.addTrip(['Butter', 'Milk'])
  const { page } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  const before = (await box(page, 'Milk').boundingBox())!.y
  await box(page, 'Milk').hover()
  await page.mouse.down()
  const butter = app.list(tripId).find((i) => i.name === 'Butter')!
  app.run('updateItem', { itemId: butter.id, department: 'Household', quotedCents: 999 }, app.sam)
  // The total above the rows has a fixed height, so it can follow at once.
  await expect(page.getByText('$12.99')).toBeVisible()
  await page.waitForTimeout(2_000)
  expect((await box(page, 'Milk').boundingBox())!.y).toBe(before)
  await page.mouse.up()
  await expect(department(page, 'Household')).toBeVisible()
})

test('a swipe to the right buys, a swipe to the left skips, and both can be taken back', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk', 'Butter'])
  const { page } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  const marks = () => Object.fromEntries(app.list(tripId).map((i) => [i.name, i.marks.map((m) => m.kind)]))

  await swipe(page, row(page, 'Milk'), 40)
  await page.waitForTimeout(300)
  expect(marks()).toEqual({ Milk: [], Butter: [] })

  await swipe(page, row(page, 'Milk'), 140)
  await expect(box(page, 'Milk')).toBeChecked()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await swipe(page, row(page, 'Butter'), -140)
  await expect(page.getByRole('region', { name: 'Skipped' })).toContainText('Butter')
  await expect.poll(marks).toEqual({ Milk: ['purchased'], Butter: ['skipped'] })
  await page.getByRole('button', { name: 'Put back Butter' }).click()
  await swipe(page, row(page, 'Milk'), 140)
  await expect.poll(marks).toEqual({ Milk: [], Butter: [] })
})

test('an item added from Home goes on the next list, and shows on the other phone’s Home', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  const card = (page: Page) => page.getByRole('region', { name: 'Shopping list' })
  await expect(card(sam.page)).toContainText('1 to buy')
  await card(alex.page).getByLabel('Add an item').fill('Eggs')
  await card(alex.page).getByRole('button', { name: 'Add item' }).click()
  for (const { page } of [alex, sam]) await expect(card(page).getByRole('listitem')).toHaveText(['Eggs', 'Milk'])
  expect(app.list(tripId).map((i) => i.name)).toEqual(['Milk', 'Eggs'])
})

test('departments go in the order they were dragged into, on both phones', async ({ app, browser }) => {
  const tripId = app.addTrip([])
  for (const name of ['Lemons', 'Bread', 'Butter']) app.run('addItem', { tripId, itemId: randomUUID(), name })
  const sam = await app.phone(browser, 'sam')
  await openList(sam.page, tripId)
  const shown = () => sam.page.getByRole('group', { name: 'Department' }).getByRole('button').allInnerTexts().then((all) => all.map((text) => text.split('\n')[0]))
  await expect.poll(shown).toEqual(['Produce', 'Bakery', 'Dairy & Eggs'])

  const { page } = await app.phone(browser, 'alex')
  await page.goto('/settings/departments')
  const handle = (name: string) => page.getByRole('button', { name: new RegExp(`^Move ${name},`) })
  const middle = async (name: string) => {
    const box = (await handle(name).boundingBox())!
    return [box.x + box.width / 2, box.y + box.height / 2] as const
  }
  await page.mouse.move(...(await middle('Dairy & Eggs')))
  const top = await middle('Produce')
  await page.mouse.down()
  await page.mouse.move(...top, { steps: 8 })
  await page.mouse.up()
  await handle('Produce').press('ArrowDown')
  await expect(page.getByRole('listitem')).toHaveText(['Dairy & Eggs', 'Bakery', 'Produce', 'Meat & Fish', 'Deli', 'Frozen', 'Groceries', 'Household', 'Other'])
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(shown).toEqual(['Dairy & Eggs', 'Bakery', 'Produce'])
})

test('a department is added for an item, and one that is removed goes under Other', async ({ app, browser }) => {
  const tripId = app.addTrip([])
  const [soap, shampoo] = [randomUUID(), randomUUID()]
  app.run('addItem', { tripId, itemId: soap, name: 'Soap' })
  app.run('addItem', { tripId, itemId: shampoo, name: 'Shampoo' })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/settings/departments')
  await page.getByRole('button', { name: 'Remove Household' }).click()
  await page.getByRole('button', { name: 'Add a department' }).click()
  await page.getByLabel('Name').fill('Pharmacy')
  await page.getByRole('switch', { name: 'It holds food' }).click()
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()

  await openList(page, tripId)
  await page.getByLabel('Add an item').fill('Detergent')
  await page.getByRole('button', { name: 'Add item' }).click()
  await expect(page.getByText('Detergent added to Other')).toBeVisible()
  await expect(department(page, 'Other')).toContainText('3')
  await page.goto(`/trip?id=${tripId}&item=${shampoo}`)
  await page.getByRole('combobox', { name: 'Department' }).selectOption('Pharmacy')
  await page.getByRole('button', { name: 'Save' }).click()
  await department(page, 'Pharmacy').click()
  await page.getByRole('checkbox', { name: 'Shampoo' }).click()
  await expect(page.getByRole('checkbox', { name: 'Shampoo' })).toBeChecked()
  await expect.poll(() => app.list(tripId).find((i) => i.id === shampoo)!.marks.length).toBe(1)
  expect(app.read('pantry').items).toEqual([])
})

test('each department shows its stores, with a lower price paid somewhere else', async ({ app, browser }) => {
  const stores = ['Corner Market', 'Green Grocer'].map((name) => {
    const storeId = randomUUID()
    app.run('saveStore', { storeId, name, bestFor: '', loyalty: '' })
    return storeId
  })
  const receiptId = randomUUID()
  app.run('saveReceipt', { receiptId, store: 'Green Grocer', boughtOn: '2026-12-01', totalCents: 249, lines: [{ name: 'Lemons', cents: 249 }] })
  app.run('confirmReceipt', { receiptId, version: app.read('receipt', { receiptId }).version })
  const tripId = app.addTrip([])
  for (const [i, name] of ['Lemons', 'Apples', 'Bread'].entries()) app.run('addItem', { tripId, itemId: randomUUID(), name, storeId: stores[i % 2]!, quotedCents: 399 })
  const { page } = await app.phone(browser, 'alex')
  await openList(page, tripId)

  await expect(page.getByRole('region', { name: 'Corner Market' })).toContainText('$2.49 at Green Grocer, December 1')
  await expect(page.getByRole('region', { name: 'Green Grocer' })).toContainText('Apples')
  await expect(box(page, 'Bread')).toBeHidden()
  await box(page, 'Lemons').click()
  await box(page, 'Apples').click()
  await expect(page.getByRole('button', { name: 'Produce, 0 left' })).toBeVisible()
  await department(page, 'Bakery').click()
  await expect(box(page, 'Bread')).toBeVisible()
})

test('a changed dinner only changes the list once someone says so', async ({ app, browser }) => {
  const today = app.read('home').today
  const dinners = [['Tacos', 'Corn tortillas'], ['Soup', 'Leeks']].map(([name, food]) => {
    const dinnerId = randomUUID()
    app.run('addDinner', { dinnerId, name: name!, type: 'Carb', recipes: [{ label: 'Main', recipeId: randomUUID(), new: { name: name!, recipe: { ingredients: [{ food: food! }], steps: [] } } }] })
    return dinnerId
  })
  const day = addDays(today, 1)
  app.run('planDinner', { day, dinnerId: dinners[0]! })
  const tripId = randomUUID()
  app.run('createTrip', { tripId, shopOn: today, firstDinner: day, lastDinner: day })
  app.run('planDinner', { day, dinnerId: dinners[1]! })
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/trip?id=${tripId}`)
  const ask = page.getByRole('region', { name: 'Dinners changed' })
  await expect(ask).toContainText('Add leeks')
  await expect(ask).toContainText('Remove corn tortillas')
  expect(app.list(tripId).map((i) => i.name)).toEqual(['Corn tortillas'])
  await ask.getByRole('button', { name: 'Update list' }).click()
  await expect(ask).toHaveCount(0)
  expect(app.list(tripId).map((i) => i.name)).toEqual(['Leeks'])

  app.run('planDinner', { day, dinnerId: dinners[0]! })
  await page.reload()
  await ask.getByRole('button', { name: 'Not now' }).click()
  await expect(ask).toHaveCount(0)
  expect(app.list(tripId).map((i) => i.name)).toEqual(['Leeks'])
})

test('days far ahead are planned for a trip, and its dates are still there afterwards', async ({ app, browser }) => {
  const today = app.read('home').today
  const [first, last] = [addDays(today, 20), addDays(today, 22)]
  app.run('addRecipe', { recipeId: randomUUID(), name: 'Garlic pasta', category: 'Carb', recipe: { ingredients: [{ food: 'Spaghetti' }], steps: [] } })
  app.run('addRecipe', { recipeId: randomUUID(), name: 'Frozen pizza', category: 'Easy', recipe: { ingredients: [], steps: [] } })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/trips/new')
  await page.getByLabel('Last dinner').fill(last)
  await page.getByLabel('First dinner').fill(first)
  await page.getByRole('button', { name: 'Plan more dinners' }).click()
  await expect(page.getByText('0 of 3 days planned')).toBeVisible()
  await page.getByRole('link', { name: 'Add recipe', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Garlic pasta', exact: true }).click()
  await page.getByRole('button', { name: 'Add recipe', exact: true }).click()
  await expect(page.getByRole('heading', { name: `For ${longDate(addDays(first, 1))}` })).toBeVisible()
  await page.getByRole('link', { name: 'Add recipe', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Frozen pizza', exact: true }).click()
  await page.getByRole('button', { name: 'Add recipe', exact: true }).click()
  await expect(page.getByText('2 of 3 days planned')).toBeVisible()
  await page.getByRole('button', { name: 'Eating out' }).click()
  await expect(page.getByText('3 of 3 days planned')).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByLabel('First dinner')).toHaveValue(first)
  await expect(page.getByLabel('Last dinner')).toHaveValue(last)
  await expect(page.getByText('Frozen pizza')).toBeVisible()
  await page.getByRole('button', { name: 'Make the list' }).click()
  await department(page, 'Groceries').click()
  await expect(box(page, 'Spaghetti')).toBeVisible()
  // A link to a day outside these 14 turns to the days that hold it.
  await page.goto(`/?day=${first}`)
  await expect(page.getByRole('region', { name: longDate(first) })).toContainText('Garlic pasta')
})
