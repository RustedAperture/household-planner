import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/client'
import sharp from 'sharp'
import { expect, test, type App } from './app'

const CALLBACK = 'http://localhost:9/callback'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** Connects the way a real agent does: it registers itself, then sends the person to approve it. */
async function connect(app: App, page: Page, approve: (page: Page) => Promise<void>) {
  const saved: Record<string, any> = {}
  let address: URL | undefined
  const provider: OAuthClientProvider = {
    redirectUrl: CALLBACK,
    clientMetadata: { client_name: 'Test agent', redirect_uris: [CALLBACK], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' },
    state: () => 'some-state',
    clientInformation: () => saved.client,
    saveClientInformation: (client) => void (saved.client = client),
    tokens: () => saved.tokens,
    saveTokens: (tokens) => void (saved.tokens = tokens),
    redirectToAuthorization: (url) => void (address = url),
    saveCodeVerifier: (verifier) => void (saved.verifier = verifier),
    codeVerifier: () => saved.verifier,
  }
  const open = () => new StreamableHTTPClientTransport(new URL(`${app.url}/mcp`), { authProvider: provider })
  const first = open()
  await expect(new Client({ name: 'test', version: '1' }).connect(first)).rejects.toThrow(UnauthorizedError)

  const back = new Promise<URL>((resolve) => void page.route(`${CALLBACK}**`, (route) => (resolve(new URL(route.request().url())), route.fulfill({ body: 'Back at the agent' }))))
  await page.goto(address!.href)
  await approve(page)
  await first.finishAuth((await back).searchParams)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(open())
  return {
    client,
    async call(name: string, args: Record<string, unknown> = {}) {
      const result = await client.callTool({ name, arguments: { retryKey: randomUUID(), ...args } })
      const text = (result.content as { text: string }[])[0]!.text
      return { isError: result.isError === true, value: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text }
    },
  }
}

const allow = async (page: Page) => {
  await expect(page.getByRole('heading', { name: 'Let Test agent help?' })).toBeVisible()
  await button(page, 'Allow').click()
}

test('recipe planning from the assistant matches the app and shopping list', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  const agent = await connect(app, page, allow)
  const { today } = app.read('home')
  const tripId = randomUUID()
  app.run('createTrip', { tripId, shopOn: today, firstDinner: today, lastDinner: today })
  const chicken = (await agent.call('add_recipe', { name: 'Roast chicken', recipe: { ingredients: [{ food: 'Chicken thighs', amount: 4 }], steps: [] } })).value.recipeId
  const fries = (await agent.call('add_recipe', { name: 'Fries', recipe: { ingredients: [{ food: 'Potatoes', amount: 500, unit: 'g' }], steps: [] } })).value.recipeId
  const choice = { day: today, recipeIds: [fries, chicken], mainRecipeId: chicken }
  expect(await agent.call('plan_recipes', choice)).toMatchObject({ isError: true })
  const { value } = await agent.call('plan_recipes', { ...choice, category: 'Protein' })
  await page.goto(`/dinner?planned=${value.plannedId}`)
  await expect(page.getByRole('heading', { name: 'Roast chicken and Fries' })).toBeVisible()
  expect((await agent.call('get_plan', { first: today, last: today })).value.dinners[0]).toMatchObject({ recipeIds: [fries, chicken], mainRecipeId: chicken })
  const result = (await agent.call('get_shopping_list', { tripId })).value.items
  expect(result.map(({ name, amount }: { name: string; amount: number }) => [name, amount])).toEqual(app.list(tripId).map((i) => [i.name, i.amount]))
  expect(result).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Chicken thighs', amount: 4 })]))
  expect(await agent.call('mark_cooked', { plannedId: value.plannedId })).toMatchObject({ isError: false })
  expect(await agent.call('rate_dinner', { plannedId: value.plannedId, leftovers: [{ recipeId: chicken, place: 'Freezer', meals: 0.5 }] })).toMatchObject({ isError: false })
  expect(app.read('pantry').items).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Roast chicken', mealsLeft: 0.5 })]))
})

test('an approved agent works within the household’s rules until it is disconnected', async ({ demo, browser }) => {
  const { page } = await demo.phone(browser, 'alex')
  const agent = await connect(demo, page, allow)
  await page.goto('/')

  const { tools } = await agent.client.listTools()
  expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(['get_overview', 'plan_dinner', 'save_receipt', 'add_photo']))
  expect(tools.filter((t) => /confirm|invite|member|access/.test(t.name))).toEqual([])
  const photo = tools.find((t) => t.name === 'add_photo')!
  expect(photo._meta).toEqual({ 'openai/fileParams': ['photo'] })

  const overview = (await agent.call('get_overview')).value
  expect(overview.notes).toContain('Two adults')
  expect(JSON.stringify(overview)).not.toContain('@example.com')

  // The open screen follows what the agent does.
  const free = overview.plan.find((d: any) => !d.planned && d.day > overview.today)
  const dinner = (await agent.call('list_dinners')).value.find((d: any) => d.name === 'Chana masala')
  await agent.call('plan_dinner', { day: free.day, dinnerId: dinner.id })
  await expect(page.getByRole('button', { name: /Chana masala/ })).toHaveCount(2)

  // A recipe can be in many dinners, and one that a dinner uses cannot be removed.
  const { recipeId: fries } = (await agent.call('add_recipe', { name: 'Fries', recipe: { ingredients: [{ food: 'Potatoes', amount: 500, unit: 'g' }], steps: [] } })).value
  const imageBase64 = (await sharp({ create: { width: 80, height: 80, channels: 3, background: '#888' } }).png().toBuffer()).toString('base64')
  expect((await agent.call('add_photo', { recipeId: fries, imageBase64 })).value.done).toBe(true)
  const photoResult = await agent.client.callTool({ name: 'get_recipe_photo', arguments: { recipeId: fries } })
  expect(photoResult.content).toMatchObject([{ type: 'image', mimeType: 'image/jpeg', data: expect.any(String) }])
  const main = randomUUID()
  const { dinnerId: burgers } = (
    await agent.call('add_dinner', {
      name: 'Burgers',
      type: 'Protein',
      recipes: [
        { label: 'Main', recipeId: main, new: { name: 'Burger patties', recipe: { ingredients: [{ food: 'Beef mince', amount: 500, unit: 'g' }], steps: [{ text: 'Fry the patties.' }] } } },
        { label: 'Side', recipeId: fries },
      ],
    })
  ).value
  expect((await agent.call('get_dinner', { dinnerId: burgers })).value.recipes).toMatchObject([{ label: 'Main' }, { label: 'Side' }])
  expect(await agent.call('remove_recipe', { recipeId: fries })).toMatchObject({ isError: true, value: { refused: expect.stringContaining('Burgers') } })
  expect(await agent.call('put_on_trip', { recipeId: fries })).toMatchObject({ isError: false })
  expect(tools.filter((t) => /baked|made|batch|sauce|baking/.test(t.name))).toEqual([])

  // A lost answer makes agents send things twice.
  const receipt = { store: 'Corner Market', boughtOn: overview.today, totalCents: 777, lines: [{ rawText: 'APPL GALA', name: 'Gala apples', isNameUnsure: true, cents: 777 }], retryKey: 'receipt-from-photo-1' }
  const [one, two] = [await agent.call('save_receipt', receipt), await agent.call('save_receipt', receipt)]
  expect(one.value).toMatchObject({ done: true, isPhotoMissing: true })
  expect(two.value.receiptId).toBe(one.value.receiptId)
  expect(demo.read('receipts').drafts.filter((d) => d.totalCents === 777)).toHaveLength(1)

  const { items } = (await agent.call('get_shopping_list', { tripId: overview.openTrips[0].id })).value
  const item = items.find((i: any) => i.status === 'todo')
  expect(await agent.call('tick_list_item', { itemId: item.id })).toMatchObject({ isError: false })
  expect(demo.list(overview.openTrips[0].id).find((i) => i.id === item.id)!.marks).toMatchObject([{ kind: 'purchased', userId: demo.alex.userId }])

  const confirmed = demo.read('receipts').confirmed[0]!
  expect(await agent.call('remove_receipt', { receiptId: confirmed.id })).toMatchObject({ isError: true })
  expect(tools.map((t) => t.name)).not.toContain('set_budgets')
  expect(await agent.call('get_money_plan')).toMatchObject({ isError: true, value: { refused: expect.stringContaining('Full budget access') } })

  await page.goto('/settings/agent')
  await page.getByRole('switch', { name: /Full budget access/ }).click()
  await expect(page.getByRole('switch', { name: /Full budget access/ })).toBeChecked()
  const plan = (await agent.call('get_money_plan')).value
  expect(plan.isStarted).toBe(true)
  const bill = plan.plan.rows.find((r: any) => r.kind === 'bill')
  const preview = await agent.call('preview_budget_change', { month: plan.month, rows: [{ rowId: bill.id, cents: bill.cents + 100_00 }] })
  expect(preview.value).toMatchObject({ saved: false, changes: [{ what: bill.name, before: { cents: bill.cents }, after: { cents: bill.cents + 100_00 } }] })
  expect((await agent.call('get_money_plan')).value.plan.rows.find((r: any) => r.id === bill.id).cents).toBe(bill.cents)

  await page.goto('/settings/agent')
  await page.getByRole('switch', { name: 'Dinners and plan' }).click()
  await button(page, 'Save').click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  expect(await agent.call('clear_day', { day: free.day })).toMatchObject({ isError: true })

  await page.goto('/settings/agent')
  await expect(page.getByText('Approved by Alex')).toBeVisible()
  await button(page, 'Disconnect').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click()
  await expect(page.getByText('Approved by Alex')).toHaveCount(0)
  await expect(agent.call('get_overview')).rejects.toThrow()
})

test('a signed-out person signs in on the way to approving an agent, and can say no', async ({ app, browser }) => {
  const { page, context } = await app.phone(browser, 'alex')
  await context.clearCookies()
  const agent = await connect(app, page, async () => {
    await button(page, 'Sign in').click()
    await allow(page)
  })
  expect((await agent.call('get_overview')).value.household).toBe('Maple house')

  const answer = connect(app, page, async () => button(page, 'Don’t allow').click())
  await expect(answer).rejects.toThrow()
  expect(app.read('agents')).toHaveLength(1)
})

test('receipt photos arrive, and a failed one leaves a way to add it by hand', async ({ app, browser }) => {
  const receiptId = randomUUID()
  app.run('saveReceipt', { receiptId, store: 'Corner Market', boughtOn: app.read('home').today, totalCents: 500, lines: [{ name: 'Cheddar', cents: 500 }] })
  const { page } = await app.phone(browser, 'alex')
  const agent = await connect(app, page, allow)

  for (const download_url of ['https://example.com/a.jpg', 'http://127.0.0.1/a.jpg', 'https://files.oaiusercontent.com.example.com/a.jpg', 'file:///etc/passwd']) {
    const { isError, value } = await agent.call('add_photo', { receiptId, photo: { download_url, file_id: 'file_1' } })
    expect([isError, value.refused]).toEqual([true, expect.stringContaining('does not download files')])
  }
  await page.goto(`/receipt?id=${receiptId}`)
  await expect(page.getByText('The agent could not send this receipt’s photo.')).toBeVisible()
  await expect(button(page, 'Add missing photo')).toBeVisible()

  // Phone photos are far bigger than the usual 4 MB limit for agent messages.
  const big = await sharp({ create: { width: 3000, height: 4000, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).jpeg({ quality: 95 }).toBuffer()
  expect(big.length).toBeGreaterThan(5_000_000)
  const first = await agent.call('add_photo', { receiptId, imageBase64: big.toString('base64') })
  expect(first).toMatchObject({ isError: false })
  expect(await agent.call('add_photo', { receiptId, imageBase64: big.toString('base64') })).toEqual(first)
  await expect(button(page, 'View receipt photo')).toBeVisible()
  app.run('removeReceipt', { receiptId })
  expect(await agent.call('add_photo', { receiptId, imageBase64: big.toString('base64') })).toEqual(first)
  await expect(page.getByText('could not send')).toHaveCount(0)
})

test('the approval page names the site that gets access, not another one the agent registered', async ({ app, browser }) => {
  const { page } = await app.phone(browser, 'alex')
  const redirect_uris = ['https://chatgpt.com/callback', 'https://other.example/callback']
  const made = await fetch(`${app.url}/api/auth/oauth2/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris, grant_types: ['authorization_code'], response_types: ['code'], token_endpoint_auth_method: 'none' }) })
  const { client_id } = await made.json() as { client_id: string }
  const asking = new URLSearchParams({ client_id, response_type: 'code', redirect_uri: redirect_uris[1]!, state: 'some-state', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256', resource: `${app.url}/mcp` })
  await page.goto(`/api/auth/oauth2/authorize?${asking}`)
  await expect(page.getByRole('heading', { name: 'Let ChatGPT help?' })).toBeVisible()
  await expect(page.getByText('other.example')).toBeVisible()
  await expect(page.getByText('chatgpt.com')).toHaveCount(0)
})

test('an agent imports a recipe by URL and reuses the saved link', async ({ importApp: app, pages, browser }) => {
  pages.add('/soup', { body: '<script type="application/ld+json">{"@type":"Recipe","name":"Soup","recipeYield":"4 servings","recipeIngredient":["2 carrots"],"recipeInstructions":["Simmer."]}</script>' })
  pages.add('/empty', { body: '<html>No recipe</html>' })
  const { page } = await app.phone(browser, 'alex')
  const agent = await connect(app, page, allow)
  const url = pages.url + '/soup'
  expect((await agent.call('import_recipe', { url: pages.url + '/empty' })).value).toMatchObject({ refused: 'No readable recipe found.' })
  const imported = await agent.call('import_recipe', { url, retryKey: undefined })
  expect(imported.value).toMatchObject({ recipeId: expect.any(String) })
  const { recipeId } = imported.value
  expect((await agent.call('get_recipe', { recipeId })).value).toMatchObject({
    recipe: { name: 'Soup', servings: 4, sourceUrl: url },
    ingredients: [{ amount: 2, food: 'carrots' }], steps: [{ text: 'Simmer.' }],
  })
  expect((await agent.call('import_recipe', { url })).value).toMatchObject({ recipeId, isAlreadySaved: true })
})

test('an agent refreshes the source steps without replacing ingredients or a missing source photo', async ({ importApp: app, pages, browser }) => {
  pages.add('/soup', { body: '<script type="application/ld+json">{"@type":"Recipe","name":"Soup","recipeIngredient":["2 carrots"],"recipeInstructions":["Simmer until tender."]}</script>' })
  const { page } = await app.phone(browser, 'alex')
  const agent = await connect(app, page, allow)
  const { recipeId } = (await agent.call('add_recipe', { name: 'Soup', sourceUrl: `${pages.url}/soup`, recipe: { ingredients: [{ food: 'Onion', amount: 1 }], steps: [] } })).value
  const before = (await agent.call('get_recipe', { recipeId })).value
  const input = { recipeId, seenRev: before.rev }
  const preview = (await agent.call('reimport_recipe', input)).value
  expect(preview.proposed).toEqual(['Simmer until tender.'])
  expect((await agent.call('reimport_recipe', { ...input, confirmation: 'invalid' })).isError).toBe(true)
  expect((await agent.call('get_recipe', { recipeId })).value.steps).toEqual(before.steps)
  expect((await agent.call('reimport_recipe', { ...input, accept: ['steps'], confirmation: preview.confirmation })).value).toEqual({ stepsUpdated: true, ingredientsUpdated: false, photoUpdated: false })
  const after = (await agent.call('get_recipe', { recipeId })).value
  expect(after.ingredients).toEqual(before.ingredients)
  expect(after.steps[0].text).toBe('Simmer until tender.')
  const next = { recipeId, seenRev: after.rev }
  const { confirmation } = (await agent.call('reimport_recipe', next)).value
  await agent.call('reimport_recipe', { ...next, confirmation, accept: ['ingredients'] })
  const refreshed = (await agent.call('get_recipe', { recipeId })).value
  expect(refreshed.ingredients[0]).toMatchObject({ amount: 2, food: 'carrots' })
  expect(refreshed.steps).toEqual(after.steps)
})
