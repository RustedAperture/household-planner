import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { THEMES } from '../src/client/themes'
import { expect, test, type App } from './app'

const SHOTS = process.env.SHOTS

function screensOf(app: App): Record<string, string> {
  const home = app.read('home')
  const on = (index: number) => home.days[index]!.planned!
  const trip = app.read('trips').open[0]!
  const { drafts, confirmed } = app.read('receipts')
  return {
    plan: '/',
    'other-day': `/?day=${home.days[3]!.day}`,
    pick: `/pick?day=${home.days[3]!.day}`,
    dinners: '/dinners',
    'new-dinner': '/dinners/new',
    breakfast: '/dinners?show=breakfast',
    snacks: '/dinners?show=snacks',
    sauces: '/dinners?show=sauces',
    sauce: `/dinner?id=${app.read('sauces')[0]!.id}`,
    'new-sauce': '/dinners/new?kind=sauce',
    dinner: `/dinner?planned=${on(1).id}`,
    steps: `/dinner?planned=${on(1).id}&tab=steps`,
    'edit-dinner': `/dinner/edit?planned=${on(1).id}`,
    rate: `/rate?planned=${on(0).id}`,
    pantry: '/pantry',
    trips: '/trips',
    'new-trip': '/trips/new',
    list: `/trip?id=${trip.id}`,
    receipts: '/receipts',
    review: `/receipt?id=${drafts.find((d) => d.store === 'Green Grocer')!.id}`,
    confirmed: `/receipt?id=${confirmed.find((d) => d.store === 'Corner Market')!.id}`,
    'edit-receipt': `/receipt/edit?id=${drafts[0]!.id}`,
    'new-receipt': '/receipt/edit',
    summary: `/summary?trip=${app.read('receipts').summaries[0]!.tripId}`,
    budget: '/budget',
    settings: '/settings',
    budgets: '/settings/budgets',
    cards: '/settings/cards',
    items: '/settings/items',
    stores: '/settings/stores',
    weekly: '/settings/weekly',
    household: '/settings/household',
    invite: '/settings/invite',
    phone: `/settings/phone?member=${app.sam.memberId}`,
    agent: '/settings/agent',
    appearance: '/settings/appearance',
  }
}

async function open(page: Page, path: string) {
  await page.goto(path)
  await expect(page.locator('h1')).toBeAttached()
  await expect(page.locator('[aria-busy=true]')).toHaveCount(0)
  await page.waitForLoadState('networkidle')
}

for (const mode of ['Light', 'Dark'] as const) {
  test(`every screen is readable and fits the phone in ${mode.toLowerCase()} mode`, async ({ demo, browser }) => {
    test.setTimeout(240_000)
    const { page } = await demo.phone(browser, 'alex')
    demo.run('setAppearance', { theme: 'Green', mode })
    const problems: string[] = []
    page.on('pageerror', (e) => problems.push(`${page.url()}: ${e.message}`))
    page.on('console', (m) => m.type() === 'error' && problems.push(`${page.url()}: ${m.text()}`))
    for (const [name, path] of Object.entries(screensOf(demo))) {
      await open(page, path)
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, fullPage: true })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      if (overflow > 0) problems.push(`${name}: ${overflow}px wider than the phone`)
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        // A row half under the bottom bar counts as too small, though it scrolls clear.
        .disableRules(['target-size'])
        .analyze()
      for (const v of violations) problems.push(...v.nodes.map((n) => `${name}: ${v.id} ${n.target.join(' ')} ${n.any[0]?.message ?? ''}`))
    }
    expect(problems).toEqual([])
  })
}

test('every theme keeps text readable in light and dark mode', async ({ demo, browser }) => {
  test.setTimeout(240_000)
  const { page } = await demo.phone(browser, 'alex')
  const screens = screensOf(demo)
  const problems: string[] = []
  for (const theme of Object.keys(THEMES) as (keyof typeof THEMES)[]) {
    for (const mode of ['Light', 'Dark'] as const) {
      demo.run('setAppearance', { theme, mode })
      for (const name of ['plan', 'dinner', 'steps', 'items', 'weekly', 'appearance']) {
        await open(page, screens[name]!)
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze()
        for (const v of violations) problems.push(...v.nodes.map((n) => `${theme} ${mode} ${name}: ${n.target.join(' ')} ${n.any[0]?.message ?? ''}`))
      }
    }
  }
  expect(problems).toEqual([])
})
