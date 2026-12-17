import { expect, test } from './app'

test('a phone that cannot get push says so', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.addInitScript(() => {
    delete (window as { PushManager?: unknown }).PushManager
  })
  await page.goto('/settings/notifications')
  await expect(page.getByText('This phone can’t get notifications here. On iPhone, add the app to the Home Screen first.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Turn on' })).toHaveCount(0)
})

test('a phone that blocked notifications says so', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.addInitScript(() => {
    Object.defineProperty(Notification, 'permission', { get: () => 'denied' })
  })
  await page.goto('/settings/notifications')
  await expect(page.getByText('Notifications are blocked for this app. Allow them in the phone’s settings.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Turn on' })).toHaveCount(0)
})

test('the push key is fetched by a plain request from a signed-in page', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  await page.goto('/settings/notifications')
  const body = await page.evaluate(async () => {
    const response = await fetch('/api/push')
    return { status: response.status, json: (await response.json()) as { publicKey?: unknown } }
  })
  expect(body.status).toBe(200)
  expect(typeof body.json.publicKey).toBe('string')
})
