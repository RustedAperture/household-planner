import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { addDays } from '@planner/core/domain'
import { expect, test, type App } from './app'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })

function draft(app: App, lines: { name: string; cents: number; rawText?: string; isNameUnsure?: boolean }[], more: Record<string, unknown> = {}) {
  const receiptId = randomUUID()
  app.run('saveReceipt', { receiptId, store: 'Corner Market', boughtOn: app.read('home').today, totalCents: lines.reduce((sum, l) => sum + l.cents, 0), lines, ...more })
  return receiptId
}

const groceries = (app: App, period?: string) => app.read('budget', { period }).categories.find((c) => c.name === 'Groceries')

test('a typed receipt only counts after a person confirms it', async ({ app, browser }) => {
  app.run('setBudgets', { fromPeriod: app.read('budget').current, amounts: [{ categoryId: app.read('settings').budgets[0]!.id, cents: 200_00 }] })
  const { page, context } = await app.phone(browser, 'alex')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/receipt/edit')
  await page.getByLabel('Store').fill('Corner Market')
  await page.getByLabel('Total').fill('12.50')
  await page.getByLabel('Item', { exact: true }).fill('Cheddar')
  await page.getByLabel('Price').fill('8.50')
  await expect(page.getByText('$4.00 still to add')).toBeVisible()
  await button(page, 'Add an item').click()
  await page.getByLabel('Item', { exact: true }).last().fill('Olive oil')
  await page.getByLabel('Price').last().fill('4')
  await expect(page.getByText('Adds up')).toBeVisible()
  await button(page, 'Save').click()
  await expect(page.getByRole('heading', { name: /^Corner Market/ })).toBeVisible()
  expect(groceries(app)!.spentCents).toBe(0)

  await button(page, 'Confirm').click()
  await expect.poll(() => groceries(app)!.spentCents).toBe(1250)
  await page.goto('/budget')
  await expect(page.getByRole('button', { name: 'Month', pressed: true })).toBeVisible()
  await button(page, 'Pay period').click()
  await expect(page.getByText('$12.50 of $200.00')).toBeVisible()
  await button(page, 'Copy for Google Sheets').click()
  await expect(page.getByText(/copied$/)).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Groceries\t12.50')
})

test('a shop just before the month starts can count in the new month', async ({ app, browser }) => {
  const receiptId = draft(app, [{ name: 'Cheddar', cents: 850 }], { boughtOn: '2026-11-28' })
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/receipt?id=${receiptId}`)
  await expect(page.getByRole('heading', { name: 'Which pay period is it for?' })).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/period-question.png` })
  await button(page, 'December, first half').click()
  await expect(page.getByRole('heading', { name: 'Which pay period is it for?' })).toBeHidden()
  await button(page, 'Confirm').click()
  await expect.poll(() => groceries(app, '2026-12-1')?.spentCents).toBe(850)
})

test('a receipt that does not add up has to be fixed first', async ({ app, browser }) => {
  const receiptId = draft(app, [{ name: 'Cheddar', cents: 850 }], { totalCents: 900 })
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/receipt?id=${receiptId}`)
  await expect(page.getByText('The items are $0.50 less than the total.')).toBeVisible()
  await expect(button(page, 'Confirm')).toBeDisabled()
  await page.getByRole('link', { name: 'Fix' }).click()
  await page.getByLabel('Price').fill('9.00')
  await button(page, 'Save').click()
  await button(page, 'Confirm').click()
  await expect.poll(() => app.read('receipts').confirmed.length).toBe(1)
})

test('a note written while confirming shows under the store in the budget', async ({ app, browser }) => {
  const otherId = randomUUID()
  app.run('addBudget', { categoryId: otherId, name: 'Other', cents: null, fromPeriod: '2026-12-1' })
  const receiptId = draft(app, [{ name: 'Cheddar', cents: 850 }, { name: 'Scarf', cents: 3000 }, { name: 'Batteries', cents: 1800 }])
  for (const { id } of app.read('receipt', { receiptId }).lines.slice(1)) app.run('updateReceiptLine', { lineId: id, categoryId: otherId })
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/receipt?id=${receiptId}`)
  await page.getByLabel('Note for Other').fill('Christmas')
  await button(page, /^Batteries/).click()
  await expect(page.getByRole('dialog').getByLabel('Note')).toHaveValue('Christmas')
  await page.getByRole('dialog').getByLabel('Note').fill('For the remote')
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(button(page, /^Batteries/)).toContainText('For the remote')
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/budget-note-receipt.png`, fullPage: true })
  await button(page, 'Confirm').click()
  await expect.poll(() => app.read('receipts').confirmed.length).toBe(1)
  await page.goto('/budget')
  await button(page, 'Other').click()
  await expect(page.getByRole('link', { name: /^Corner Market\s*Christmas\s*\$30\.00/ })).toHaveCount(1)
  await expect(page.getByRole('link', { name: /^Corner Market\s*For the remote\s*\$18\.00/ })).toHaveCount(1)
  await expect(page.getByText('Christmas')).toHaveCount(1)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/budget-note.png`, fullPage: true })
})

test('a receipt with items in different categories says so on each one, even after a budget is removed', async ({ app, browser }) => {
  const categoryId = randomUUID()
  app.run('addBudget', { categoryId, name: 'Christmas', cents: null, fromPeriod: '2026-12-1' })
  const receiptId = draft(app, [{ name: 'Cheddar', cents: 850 }, { name: 'Ornaments', cents: 1200 }])
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/receipt?id=${receiptId}`)
  await button(page, /^Ornaments/).click()
  const sheet = page.getByRole('dialog', { name: 'Ornaments' })
  await sheet.getByLabel('Category').selectOption({ label: 'Christmas' })
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(button(page, /^Ornaments/)).toContainText('Christmas')
  await expect(button(page, /^Cheddar/)).toContainText('Groceries')
  const forAll = page.getByLabel('Category for all items')
  await expect(forAll.locator('option:checked')).toHaveText('Mixed')

  app.run('removeBudget', { categoryId })
  await page.reload()
  await expect(button(page, /^Ornaments/)).toContainText('Christmas')
  await button(page, /^Ornaments/).click()
  await expect(sheet.getByLabel('Category')).toHaveValue(categoryId)
  await sheet.getByRole('button', { name: 'Close' }).click()

  await forAll.selectOption({ label: 'Groceries' })
  await expect(forAll.locator('option:checked')).toHaveText('Groceries')
  await expect(button(page, /^Ornaments/)).not.toContainText('Christmas')
  await button(page, 'Undo').click()
  await expect(forAll.locator('option:checked')).toHaveText('Mixed')
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/mixed.png` })
})

test('the budget page shows what is left of the month, with what the first half left', async ({ app, browser }) => {
  const { id: categoryId } = app.read('settings').budgets[0]!
  app.run('setBudgets', { fromPeriod: '2000-01-1', amounts: [{ categoryId, cents: 300_00 }] })
  const month = app.read('home').today.slice(0, 7)
  const receiptId = draft(app, [{ name: 'Rice', cents: 297_00 }])
  app.run('updateReceipt', { receiptId, period: `${month}-1` })
  app.run('confirmReceipt', { receiptId, version: app.read('receipt', { receiptId }).version })
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/budget?period=${month}-1`)
  await expect(page.getByText('$297.00 of $300.00')).toBeVisible()
  await expect(page.getByText('$3.00 left', { exact: true })).toBeVisible()
  await expect(page.getByText('$303.00 left this month')).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/budget-first.png` })
  await page.goto(`/budget?period=${month}-2`)
  await expect(page.getByText('$0.00 of $303.00')).toBeVisible()
  await expect(page.getByText('$3.00 from the first half')).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/budget-second.png` })
  await button(page, 'Month').click()
  await expect(page.getByText('$297.00 of $600.00')).toBeVisible()
  await expect(page.getByText('$303.00 left this month')).toBeVisible()
  await page.getByRole('link', { name: 'First half $297.00' }).click()
  await expect(page.getByText('$297.00 of $300.00')).toBeVisible()
})

test('a name is remembered for the store once a person says yes', async ({ app, browser }) => {
  const line = { rawText: 'BBQ CHKN SNK', name: 'Chicken snack', isNameUnsure: true, cents: 169 }
  const receiptId = draft(app, [line])
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/receipt?id=${receiptId}`)
  await button(page, 'No').click()
  await page.getByLabel('What is it?').fill('Barbecue chicken')
  await button(page, 'Save').click()
  await expect(button(page, /Barbecue chicken/)).toBeVisible()
  const next = draft(app, [{ ...line, cents: 179 }])
  expect(app.read('receipt', { receiptId: next }).lines[0]).toMatchObject({ name: 'Barbecue chicken', isNameUnsure: false })
})

test('a copy of a receipt is caught, and two real ones can both stay', async ({ app, browser }) => {
  draft(app, [{ name: 'Cheddar', cents: 850 }])
  const copy = draft(app, [{ name: 'Cheddar', cents: 850 }])
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/receipt?id=${copy}`)
  await expect(page.getByRole('heading', { name: 'Do you already have this one?' })).toBeVisible()
  await expect(button(page, 'Confirm')).toBeDisabled()
  await button(page, 'No, keep both').click()
  await expect(button(page, 'Confirm')).toBeEnabled()
  expect(app.read('receipts').drafts).toHaveLength(2)
})

test('a missing photo is added from the phone, and only people in the household can open it', async ({ app, browser, request }) => {
  const receiptId = draft(app, [{ name: 'Cheddar', cents: 850 }])
  const { page } = await app.phone(browser, 'alex')
  // An iPhone's own format, which most browsers cannot show.
  const file = fileURLToPath(new URL('../../../packages/core/fixtures/sideways.heic', import.meta.url))
  await page.goto('/receipts')
  const chooser = page.waitForEvent('filechooser')
  await button(page, 'Add missing photo').click()
  await (await chooser).setFiles(file)
  await expect.poll(() => app.read('receipt', { receiptId }).photoId).not.toBeNull()
  const { photoId } = app.read('receipt', { receiptId })
  await page.goto(`/receipt?id=${receiptId}`)
  await button(page, 'View receipt photo').click()
  const photo = page.getByAltText('Receipt from Corner Market')
  await expect.poll(() => photo.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  expect((await page.request.get(`${app.url}/api/photos/${photoId}`)).headers()['cache-control']).toBe('no-store')
  expect((await request.get(`${app.url}/api/photos/${photoId}`)).status()).toBe(401)
})

test('a bulk cost is split over pay periods and the summary explains the trip', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex')
  const tripId = demo.read('receipts').summaries[0]!.tripId
  const waiting = demo.read('receipts').drafts.find((d) => d.tripId === tripId)!
  await page.goto(`/receipt?id=${waiting.id}`)
  await button(page, 'Confirm').click()
  await expect.poll(() => demo.read('receipts').drafts.some((d) => d.id === waiting.id)).toBe(false)

  await page.goto(`/summary?trip=${tripId}`)
  await expect(page.getByRole('heading', { name: 'Which 2 potato chips were extra?' })).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/summary-full.png` })
  const picks = page.getByRole('checkbox')
  await expect(picks).toHaveCount(4)
  const wasExtra = demo.read('tripSummary', { tripId }).choices[0]!.lines.map((l) => l.extraCount)
  for (const i of [0, 1, 2, 3]) await picks.nth(i).click()
  await button(page, 'Save').click()
  await expect.poll(() => demo.read('tripSummary', { tripId }).choices[0]!.lines.map((l) => l.extraCount)).toEqual(wasExtra.map((n) => 1 - n))

  const before = demo.read('tripSummary', { tripId })
  await button(page, 'Split Olive oil').click()
  await button(page, 'One fewer: Pay periods').click()
  await expect(page.getByRole('dialog').getByText('$12.00')).toHaveCount(3)
  await button(page, 'Split cost').click()
  await expect(button(page, 'Split Olive oil')).toHaveText('Split in 3')
  const after = demo.read('tripSummary', { tripId })
  expect(after.spentCents).toBe(before.spentCents)
  expect(after.plannedCents + after.groups.reduce((sum, g) => sum + g.cents, 0)).toBe(after.spentCents)
})

test('moving a pay period asks before it moves receipts', async ({ app, browser }) => {
  const { today } = app.read('home')
  const id = draft(app, [{ name: 'Cheddar', cents: 850 }])
  app.run('confirmReceipt', { receiptId: id, version: app.read('receipt', { receiptId: id }).version })
  const { period } = app.read('receipt', { receiptId: id })
  // The next period is made to start today, so today's receipt belongs to it.
  const next = app.read('budget').starts.find((s) => s.startsOn > today)!
  const { page } = await app.phone(browser, 'alex')
  await page.goto(`/budget?period=${app.read('home').period}`)
  await button(page, /Change the start dates$/).click()
  const target = period.startsOn === today ? { label: period.label, day: addDays(today, 1) } : { label: next.label, day: today }
  await page.getByLabel(`${target.label} starts`).fill(target.day)
  await button(page, 'Save').click()
  const ask = page.getByRole('dialog', { name: 'Move these receipts?' })
  await expect(ask).toContainText('$8.50')
  expect(app.read('receipt', { receiptId: id }).period.key).toBe(period.key)
  await ask.getByRole('button', { name: 'Move' }).click()
  await expect.poll(() => app.read('receipt', { receiptId: id }).period.key).not.toBe(period.key)
})

test('budgets are added and changed from one pay period on', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/settings/budgets')
  await button(page, 'Add a budget').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill('Pets')
  await dialog.getByLabel('Each pay period').fill('40')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByLabel('Pets per pay period')).toHaveValue('40.00')

  const { periods, currentPeriod } = app.read('settings')
  const next = periods.find((p) => p.key > currentPeriod)!
  await page.getByLabel('Use from').selectOption(next.key)
  await page.getByLabel('Pets per pay period').fill('55')
  await button(page, 'Save').click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  const { amounts } = app.read('settings').budgets.find((b) => b.name === 'Pets')!
  expect([amounts[currentPeriod], amounts[next.key]]).toEqual([40_00, 55_00])
})

test('Home shows what is left of the pay period and of the month, in one row in the second half', async ({ app, browser }) => {
  const { id: categoryId, name } = app.read('settings').budgets[0]!
  app.run('setBudgets', { fromPeriod: '2000-01-1', amounts: [{ categoryId, cents: 300_00 }] })
  const { period, month } = app.read('home')
  const receiptId = draft(app, [{ name: 'Rice', cents: 120_00 }])
  app.run('updateReceipt', { receiptId, period })
  app.run('confirmReceipt', { receiptId, version: app.read('receipt', { receiptId }).version })
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Money' })).toBeVisible()
  if (period.endsWith('-2')) {
    await expect(page.getByRole('link', { name: new RegExp(`^${month}, second half ${name} \\$480\\.00`) })).toBeVisible()
    await expect(page.getByRole('link', { name: /^Pay period/ })).toHaveCount(0)
    return
  }
  await expect(page.getByRole('link', { name: new RegExp(`^Pay period ${name} \\$180\\.00`) })).toBeVisible()
  await page.getByRole('link', { name: new RegExp(`^${month} ${name} \\$480\\.00`) }).click()
  await expect(page.getByRole('heading', { name: month })).toBeVisible()
})
