import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { THEMES } from '../src/client/themes'
import { expect, test, type App } from './app'

const SHOTS = process.env.SHOTS

async function screensOf(app: App): Promise<Record<string, string>> {
  await app.addReading(null)
  await app.addReading('')
  const halfRead = await app.addReading('CRNR MKT\nJAM 4.00')
  const read = await app.addReading('GREEN GROCER\nZZ BLORP 4.00\nTX H 1.30\nSUBTOTAL 4.00\nTOTAL 5.30\n2026/12/11')
  const home = app.read('home')
  const on = (index: number) => home.days[index]!.planned!
  const trip = app.read('trips').open[0]!
  const { drafts, confirmed } = app.read('receipts')
  const pancakes = app.read('usuals').items.find((u) => u.name === 'Pancake breakfast')!.id
  return {
    plan: '/',
    'other-day': `/?day=${home.days[3]!.day}`,
    pick: `/pick?day=${home.days[3]!.day}`,
    dinners: '/dinners',
    'new-dinner': '/dinners/new',
    breakfast: '/dinners?show=breakfast',
    'breakfast-screen': `/breakfast?id=${pancakes}`,
    'edit-breakfast': `/breakfast/edit?id=${pancakes}`,
    'new-breakfast': '/breakfast/edit',
    snacks: '/dinners?show=snacks',
    recipes: '/dinners?show=recipes',
    recipe: `/recipe?id=${app.read('recipes')[0]!.id}`,
    'edit-recipe': `/recipe/edit?id=${app.read('recipes')[0]!.id}`,
    'new-recipe': '/recipes/new',
    dinner: `/dinner?planned=${on(1).id}`,
    cooking: `/dinner?planned=${on(1).id}&cooking=yes`,
    'edit-dinner': `/dinner/edit?id=${on(1).dinner!.id}`,
    'edit-recipe-day': `/recipe/edit?id=${app.read('dinner', { plannedId: on(1).id }).recipes[0]!.recipeId}&planned=${on(1).id}`,
    rate: `/rate?planned=${on(0).id}`,
    pantry: '/pantry',
    trips: '/trips',
    'new-trip': '/trips/new',
    'plan-trip': `/trips/plan?first=${trip.firstDinner}&last=${trip.lastDinner}`,
    list: `/trip?id=${trip.id}`,
    item: `/trip?id=${trip.id}&item=${app.list(trip.id).find((i) => i.dinners.length > 1)!.id}`,
    receipts: '/receipts',
    review: `/receipt?id=${drafts.find((d) => d.store === 'Green Grocer')!.id}`,
    confirmed: `/receipt?id=${confirmed.find((d) => d.store === 'Corner Market')!.id}`,
    'edit-receipt': `/receipt/edit?id=${drafts[0]!.id}`,
    'half-read': `/receipt/edit?reading=${halfRead}`,
    read: `/receipt?id=${read}`,
    'fix-read': `/receipt/edit?id=${read}`,
    'new-receipt': '/receipt/edit',
    summary: `/summary?trip=${app.read('receipts').summaries[0]!.tripId}`,
    budget: `/budget?period=${app.read('budget').current}`,
    'budget-month': '/budget',
    settings: '/settings',
    budgets: '/settings/budgets',
    cards: '/settings/cards',
    items: '/settings/items',
    stores: '/settings/stores',
    departments: '/settings/departments',
    weekly: '/settings/weekly',
    household: '/settings/household',
    invite: '/settings/invite',
    phone: `/settings/phone?member=${app.sam.memberId}`,
    agent: '/settings/agent',
    appearance: '/settings/appearance',
    notifications: '/settings/notifications',
  }
}

/** Only the frame scrolls, so a picture of the whole page needs a window as tall as what is in it. */
async function shoot(page: Page, name: string) {
  if (!SHOTS) return
  const { width, height } = page.viewportSize()!
  const full = await page.locator('[data-frame]').evaluate((el) => el.scrollHeight)
  await page.setViewportSize({ width, height: Math.max(height, full) })
  await page.screenshot({ path: `${SHOTS}/${name}.png` })
  await page.setViewportSize({ width, height })
}

/** How much too wide the page is, and how far the window itself scrolls, which must never happen. */
const tooBig = (page: Page) =>
  page.locator('[data-frame]').evaluate((frame) => ({
    wide: Math.max(...[frame, ...document.querySelectorAll('.bottom-bar div')].map((el) => el.scrollWidth - el.clientWidth), document.documentElement.scrollWidth - window.innerWidth),
    tall: document.documentElement.scrollHeight - window.innerHeight,
  }))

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
    for (const [name, path] of Object.entries(await screensOf(demo))) {
      await open(page, path)
      await shoot(page, `${name}-${mode}`)
      const { wide, tall } = await tooBig(page)
      if (wide > 0 || tall > 0) problems.push(`${name}: ${wide}px too wide, ${tall}px too tall`)
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        // A row half under the bottom bar counts as too small, though it scrolls clear.
        .disableRules(['target-size'])
        .analyze()
      for (const v of violations) problems.push(...v.nodes.map((n) => `${name}: ${v.id} ${n.target.join(' ')} ${n.any[0]?.message ?? ''}`))
    }
    expect(problems).toEqual([])
  })
}

/** Width, height, and what the phone itself covers on the right. */
const SIZES = { 'wide phone': [523, 900, 0], 'narrowest two columns': [800, 900, 75], 'open folding phone': [952, 670, 75], desktop: [1440, 900, 0] } as const

for (const [size, [width, height, right]] of Object.entries(SIZES)) {
  test(`every screen fits: ${size}`, async ({ demo, browser }) => {
    test.setTimeout(120_000)
    const { page } = await demo.phone(browser, 'alex')
    await page.setViewportSize({ width, height })
    await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { right } })
    const problems: string[] = []
    for (const [name, path] of Object.entries(await screensOf(demo))) {
      await open(page, path)
      await shoot(page, `${name}-${width}`)
      const { wide, tall } = await tooBig(page)
      if (wide > 0 || tall > 0) problems.push(`${name}: ${wide}px too wide, ${tall}px too tall`)
    }
    expect(problems).toEqual([])
  })
}

test('every theme keeps text readable in light and dark mode', async ({ demo, browser }) => {
  test.setTimeout(240_000)
  const { page } = await demo.phone(browser, 'alex')
  const screens = await screensOf(demo)
  const problems: string[] = []
  for (const theme of [...Object.keys(THEMES), '#c2185b', '#ffe600', '#101010']) {
    for (const mode of ['Light', 'Dark'] as const) {
      demo.run('setAppearance', { theme, mode })
      for (const name of ['plan', 'dinner', 'list', 'items', 'weekly', 'appearance']) {
        await open(page, screens[name]!)
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme.startsWith('#') ? 'Own' : theme)
        const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze()
        for (const v of violations) problems.push(...v.nodes.map((n) => `${theme} ${mode} ${name}: ${n.target.join(' ')} ${n.any[0]?.message ?? ''}`))
      }
    }
  }
  expect(problems).toEqual([])
})
