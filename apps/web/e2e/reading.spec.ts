import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { addDays, dayIn } from '@planner/core/domain'
import sharp from 'sharp'
import { expect, test, waitUntilSaved, type App, type FakeReader } from './app'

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

/** Adds one photo on the Receipts page that reads as the given rows. */
async function readOne(page: Page, reader: FakeReader, text: string) {
  reader.answers.push(text)
  await page.goto('/receipts')
  await choose(page, await photos(1))
}

test('a receipt that does not add up says by how much and is fixed with its photo in view', async ({ readingApp: app, reader, browser }) => {
  addStore(app)
  const { page } = await app.phone(browser, 'alex')
  await readOne(page, reader, printed('MAPLE FOODS', 'JAM 4.00', 'TOTAL 7.09'))
  const row = page.getByRole('link', { name: /Maple Foods/ })
  await expect(row).toContainText('$3.09 still to add')
  await row.click()
  await expect(button(page, 'Confirm')).toBeDisabled()
  await page.getByRole('link', { name: 'Fix' }).click()

  const picture = page.getByAltText('The receipt')
  await expect(picture).toBeInViewport()
  await button(page, 'Add an item').click()
  await page.getByRole('textbox', { name: 'Item', exact: true }).last().fill('Bread')
  await page.getByRole('textbox', { name: 'Price' }).last().fill('3.09')
  await expect(page.getByText('Adds up')).toBeVisible()
  await expect(picture).toBeInViewport()
  const { height } = (await page.locator('[data-photo]').boundingBox())!
  expect(height).toBeLessThanOrEqual(page.viewportSize()!.height / 3)
  await button(page, 'Save').click()
  await button(page, 'Confirm').click()
  await expect.poll(() => app.read('receipts').confirmed.length).toBe(1)
})

test('a store that is not known is filled in once and known the next time', async ({ readingApp: app, reader, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  const text = printed('CRNR MKT', 'JAM 4.00', 'TOTAL 4.00')
  const storeNames = () => app.read('settings').stores.map((s) => s.name)
  await readOne(page, reader, text)
  const row = page.getByRole('link', { name: /CRNR MKT/ })
  await expect(row).toContainText('Needs its store')
  await row.click()
  const store = page.getByLabel('Store')
  await expect(store).toHaveValue('CRNR MKT')
  await expect(store).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByRole('textbox', { name: 'Item', exact: true })).toHaveValue('JAM')
  await expect(page.getByText('Names are filled in after you save.')).toBeVisible()
  expect(storeNames()).not.toContain('CRNR MKT')
  await store.fill('Corner Market')
  await button(page, 'Save').click()
  await expect(page.getByRole('heading', { name: /Corner Market/ })).toBeVisible()
  expect(storeNames()).not.toContain('CRNR MKT')

  await readOne(page, reader, text)
  await expect(page.getByRole('link', { name: /Corner Market/ })).toHaveCount(2)
})

test('a date and a total that could not be read are empty and marked', async ({ readingApp: app, reader, browser }) => {
  addStore(app)
  const { page } = await app.phone(browser, 'alex')
  await readOne(page, reader, 'MAPLE FOODS\nJAM 4.00')
  const row = page.getByRole('link', { name: /Maple Foods/ })
  await expect(row).toContainText('Needs its date and total')
  await row.click()
  await expect(page.getByLabel('Store')).toHaveValue('Maple Foods')
  await expect(page.getByLabel('Store')).not.toHaveAttribute('aria-invalid', 'true')
  const [date, total] = [page.getByLabel('Date', { exact: true }), page.getByLabel('Total')]
  for (const field of [date, total]) {
    await expect(field).toHaveValue('')
    await expect(field).toHaveAttribute('aria-invalid', 'true')
  }
  await total.fill('4.00')
  await expect(button(page, 'Save')).toBeDisabled()
  await date.fill(boughtOn)
  await button(page, 'Save').click()
  await expect(page.getByRole('heading', { name: /Maple Foods/ })).toBeVisible()
  expect(app.read('receipts').drafts).toMatchObject([{ boughtOn, totalCents: 400 }])
})

test('unnamed items are named in one go and remembered', async ({ readingApp: app, reader, browser }) => {
  addStore(app)
  const { page } = await app.phone(browser, 'alex')
  const text = printed('MAPLE FOODS', 'ZZ BLORP 4.00', 'QQ WIBB 3.00', 'XX NURP 2.00', 'TOTAL 9.00')
  await readOne(page, reader, text)
  await page.getByRole('link', { name: /Maple Foods/ }).click()
  const group = page.getByRole('region', { name: 'Name these' })
  await expect(group.getByRole('combobox')).toHaveCount(3)
  await expect(group).toContainText('$4.00')
  await group.getByLabel('Name for ZZ BLORP').fill('Plum jam')
  await group.getByLabel('Name for QQ WIBB').fill('Rye bread')
  await button(page, 'Save names').click()
  await expect(group.getByRole('combobox')).toHaveCount(1)

  await button(page, 'Confirm').click()
  const row = page.getByRole('link', { name: /Maple Foods/ })
  await expect(row).toContainText('1 to name')
  await row.click()
  await group.getByLabel('Name for XX NURP').fill('Oat milk')
  await page.keyboard.press('Enter')
  await expect(group).toHaveCount(0)
  await page.goto('/receipts')
  await expect(row).not.toContainText('to name')

  await readOne(page, reader, text)
  await expect.poll(() => app.read('receipts').drafts.length).toBe(1)
  const { lines } = app.read('receipt', { receiptId: app.read('receipts').drafts[0]!.id })
  expect(lines.map((l) => l.name)).toEqual(['Plum jam', 'Rye bread', 'Oat milk'])
})

test('names that were typed are saved by Confirm too, and an unnamed item can change its budget', async ({ readingApp: app, reader, browser }) => {
  addStore(app)
  app.run('addBudget', { categoryId: randomUUID(), name: 'Pets', cents: 5000, fromPeriod: app.read('budget').current })
  const { page } = await app.phone(browser, 'alex')
  await readOne(page, reader, printed('MAPLE FOODS', 'ZZ BLORP 4.00', 'QQ WIBB 3.00', 'TOTAL 7.00'))
  await page.getByRole('link', { name: /Maple Foods/ }).click()
  const group = page.getByRole('region', { name: 'Name these' })
  await group.getByRole('button', { name: /QQ WIBB/ }).click()
  await page.getByRole('dialog').getByLabel('Category').selectOption('Pets')
  await page.keyboard.press('Escape')
  await expect(group.getByRole('combobox')).toHaveCount(1)
  await group.getByLabel('Name for ZZ BLORP').fill('Plum jam')
  await button(page, 'Confirm').click()
  await expect.poll(() => app.read('receipts').confirmed.length).toBe(1)
  const receipt = app.read('receipt', { receiptId: app.read('receipts').confirmed[0]!.id })
  expect(receipt.lines.map((l) => [l.name, receipt.categories.find((c) => c.id === l.categoryId)?.name])).toEqual([['Plum jam', undefined], ['QQ WIBB', 'Pets']])
})

test('no name can be typed while Confirm is saving', async ({ readingApp: app, reader, browser }) => {
  addStore(app)
  const { page } = await app.phone(browser, 'alex')
  await readOne(page, reader, printed('MAPLE FOODS', 'ZZ BLORP 4.00', 'QQ WIBB 3.00', 'TOTAL 7.00'))
  await page.getByRole('link', { name: /Maple Foods/ }).click()
  const group = page.getByRole('region', { name: 'Name these' })
  await group.getByLabel('Name for ZZ BLORP').fill('Plum jam')
  let send = () => {}
  const isHeld = new Promise<void>((resolve) => { send = resolve })
  await page.route('**/api/change', async (route) => { await isHeld; await route.continue() })
  await button(page, 'Confirm').click()
  await expect(group.getByLabel('Name for QQ WIBB')).toBeDisabled()
  send()
  await expect.poll(() => app.read('receipts').confirmed.length).toBe(1)
})

test('a tax that looks like an item has to be looked at', async ({ readingApp: app, reader, browser }) => {
  addStore(app)
  const { page } = await app.phone(browser, 'alex')
  await readOne(page, reader, printed('MAPLE FOODS', 'LAMP 10.00', 'TX H 1.30', 'SUBTOTAL 10.00', 'TOTAL 11.30'))
  const row = page.getByRole('link', { name: /Maple Foods/ })
  await expect(row).toContainText('Check the tax and items')
  await row.click()
  await expect(page.getByRole('link', { name: 'Fix' })).toBeVisible()
  await expect(button(page, 'Confirm')).toBeDisabled()
  await button(page, 'It’s right').click()
  await button(page, 'Confirm').click()
  await expect.poll(() => app.read('receipts').confirmed.length).toBe(1)
})

const photosWaiting = (page: Page) =>
  page.evaluate(() => new Promise<number>((resolve) => {
    const open = indexedDB.open('planner-photos')
    open.onsuccess = () => {
      const count = open.result.transaction('photos').objectStore('photos').count()
      count.onsuccess = () => resolve(count.result)
    }
  }))
