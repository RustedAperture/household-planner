import type { Page } from '@playwright/test'
import { addPasskeyDevice, expect, test } from './app'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })

test('someone joins with an invite, signs out and signs back in with the same phone', async ({ app, browser }) => {
  const alex = await app.phone(browser, 'alex')
  await alex.page.goto('/settings/invite')
  await expect(alex.page.getByRole('img', { name: 'QR code' })).toBeVisible()
  const code = await alex.page.locator('span.money').innerText()

  const context = await browser.newContext({ baseURL: app.url })
  const page = await context.newPage()
  await addPasskeyDevice(page)
  await page.goto('/join')
  await page.getByLabel('Invite code').fill(code.toLowerCase())
  await button(page, 'Continue').click()
  await page.getByLabel('Your name').fill('Robin')
  await page.getByLabel('Email').fill('robin@example.com')
  await button(page, 'Join').click()
  await page.waitForURL(`${app.url}/`)
  expect(app.read('householdPeople').people.map((p) => p.name)).toEqual(['Alex', 'Sam', 'Robin'])

  await page.goto('/settings/household')
  await button(page, /Robin \(you\)/).click()
  await button(page, 'Sign out of this phone').click()
  await button(page, 'Sign in').click()
  await page.waitForURL(`${app.url}/`)

  const late = await (await browser.newContext({ baseURL: app.url })).newPage()
  await late.goto(`/join#${encodeURIComponent(code)}`)
  await expect(late.getByText('That code has expired or was already used.')).toBeVisible()
})

test('a locked-out person gets in with an emailed link, once', async ({ app, browser }) => {
  const context = await browser.newContext({ baseURL: app.url })
  const page = await context.newPage()
  await addPasskeyDevice(page)
  await page.goto('/sign-in')
  await page.getByLabel('Email').fill('sam@example.com')
  await button(page, 'Email me a sign-in link').click()
  await expect(page.getByText(/a link is on its way/)).toBeVisible()
  await expect.poll(() => app.mail.length).toBe(1)
  const mail = app.mail[0]!.replace(/=\r?\n/g, '').replaceAll('=3D', '=')
  const link = /http:\/\/localhost:\d+\/sign-in\?token=[\w%-]+/.exec(mail)![0]

  await page.goto(link)
  await button(page, 'Sign in on this phone').click()
  await expect(page.getByRole('heading', { name: 'You’re signed in' })).toBeVisible()
  await button(page, 'Set up this phone').click()
  await page.waitForURL(`${app.url}/`)

  const again = await (await browser.newContext({ baseURL: app.url })).newPage()
  await again.goto(link)
  await button(again, 'Sign in on this phone').click()
  await expect(again.getByText('That link has expired or was already used.')).toBeVisible()
})

test('an email nobody uses gets the same answer and no mail', async ({ app, browser }) => {
  const page = await (await browser.newContext({ baseURL: app.url })).newPage()
  await page.goto('/sign-in')
  await page.getByLabel('Email').fill('stranger@example.com')
  await button(page, 'Email me a sign-in link').click()
  await expect(page.getByText(/a link is on its way/)).toBeVisible()
  expect(app.mail).toEqual([])
})

test('a lost phone can be signed out from another one', async ({ app, browser }) => {
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  await alex.page.goto('/settings/household')
  await button(alex.page, 'Sam').or(alex.page.getByRole('button', { name: /Sam$/ })).first().click()
  await button(alex.page, 'Sign out').click()
  await expect(alex.page.getByText('No phones')).toBeVisible()
  await sam.page.goto('/budget')
  await expect(sam.page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
})

test('each person keeps their own colours', async ({ app, browser }) => {
  const alex = await app.phone(browser, 'alex')
  const sam = await app.phone(browser, 'sam')
  await alex.page.goto('/settings/appearance')
  await alex.page.getByRole('radio', { name: 'Purple' }).click()
  await alex.page.getByRole('radio', { name: 'Dark' }).click()
  const html = alex.page.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'Purple')
  await expect(html).toHaveClass(/dark/)
  await expect.poll(() => app.read('session').mode).toBe('Dark')
  await alex.page.reload()
  await expect(html).toHaveClass(/dark/)
  await sam.page.reload()
  await expect(sam.page.locator('html')).toHaveAttribute('data-theme', 'Green')
})

test('each person picks the day Home starts on', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  // Both, because Home may already start on one of them.
  for (const weekStart of ['Monday', 'Sunday']) {
    await page.goto('/settings/appearance')
    await page.getByRole('radiogroup', { name: 'Week starts on' }).getByRole('radio', { name: weekStart }).click()
    await expect.poll(() => app.read('session').weekStart).toBe(weekStart)
    await page.goto('/')
    await expect(page.getByRole('button', { name: /^[A-Z][a-z]+day, [A-Z][a-z]+ \d+: / }).first()).toHaveAccessibleName(new RegExp(`^${weekStart}, `))
  }
})

test('a stranger cannot fill the server’s memory with a huge request', async ({ app }) => {
  const body = 'a'.repeat(5_000_000)
  for (const path of ['/api/invite', '/api/auth/sign-in/magic-link']) {
    const response = await fetch(app.url + path, { method: 'POST', body, headers: { origin: app.url, 'content-type': 'application/json' } })
    expect(await response.json()).toMatchObject({ code: 'too-big' })
  }
})
