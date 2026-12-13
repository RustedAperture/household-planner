import type { Page } from '@playwright/test'
import { expect, test, waitUntilSaved } from './app'

const box = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true })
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
  const tripId = app.addTrip(['Milk', 'Bread'])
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
  const tripId = app.addTrip(['Milk', 'Bread', 'Butter'])
  const { page, context } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  await waitUntilSaved(page)

  await context.setOffline(true)
  await box(page, 'Milk').click()
  await expect(box(page, 'Milk')).toBeChecked()
  await page.getByLabel('Add an item').fill('Daikon')
  await page.keyboard.press('Enter')
  await expect(box(page, 'Daikon')).toBeVisible()
  await expect(page.getByText('No signal, 2 changes waiting')).toBeVisible()
  await page.close()

  const reopened = await context.newPage()
  await reopened.goto(`/trip?id=${tripId}`)
  await expect(box(reopened, 'Milk')).toBeChecked()
  await expect(box(reopened, 'Daikon')).toBeVisible()
  await expect(reopened.getByText('No signal, 2 changes waiting')).toBeVisible()
  await box(reopened, 'Bread').click()
  await expect(reopened.getByText('No signal, 3 changes waiting')).toBeVisible()
  expect(app.list(tripId).flatMap((i) => i.marks)).toEqual([])

  await context.setOffline(false)
  await expect(reopened.getByText(/No signal/)).toBeHidden({ timeout: 20_000 })
  expect(app.list(tripId).filter((i) => i.marks.length > 0).map((i) => i.name).sort()).toEqual(['Bread', 'Milk'])
  expect(app.list(tripId).filter((i) => i.name === 'Daikon')).toHaveLength(1)
})

test('the app opens on its first screen with no signal and offers the saved list', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const { page, context } = await app.phone(browser, 'alex')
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
  const tripId = app.addTrip(['Milk', 'Bread'])
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  await openList(alex.page, tripId)
  await openList(sam.page, tripId)
  await alex.context.setOffline(true)
  await sam.context.setOffline(true)

  await alex.page.getByRole('link', { name: 'Milk' }).click()
  await alex.page.getByRole('dialog').getByRole('button', { name: 'Skip' }).click()
  await expect(alex.page.getByRole('button', { name: 'Put back' })).toBeVisible()
  await box(sam.page, 'Milk').click()
  await box(sam.page, 'Bread').click()
  await box(alex.page, 'Bread').click()

  await sam.context.setOffline(false)
  await expect(sam.page.getByText(/No signal/)).toBeHidden({ timeout: 20_000 })
  await alex.context.setOffline(false)
  await expect(box(alex.page, 'Milk')).toBeChecked({ timeout: 20_000 })
  await expect(box(sam.page, 'Milk')).toBeChecked()

  // Both bought bread. Alex takes their own tick back, and Sam's still counts.
  await alex.page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => app.list(tripId).find((i) => i.name === 'Bread')!.marks.map((m) => m.userId)).toEqual([app.sam.userId])
  await expect(box(alex.page, 'Bread')).toBeChecked()
})

test('a purchase made with no signal brings back a list the other person deleted', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk', 'Bread'])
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
    await route.fetch()
    await route.abort()
  })
  await page.getByLabel('Add an item').fill('Eggs')
  await page.keyboard.press('Enter')
  await expect.poll(() => isLost).toBe(true)
  await expect(page.getByText(/No signal/)).toBeHidden({ timeout: 20_000 })
  expect(app.list(tripId).filter((i) => i.name === 'Eggs')).toHaveLength(1)
})

test('a power cut on the server loses nothing the phone was told is saved', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk', 'Bread'])
  const { page } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  await box(page, 'Milk').click()
  await expect(box(page, 'Milk')).toBeChecked()
  await expect.poll(() => changesWaiting(page)).toBe(0)
  await app.halt()
  await box(page, 'Bread').click()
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
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  await openList(alex.page, tripId)
  await openList(sam.page, tripId)
  await box(alex.page, 'Milk').hover()
  await alex.page.mouse.down()
  await sam.page.getByLabel('Add an item').fill('Apples')
  await sam.page.keyboard.press('Enter')
  // Apples go above milk, so showing them now would push milk down.
  await expect.poll(() => app.list(tripId).length).toBe(2)
  await alex.page.waitForTimeout(2_500)
  await expect(box(alex.page, 'Apples')).toBeHidden()
  await alex.page.mouse.up()
  await expect(box(alex.page, 'Apples')).toBeVisible()
})

test('rows do not move under a finger when a check goes away or the signal drops', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk', 'Bread'])
  for (const item of app.list(tripId)) app.run('updateItem', { itemId: item.id, quotedCents: null })
  const { page, context } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  await expect(page.getByRole('region', { name: 'Check' })).toBeVisible()
  const top = async () => Math.round((await box(page, 'Bread').boundingBox())!.y + (await page.evaluate(() => scrollY)))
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
  const more = (day: string) => page.getByRole('button', { name: `More for ${day}` })
  await more('Saturday, December 12').click()
  await page.getByRole('button', { name: 'Change dates' }).click()
  await page.getByLabel('Shopping day').fill('2026-12-13')
  await page.getByRole('button', { name: 'Save' }).click()
  await more('Sunday, December 13').click()
  await page.getByRole('button', { name: 'Shopping is done' }).click()
  await expect(page.getByRole('heading', { name: 'Earlier trips' })).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(more('Sunday, December 13')).toBeVisible()
  expect(app.read('trips').open).toMatchObject([{ id: tripId, shopOn: '2026-12-13' }])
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
  await expect(page.getByText('Some shopping changes on this phone are not saved yet.')).toBeVisible()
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
  for (const item of app.list(tripId)) app.run('updateItem', { itemId: item.id, department: 'Dairy' })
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
  const tripId = app.addTrip(['Milk', 'Bread'])
  const { page } = await app.phone(browser, 'alex')
  await openList(page, tripId)
  const before = (await box(page, 'Milk').boundingBox())!.y
  await box(page, 'Milk').hover()
  await page.mouse.down()
  const bread = app.list(tripId).find((i) => i.name === 'Bread')!
  app.run('updateItem', { itemId: bread.id, department: 'Household', quotedCents: 999 }, app.sam)
  // The total above the rows has a fixed height, so it can follow at once.
  await expect(page.getByText('$12.99')).toBeVisible()
  await page.waitForTimeout(2_000)
  expect((await box(page, 'Milk').boundingBox())!.y).toBe(before)
  await page.mouse.up()
  await expect(page.getByRole('region', { name: 'Household' })).toBeVisible()
})
