import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { expect, swipe, test } from './app'

const DESKTOP = { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false }
const frame = (page: Page) => page.locator('[data-frame]')
const bottomOf = async (page: Page, name: string) => {
  const box = (await page.getByRole('dialog').getByRole('button', { name, exact: true }).boundingBox())!
  return box.y + box.height
}

test('Back opens a long page where it was left', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex')
  await page.goto('/dinners')
  await page.getByRole('link', { name: /Tomato, egg and tofu/ }).scrollIntoViewIfNeeded()
  const top = await frame(page).evaluate((el) => el.scrollTop)
  expect(top).toBeGreaterThan(200)
  await page.getByRole('link', { name: /Tomato, egg and tofu/ }).click()
  await expect(page.getByRole('button', { name: 'Plan this dinner' })).toBeVisible()
  expect(await frame(page).evaluate((el) => el.scrollTop)).toBe(0)
  await page.getByRole('button', { name: 'Back' }).click()
  await expect.poll(() => frame(page).evaluate((el) => el.scrollTop)).toBe(top)
})

test('a list keeps its place through an item, its dinner, and back', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex', { viewport: { width: 390, height: 480 } })
  await page.goto(`/trip?id=${demo.read('trips').open[0]!.id}`)
  const top = () => frame(page).evaluate((el) => Math.round(el.scrollTop))
  await page.getByRole('link', { name: /^Mushrooms/ }).scrollIntoViewIfNeeded()
  await frame(page).evaluate((el) => el.scrollBy(0, 60))
  await page.getByRole('link', { name: /^Mushrooms/ }).click()
  const left = await top()
  expect(left).toBeGreaterThan(50)
  await page.getByRole('dialog').getByRole('link').first().click()
  await expect(page).toHaveURL(/\/dinner\?/)
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(top).toBe(left)
})

test('a field stays clear of the bottom bar when the keyboard opens', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  const { width } = page.viewportSize()!
  await page.goto('/dinners/new')
  const field = page.getByLabel('Link', { exact: true })
  await field.focus()
  await page.setViewportSize({ width, height: 380 })
  await expect.poll(async () => {
    const [box, bar] = [(await field.boundingBox())!, (await page.getByRole('button', { name: 'Save dinner' }).boundingBox())!]
    return bar.y - (box.y + box.height)
  }).toBeGreaterThan(14)
})

test('a pop-up stays above the keyboard, and the page behind it stays still', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex')
  const { width, height } = page.viewportSize()!
  await page.goto('/pantry')
  await page.getByRole('button', { name: 'Add an item' }).click()
  const top = await frame(page).evaluate((el) => el.scrollTop)

  // Android makes the page shorter.
  await page.setViewportSize({ width, height: 420 })
  await expect.poll(() => bottomOf(page, 'Next')).toBeLessThanOrEqual(420)
  await page.setViewportSize({ width, height })

  // An iPhone leaves the page as it is and only says how much of it can be seen.
  await page.evaluate((seen) => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: seen })
    window.visualViewport!.dispatchEvent(new Event('resize'))
  }, height - 336)
  await expect.poll(() => bottomOf(page, 'Next')).toBeLessThanOrEqual(height - 336)

  // It can also slide the page up for the keyboard, and then count only what is left as the window's height.
  await page.evaluate((all) => {
    const say = (on: object, name: string, value: number) => Object.defineProperty(on, name, { configurable: true, value })
    say(window, 'innerHeight', all - 333)
    say(window.visualViewport!, 'offsetTop', 333)
    say(window.visualViewport!, 'height', all - 333 - 80)
    window.visualViewport!.dispatchEvent(new Event('resize'))
  }, height)
  await expect.poll(() => bottomOf(page, 'Next')).toBeLessThanOrEqual(height - 80)
  await swipe(page, page.getByRole('dialog').getByRole('heading'), 60)
  expect(await frame(page).evaluate((el) => el.scrollTop)).toBe(top)
})

test('folding an iPhone cannot leave the page with no height', async ({ demo, browser }) => {
  const { page, context } = await demo.phone(browser, 'alex')
  const settings = () => page.locator('meta[name=viewport]').evaluateAll((all) => all.map((meta) => meta.getAttribute('content')).join())
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
  expect(await settings()).toContain('interactive-widget=resizes-content')

  await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  await page.reload()
  await page.getByRole('link', { name: 'Budget' }).click()
  await expect(page.getByRole('link', { name: 'Budget' })).toHaveAttribute('aria-current', 'page')
  expect(await settings()).toBe('width=device-width, initial-scale=1, viewport-fit=cover')

  const height = await frame(page).evaluate((el) => el.clientHeight)
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: -33554432 })
    window.visualViewport!.dispatchEvent(new Event('resize'))
  })
  expect(await frame(page).evaluate((el) => el.clientHeight)).toBe(height)
})

test('nothing sits under the clock a folding iPhone draws beside the page', async ({ demo, browser }) => {
  const { page, context } = await demo.phone(browser, 'alex', { viewport: { width: 466, height: 678 } })
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { right: 75 } })
  const rightOf = async (target: Locator) => {
    const box = (await target.boundingBox())!
    return box.x + box.width
  }
  await page.goto('/pantry')
  await expect.poll(() => rightOf(page.getByRole('main'))).toBe(391)
  await page.getByRole('button', { name: 'Add an item' }).click()
  expect(await rightOf(page.getByRole('dialog'))).toBe(466)
  expect(await rightOf(page.getByRole('dialog').getByRole('button', { name: 'Next', exact: true }))).toBeLessThanOrEqual(391)
})

test('the bottom bar stays put from one page to another on an open folding phone', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex', { viewport: { width: 952, height: 670 } })
  const links = page.getByRole('navigation', { name: 'Main' }).getByRole('link')
  const places = async () => Promise.all((await links.all()).map(async (link) => Math.round((await link.boundingBox())!.x)))
  await expect(links).toHaveCount(4)
  const atHome = await places()
  for (const name of ['Trip', 'Budget', 'Settings']) {
    await links.filter({ hasText: name }).click()
    await expect(links.filter({ hasText: name })).toHaveAttribute('aria-current', 'page')
    expect(await places()).toEqual(atHome)
  }
})

test('everything a finger can do on a list, a mouse can do on a desktop', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex', DESKTOP)
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(1)
  await page.getByRole('link', { name: 'Trip', exact: true }).click()
  await page.getByRole('link', { name: 'Open list' }).click()
  await page.getByRole('button', { name: 'Skip Lemons' }).click()
  await expect(page.getByRole('region', { name: 'Skipped' })).toContainText('Lemons')
  await page.getByRole('button', { name: 'Put back Lemons' }).click()
  await page.getByRole('checkbox', { name: 'Lemons' }).click()
  await expect(page.getByRole('checkbox', { name: 'Lemons' })).toBeChecked()
  await page.getByRole('link', { name: /^Mushrooms/ }).click()
  await expect.poll(async () => {
    const box = (await page.getByRole('dialog').boundingBox())!
    return Math.abs(box.y + box.height / 2 - 450)
  }).toBeLessThan(5)
})

test('an own colour is kept, and one that is not a colour is refused', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  const fill = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim())
  await page.goto('/settings/appearance')
  const field = page.getByLabel('Your own colour')
  await field.fill('pinkish')
  await page.getByRole('button', { name: 'Use it' }).click()
  await expect(page.getByText('Write the colour like #c2185b')).toBeVisible()
  await field.fill('C2185B')
  await page.getByRole('button', { name: 'Use it' }).click()
  await expect.poll(fill).toBe('#c2185b')
  await page.reload()
  await expect(field).toHaveValue('#c2185b')
  expect(await fill()).toBe('#c2185b')
})

test('on a wide screen a long receipt scrolls its items, and its title and total stay put', async ({ app, browser }) => {
  const receiptId = randomUUID()
  const lines = Array.from({ length: 40 }, (_, i) => ({ name: `Cheddar ${i + 1}`, cents: 100 }))
  app.run('saveReceipt', { receiptId, store: 'Corner Market', boughtOn: app.read('home').today, totalCents: 4000, lines })
  const { page } = await app.phone(browser, 'alex', { viewport: { width: 1180, height: 820 } })
  await page.goto(`/receipt?id=${receiptId}`)
  const title = page.getByRole('heading', { name: /^Corner Market/ })
  const total = page.getByText('$40.00', { exact: true }).first()
  const tops = async () => [(await title.boundingBox())!.y, (await total.boundingBox())!.y]
  const before = await tops()
  await page.getByRole('button', { name: 'Remove receipt' }).scrollIntoViewIfNeeded()
  await expect(page.getByRole('button', { name: 'Remove receipt' })).toBeInViewport()
  expect(await tops()).toEqual(before)
  await expect(page.getByRole('link', { name: 'Edit' })).toBeInViewport()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/receipt-wide-scrolled.png` })
})

test('the Food tabs keep room around their names on a phone, and the open one is in view', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/dinners?show=baking')
  const baking = page.getByRole('button', { name: 'Baking', exact: true })
  await expect(baking).toBeInViewport({ ratio: 1 })
  const tabs = page.getByRole('button', { name: /^(Dinners|Breakfast|Snacks|Sauces|Baking)$/ })
  const room = await tabs.evaluateAll((all) => all.map((tab) => {
    const text = document.createRange()
    text.selectNodeContents(tab.lastElementChild!)
    return Math.round(tab.getBoundingClientRect().width - text.getBoundingClientRect().width)
  }))
  expect(room).toHaveLength(5)
  for (const space of room) expect(space).toBeGreaterThanOrEqual(32)
})

test('a folding iPhone has the menu in the band beside the page, and a phone on its side keeps it at the bottom', async ({ demo, browser }) => {
  const { page, context } = await demo.phone(browser, 'alex', { viewport: { width: 466, height: 678 } })
  const cdp = await context.newCDPSession(page)
  const menu = page.getByRole('navigation', { name: 'Main' })
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { right: 75 } })
  await page.goto('/pantry')
  await expect(menu).toHaveCount(1)
  const box = (await menu.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(391)
  expect(box.x + box.width).toBeLessThanOrEqual(466)
  await menu.getByRole('link', { name: 'Budget' }).click()
  await expect(menu.getByRole('link', { name: 'Budget' })).toHaveAttribute('aria-current', 'page')

  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 59, right: 59 } })
  await page.reload()
  await expect(menu).toHaveCount(1)
  expect((await menu.boundingBox())!.width).toBe(466)
})

test('a row of chips ends at the same edge as the rest of the page', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex')
  await page.goto('/dinners')
  const [row, button] = await Promise.all([page.getByRole('group', { name: 'Show' }).boundingBox(), page.getByRole('link', { name: 'New dinner' }).boundingBox()])
  expect(Math.round(row!.x + row!.width)).toBe(Math.round(button!.x + button!.width))
})

test('with the menu in the band, a message sits as low as the menu', async ({ app, browser }) => {
  app.run('addPantryItem', { name: 'Salmon', place: 'Freezer', dinnersLeft: 1 })
  const { page, context } = await app.phone(browser, 'alex', { viewport: { width: 466, height: 678 } })
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { right: 75, bottom: 34 } })
  await page.goto('/pantry')
  await page.getByRole('button', { name: 'One fewer: Dinners of Salmon' }).click()
  const message = page.getByRole('status').filter({ hasText: 'Salmon used up' })
  await expect(message).toBeVisible()
  const bottomOf = async (target: Locator) => {
    const box = (await target.boundingBox())!
    return Math.round(box.y + box.height)
  }
  await expect.poll(() => bottomOf(message)).toBe(await bottomOf(page.getByRole('navigation', { name: 'Main' })))

  await page.goto('/dinners/new')
  await expect(page.getByRole('button', { name: 'Save dinner' })).toBeVisible()
  expect(await page.locator('[aria-live=polite]').evaluate((el) => getComputedStyle(el).paddingBottom)).toBe('130px')
})
