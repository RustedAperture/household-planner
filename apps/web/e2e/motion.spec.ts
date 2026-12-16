import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expect, swipe, test } from './app'

/** How far apart two boxes are, at their furthest edge. */
async function gap(a: Locator, b: Locator) {
  const [x, y] = [(await a.boundingBox())!, (await b.boundingBox())!]
  return Math.max(Math.abs(x.x - y.x), Math.abs(x.y - y.y), Math.abs(x.width - y.width), Math.abs(x.height - y.height))
}

test('the tab highlight ends under the picked tab', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  const tabs = page.getByRole('banner')
  for (const name of ['Food', 'Pantry', 'Plan']) {
    const tab = tabs.getByRole('link', { name, exact: true })
    await tab.click()
    await expect(tab).toHaveAttribute('aria-current', 'page')
    await expect.poll(() => gap(tabs.locator('[data-thumb]'), tab)).toBeLessThanOrEqual(1)
  }
})

test('a closed sheet leaves nothing over the page and gives focus back', async ({ app, browser }) => {
  app.run('addPantryItem', { name: 'Rice', level: 'in' })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/pantry')
  const opener = page.getByRole('button', { name: 'Rice', exact: true })
  await opener.click()
  await expect(page.getByRole('dialog', { name: 'Rice' })).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(opener).toBeFocused()
  await page.getByRole('banner').getByRole('link', { name: 'Food', exact: true }).click()
  await expect(page).toHaveURL(/\/dinners$/)
})

test('the toast leaves after its action is used', async ({ app, browser }) => {
  app.run('addPantryItem', { name: 'Rice', level: 'in' })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/pantry')
  const stock = page.getByRole('radiogroup', { name: 'Stock of Rice' })
  await stock.getByRole('radio', { name: 'Out' }).click()
  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('status')).toHaveCount(0)
  await expect(stock.getByRole('radio', { name: 'In' })).toBeChecked()
})

test('a folded group hides its rows from taps and screen readers', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/trip?id=${tripId}`)
  const milk = page.getByRole('checkbox', { name: 'Milk', exact: true })
  await expect(milk).toBeVisible()
  const header = page.getByRole('main').locator('button[aria-expanded]').first()
  await header.click()
  await expect(header).toHaveAttribute('aria-expanded', 'false')
  await expect(milk).toHaveCount(0)
  await header.click()
  await expect(milk).toBeVisible()
})

const mondays = (page: Page) => page.getByRole('button', { name: /^Monday/ })

test('tapping ahead fast leaves one grid on the last page', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await expect(mondays(page)).toHaveCount(2)
  const next = page.getByRole('button', { name: 'Next 14 days' })
  for (let i = 0; i < 3; i++) await next.click()
  await expect(page.getByRole('heading', { name: app.read('home', { page: 3 }).range })).toBeVisible()
  await expect(mondays(page)).toHaveCount(2)
})

test('with Reduce Motion on, a new page of days does not slide', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(mondays(page)).toHaveCount(2)
  await page.getByRole('button', { name: 'Next 14 days' }).click()
  const moves = new Set<string>()
  for (let i = 0; i < 15; i++) {
    for (const t of await mondays(page).evaluateAll((all) => all.map((b) => getComputedStyle(b.parentElement!).transform))) moves.add(t)
    await page.waitForTimeout(25)
  }
  expect([...moves].filter((t) => t !== 'none' && t !== 'matrix(1, 0, 0, 1, 0, 0)')).toEqual([])
})

test('a skipped item leaves its store and shows once under Skipped', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk', 'Butter'])
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/trip?id=${tripId}`)
  await swipe(page, page.getByRole('link', { name: /^Butter/ }), -140)
  const skipped = page.getByRole('region', { name: 'Skipped' })
  await expect(skipped).toContainText('Butter')
  await expect(page.getByRole('main').getByText('Butter')).toHaveCount(1)
  await expect(page.getByRole('checkbox', { name: 'Butter', exact: true })).toHaveCount(0)
})

test('closing a list item’s sheet gives focus back to its row', async ({ app, browser }) => {
  const tripId = app.addTrip(['Milk'])
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/trip?id=${tripId}`)
  const milk = page.getByRole('link', { name: /^Milk/ })
  await milk.click()
  await page.getByRole('dialog', { name: 'Milk' }).getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(milk).toBeFocused()
})

test('a stock highlight stays with its row when rows above it go away', async ({ app, browser }) => {
  for (const name of ['Apples', 'Bread', 'Rice']) app.run('addPantryItem', { name, level: 'in' })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/pantry')
  const rice = page.getByRole('radiogroup', { name: 'Stock of Rice' })
  await expect(rice).toBeVisible()
  await page.getByLabel('Search pantry').fill('Rice')
  await expect(page.getByRole('radiogroup', { name: 'Stock of Bread' })).toHaveCount(0)
  expect(await gap(rice.locator('[data-thumb]'), rice.getByRole('radio', { name: 'In' }))).toBeLessThanOrEqual(1)
})

test('a sheet opened from another sheet gives focus back to the row on the page', async ({ app, browser }) => {
  app.run('saveUsual', { usualId: randomUUID(), area: 'Breakfast', name: 'Cereal', kinds: [] })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/dinners?show=breakfast')
  const cereal = page.getByRole('button', { name: /^Cereal/ })
  await cereal.click()
  await page.getByRole('dialog', { name: 'Cereal' }).getByRole('button', { name: 'Edit' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true)
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(cereal).toBeFocused()
})
