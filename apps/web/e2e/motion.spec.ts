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
