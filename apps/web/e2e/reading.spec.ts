import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { addDays, dayIn } from '@planner/core/domain'
import sharp from 'sharp'
import { expect, test, waitUntilSaved, type App } from './app'

const boughtOn = addDays(dayIn('America/Toronto', Date.now()), -1)
/** What the stand-in reader says about a made-up receipt. */
const printed = (...rows: string[]) => [...rows, boughtOn.replaceAll('-', '/')].join('\n')
const simple = (cents: number) => printed('MAPLE FOODS', `JAM ${(cents / 100).toFixed(2)}`, `TOTAL ${(cents / 100).toFixed(2)}`)

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const photo = async (name: string, background = '#ddd') => ({ name, mimeType: 'image/jpeg', buffer: await sharp({ create: { width: 60, height: 120, channels: 3, background } }).jpeg().toBuffer() })
const photos = (count: number) => Promise.all(Array.from({ length: count }, (_, i) => photo(`${i}.jpg`)))

async function choose(page: Page, files: Awaited<ReturnType<typeof photo>>[], name = 'Add receipt photos') {
  const chooser = page.waitForEvent('filechooser')
  await button(page, name).click()
  await (await chooser).setFiles(files)
}

const addStore = (app: App) => app.run('saveStore', { storeId: randomUUID(), name: 'Maple Foods' })

test('several photos become receipts, and the other phone sees them being read', async ({ readingApp: app, reader, browser }) => {
  addStore(app)
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  await alex.page.goto('/receipts')
  await sam.page.goto('/receipts')
  await choose(alex.page, await photos(3))
  for (const { page } of [alex, sam]) await expect(page.getByText('Reading…')).toHaveCount(3)
  reader.answers.push(simple(400), simple(500), simple(600))
  for (const { page } of [alex, sam]) {
    await expect(page.getByRole('link', { name: /Maple Foods/ })).toHaveCount(3)
    await expect(page.getByText('Reading…')).toHaveCount(0)
  }
  expect(app.read('receipts').drafts.map((r) => r.totalCents).sort()).toEqual([400, 500, 600])
})

test('photos taken with no signal are sent after the app was closed', async ({ readingApp: app, browser }) => {
  const { page, context } = await app.phone(browser, 'alex')
  await page.goto('/receipts')
  await expect(button(page, 'Add receipt photos')).toBeVisible()
  await waitUntilSaved(page)
  await context.setOffline(true)
  await choose(page, await photos(2))
  await expect(page.getByText('Waiting for signal')).toHaveCount(2)
  await page.close()

  const reopened = await context.newPage()
  await reopened.goto('/receipts')
  await expect(reopened.getByText('Waiting for signal')).toHaveCount(2)
  await expect(button(reopened, 'Add receipt photos')).toBeVisible()
  await reopened.close()

  await context.setOffline(false)
  const home = await context.newPage()
  await home.goto('/')
  await expect.poll(() => app.read('receipts').readings.length, { timeout: 20_000 }).toBe(2)
  await home.goto('/receipts')
  await expect(home.getByText('Reading…')).toHaveCount(2)
  await expect(home.getByText(/Sending…|Waiting for signal/)).toHaveCount(0)
  expect(app.read('receipts').readings).toHaveLength(2)
})

test('an answer lost on the way back does not make a second receipt', async ({ readingApp: app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/receipts')
  let isLost = false
  await page.route('**/api/change', async (route) => {
    if (isLost || !route.request().postData()?.includes('addReceiptPhoto')) return route.continue()
    isLost = true
    await route.fetch({ maxRetries: 2 })
    await route.abort()
  })
  await choose(page, await photos(1))
  await expect.poll(() => isLost).toBe(true)
  await expect(page.getByText('Reading…')).toHaveCount(1)
  await expect.poll(() => photosWaiting(page), { timeout: 25_000 }).toBe(0)
  expect(app.read('receipts').readings).toHaveLength(1)
})

test('a file that is not a photo is reported and the others are sent', async ({ readingApp: app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/receipts')
  await choose(page, [{ name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a photo') }, await photo('good.jpg')])
  await expect(page.getByText('That file is not a photo this app can read.')).toBeVisible()
  await expect(page.getByText('Reading…')).toHaveCount(1)
  await expect.poll(() => photosWaiting(page)).toBe(0)
  expect(app.read('receipts').readings).toHaveLength(1)
})

test('a phone that is out of space says so and keeps nothing', async ({ readingApp: app, browser }) => {
  const { page, context } = await app.phone(browser, 'alex')
  await page.goto('/receipts')
  await expect(button(page, 'Add receipt photos')).toBeVisible()
  await (await context.newCDPSession(page)).send('Storage.overrideQuotaForOrigin', { origin: app.url, quotaSize: 1 })
  await choose(page, await photos(2))
  await expect(page.getByText('This phone is out of space. Nothing was added.')).toBeVisible()
  expect(await photosWaiting(page)).toBe(0)
  expect(app.read('receipts').readings).toEqual([])
})

test('the page says when the reader is off, and reads the photo once it is back', async ({ readingApp: app, reader, browser }) => {
  addStore(app)
  reader.isOn = false
  reader.answers.push(simple(400))
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/receipts')
  const off = page.getByText('The receipt reader isn’t running. Photos will be read once it’s back.')
  await expect(off).toBeVisible()
  await choose(page, await photos(1))
  await expect(page.getByText('Waiting to be read')).toHaveCount(1)
  expect(reader.asked).toBe(0)
  reader.isOn = true
  await expect(page.getByRole('link', { name: /Maple Foods/ })).toBeVisible({ timeout: 20_000 })
  await expect(off).toBeHidden({ timeout: 20_000 })
})

test('a photo waiting on the phone can be removed', async ({ readingApp: app, browser }) => {
  const { page, context } = await app.phone(browser, 'alex')
  await page.goto('/receipts')
  await expect(button(page, 'Add receipt photos')).toBeVisible()
  await context.setOffline(true)
  await choose(page, await photos(2))
  await button(page, 'Remove photo').first().click()
  await expect(page.getByText('Waiting for signal')).toHaveCount(1)
  await context.setOffline(false)
  await expect(page.getByText('Reading…')).toHaveCount(1, { timeout: 20_000 })
  expect(app.read('receipts').readings).toHaveLength(1)
})

test('a photo waiting on the server can be removed and brought back', async ({ readingApp: app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/receipts')
  await choose(page, await photos(1))
  await expect(page.getByText('Reading…')).toHaveCount(1)
  await button(page, 'Remove photo').click()
  await expect(page.getByText('Reading…')).toHaveCount(0)
  expect(app.read('receipts').readings).toEqual([])
  await button(page, 'Undo').click()
  await expect(page.getByText('Reading…')).toHaveCount(1)
})

test('an unreadable photo can be taken again or typed in', async ({ readingApp: app, reader, browser }) => {
  addStore(app)
  reader.answers.push('', '')
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/receipts')
  await choose(page, await photos(2))
  await expect(page.getByText('Couldn’t read this photo')).toHaveCount(2)

  reader.answers.push(simple(400))
  const [first, second] = app.read('receipts').readings.map((r) => r.id)
  const chooser = page.waitForEvent('filechooser')
  await button(page, 'Take it again').first().click()
  await (await chooser).setFiles(await photo('again.jpg'))
  await expect(page.getByText('Couldn’t read this photo')).toHaveCount(1)
  await expect(page.getByRole('link', { name: /Maple Foods/ })).toHaveCount(1)
  const left = app.read('receipts').readings.map((r) => r.id)
  expect(left).toHaveLength(1)
  expect([first, second]).toContain(left[0])

  await page.getByRole('link', { name: 'Type it in' }).click()
  await page.getByLabel('Store').fill('Corner Market')
  await page.getByLabel('Total').fill('3.00')
  await page.getByRole('textbox', { name: 'Item', exact: true }).fill('Bread')
  await page.getByRole('textbox', { name: 'Price' }).fill('3.00')
  await button(page, 'Save').click()
  await expect(page.getByRole('heading', { name: 'Corner Market' })).toBeVisible()
  expect(app.read('receipt', { receiptId: left[0] })).toMatchObject({ photoId: left[0], totalCents: 300 })
  expect(app.read('receipts').readings).toEqual([])
})

test('signing out asks first when photos are not sent yet', async ({ readingApp: app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/receipts')
  await page.route('**/api/photos?**', (route) => route.abort())
  await choose(page, await photos(1))
  await expect(page.getByText('Waiting for signal')).toBeVisible()
  await page.goto('/settings/household')
  await page.getByText('Alex (you)').click()
  await button(page, 'Sign out of this phone').click()
  await expect(page.getByText('Some changes or receipt photos on this phone are not saved yet.')).toBeVisible()
})

test('without a reader the app offers no photos to read', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/receipts')
  await expect(page.getByRole('link', { name: 'Type in a receipt' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(button(page, 'Add receipt photos')).toHaveCount(0)
})

const photosWaiting = (page: Page) =>
  page.evaluate(() => new Promise<number>((resolve) => {
    const open = indexedDB.open('planner')
    open.onsuccess = () => {
      const count = open.result.transaction('photos').objectStore('photos').count()
      count.onsuccess = () => resolve(count.result)
    }
  }))
