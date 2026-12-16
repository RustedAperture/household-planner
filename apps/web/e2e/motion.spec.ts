import type { Locator } from '@playwright/test'
import { expect, test } from './app'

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
