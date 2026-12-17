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
