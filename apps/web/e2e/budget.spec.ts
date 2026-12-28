import type { BrowserContextOptions, Page } from '@playwright/test'
import { allocateAvailable, formatMoney, formatSigned, splitForGoal } from '@planner/core/domain'
import { expect, test } from './app'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })

const SIZES: [string, BrowserContextOptions][] = [
  ['phone', {}],
  ['tablet', { viewport: { width: 820, height: 1180 } }],
]

for (const [size, device] of SIZES) {
  test(`a month's money plan works on a ${size}`, async ({ demo, browser }) => {
    const { page } = await demo.phone(browser, 'alex', device)
    const { month, next, plan } = demo.read('budgetPlan')
    await page.goto('/budget')

    const bills = page.getByRole('link', { name: '1 bill to check' })
    const savings = page.getByRole('link', { name: /^Savings/ })
    await expect(bills).toBeVisible()
    expect((await bills.boundingBox())!.y).toBeLessThan((await savings.boundingBox())!.y)

    await savings.click()
    await expect(page.getByRole('heading', { name: 'Settle up' })).toBeVisible()
    const split = { savings: 5000, travel: 3000, debt: 2000 }
    const { totals } = demo.read('budgetPreview', { month, split })
    await page.getByLabel('More savings, percent').fill('50')
    await page.getByLabel('Travel, percent').fill('30')
    await expect(page.getByText(formatMoney(totals.travel.after), { exact: true })).toBeVisible()
    expect(demo.read('budgetPlan').plan!.split).toEqual(plan!.split)
    await button(page, 'Save').click()
    await expect.poll(() => demo.read('budgetPlan').plan!.split).toEqual(split)

    await page.goto('/budget')
    await bills.click()
    await page.getByRole('button', { name: /Phone.*Check/ }).click()
    await button(page, 'Same as last month').click()
    await expect(page.getByText('Check', { exact: true })).toHaveCount(0)
    await page.goto('/budget')
    await expect(savings).toBeVisible()
    await expect(bills).toHaveCount(0)

    await page.goto(`/budget?month=${next}`)
    await page.getByRole('link', { name: /^Plan .*, from / }).click()
    await button(page, /^Start /).click()
    await expect(page.getByRole('heading', { name: 'Cards' })).toBeVisible()
    expect(demo.read('budgetPlan', { month: next }).plan!.rows.map((r) => r.name)).toEqual(plan!.rows.map((r) => r.name))
  })
}

test('a line left open on one phone never writes over what the other adult saved since', async ({ demo, browser }) => {
  const { month } = demo.read('budgetPlan')
  const internet = () => demo.read('budgetPlan').plan!.rows.find((r) => r.name === 'Internet')!.cents
  const [alex, sam] = await Promise.all((['alex', 'sam'] as const).map(async (name) => (await demo.phone(browser, name)).page))
  for (const page of [alex, sam]) {
    await page.goto(`/budget?month=${month}&view=cash`)
    await page.getByRole('button', { name: /Internet/ }).click()
  }
  await sam.getByLabel('Amount', { exact: true }).fill('75')
  await button(sam, 'Save').click()
  await expect.poll(internet).toBe(75_00)
  // Alex's screen has loaded Sam's change behind the open sheet before Alex saves.
  await expect(alex.getByText(formatSigned(-75_00), { exact: true })).toBeAttached()
  await alex.getByLabel('Amount', { exact: true }).fill('80')
  await button(alex, 'Save').click()
  await expect(alex.getByText('This month changed after you opened it. Look again.')).toBeVisible()
  expect(internet()).toBe(75_00)
  await alex.getByRole('button', { name: /Internet/ }).click()
  await expect(alex.getByLabel('Amount', { exact: true })).toHaveValue('75.00')
})

test('a bank correction is typed without a minus sign and saved as money out', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex')
  const { month } = demo.read('budgetPlan')
  await page.goto(`/budget?month=${month}&view=cash`)
  await button(page, 'Add to the first half').click()
  await page.getByLabel('What it is').selectOption({ label: 'Bank correction' })
  await expect(page.getByLabel('Money')).toHaveValue('out')
  await page.getByLabel('Name').fill('Bank fee')
  await page.getByLabel('Amount', { exact: true }).fill('24.48')
  await button(page, 'Save').click()
  await expect.poll(() => demo.read('budgetPlan').plan!.rows.find((r) => r.name === 'Bank fee')?.cents).toBe(-24_48)
  await page.getByRole('button', { name: /Bank fee/ }).click()
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('24.48')
  await page.getByLabel('Money').selectOption({ label: 'Into chequing' })
  await button(page, 'Save').click()
  await expect.poll(() => demo.read('budgetPlan').plan!.rows.find((r) => r.name === 'Bank fee')?.cents).toBe(24_48)
})

test('automatic mode sets the savings share that reaches the goal, leaving travel as it was', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex')
  const { month, plan, forecast } = demo.read('budgetPlan')
  const automaticCents = forecast!.savings.goalSavingsCents - forecast!.allocation.savings
  const expected = splitForGoal(forecast!.availableCents, automaticCents, plan!.split.travel, plan!.goalCents!)!
  const allocation = allocateAvailable(forecast!.availableCents, expected.split, plan!.debtSplit)
  await page.goto(`/budget/settle?month=${month}`)
  await page.getByLabel('Maintain savings goal').check()
  await expect(page.getByLabel('More savings, percent')).toHaveValue(String(expected.split.savings / 100))
  await expect(page.getByLabel('Travel, percent')).toHaveValue(String(plan!.split.travel / 100))
  await expect(page.getByLabel('Extra debt payments, percent', { exact: true })).toHaveValue(String(expected.split.debt / 100))
  await expect(page.getByText(/^Savings toward goal/)).toHaveText(`Savings toward goal${formatMoney(automaticCents + allocation.savings)}`)
  await expect(page.getByText(/short of the target with travel protected/)).toHaveText(`${formatMoney(expected.shortCents)} short of the target with travel protected.`)
  await button(page, '40%').click()
  await button(page, 'Save').click()
  await expect.poll(() => demo.read('budgetPlan').plan!.split.targetPercent).toBe(40)
  await page.reload()
  await expect(page.getByLabel('Savings goal percentage')).toHaveValue('40')
})

test('Home’s money card shows savings against the goal, extra to cards and what needs checking', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex')
  const { money } = demo.read('home')
  const plan = money!.plan!
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Money' })).toBeVisible()
  const toGoal = plan.goalSavingsCents < plan.goalCents! ? `${formatMoney(plan.goalCents! - plan.goalSavingsCents)} to the ${formatMoney(plan.goalCents!)} goal` : `${formatMoney(plan.goalSavingsCents - plan.goalCents!)} over the goal`
  await expect(page.getByRole('link', { name: /^Savings/ })).toContainText(formatMoney(plan.goalSavingsCents))
  await expect(page.getByRole('link', { name: /^Savings/ })).toContainText(toGoal)
  await expect(page.getByRole('link', { name: /^Extra to cards/ })).toContainText(formatMoney(plan.extraCents))
  await page.getByRole('link', { name: '1 bill to check' }).click()
  await expect(page).toHaveURL(/view=cash/)
  await page.goto('/')
  await page.getByRole('link', { name: /^Savings/ }).click()
  await expect(page.getByRole('heading', { name: 'Settle up' })).toBeVisible()
})
