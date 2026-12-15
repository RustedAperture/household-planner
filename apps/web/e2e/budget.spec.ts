import type { BrowserContextOptions, Page } from '@playwright/test'
import { formatMoney } from '@planner/core/domain'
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
