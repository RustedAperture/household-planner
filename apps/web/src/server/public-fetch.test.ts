import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { fetchPublic, isPublicAddress, PublicFetchError } from './public-fetch'

const LIMITS = { mostBytes: 5_000_000, ownHost: 'planner.example' }

async function problemOf(run: Promise<unknown>) {
  try {
    await run
  } catch (error) {
    if (error instanceof PublicFetchError) return error.problem
    throw error
  }
  return 'fetched'
}

let server: Server | undefined
afterEach(() => server?.close())

/** A page on this machine that the fetch may open only because the test lists it. */
async function serve(answer: (path: string, headers: IncomingHttpHeaders) => { status?: number; headers?: Record<string, string>; body?: string | Buffer }) {
  server = createServer((request, response) => {
    const { status = 200, headers = { 'content-type': 'text/html' }, body = '' } = answer(request.url ?? '/', request.headers)
    response.writeHead(status, headers).end(body)
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return { url: `http://127.0.0.1:${port}`, port, extraHosts: [`127.0.0.1:${port}`] }
}

describe('isPublicAddress', () => {
  it.each(['93.184.216.34', '8.8.8.8'])('allows %s', (address) => {
    expect(isPublicAddress(address)).toBe(true)
  })

  it.each(['10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.10', '127.0.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1'])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false)
  })
})

describe('fetchPublic', () => {
  it.each([
    ['ftp://example.com/'],
    ['https://user:pass@www.justonecookbook.com/'],
    ['file:///etc/passwd'],
    ['http://127.0.0.1:9/'],
    ['http://[::1]/'],
    ['http://localhost/'],
    ['https://planner.example/'],
    ['not a link'],
    ['http://localhost./'],
    ['https://planner.example./'],
  ])('refuses %s', async (url) => {
    expect(await problemOf(fetchPublic(url, LIMITS))).toBe('not-allowed')
  })

  it('refuses a redirect to an address inside the network', async () => {
    const page = await serve(() => ({ status: 302, headers: { location: `http://127.0.0.2:${(server!.address() as AddressInfo).port}/` } }))
    expect(await problemOf(fetchPublic(page.url, { ...LIMITS, extraHosts: page.extraHosts }))).toBe('not-allowed')
  })

  it('stops reading a page over the limit', async () => {
    const page = await serve(() => ({ body: Buffer.alloc(6_000_000, 'a') }))
    expect(await problemOf(fetchPublic(page.url, { ...LIMITS, extraHosts: page.extraHosts }))).toBe('too-big')
  })

  it.each([
    [{ status: 403 }],
    [{ status: 402 }],
    [{ status: 429 }],
    [{ status: 200, body: '<html><head><title>Just a moment...</title></head></html>' }],
  ])('calls %j a refusal', async (answer) => {
    const page = await serve(() => answer)
    expect(await problemOf(fetchPublic(page.url, { ...LIMITS, extraHosts: page.extraHosts }))).toBe('refused')
  })

  it('calls a missing page unreachable', async () => {
    const page = await serve(() => ({ status: 404 }))
    expect(await problemOf(fetchPublic(page.url, { ...LIMITS, extraHosts: page.extraHosts }))).toBe('unreachable')
  })

  it('names itself honestly and follows a redirect it may', async () => {
    let userAgent: string | undefined
    const page = await serve((path, headers) => {
      if (path === '/old') return { status: 301, headers: { location: '/new' } }
      userAgent = headers['user-agent']
      return { body: '<p>Recipe</p>' }
    })
    const fetched = await fetchPublic(`${page.url}/old`, { ...LIMITS, extraHosts: page.extraHosts })
    expect(fetched).toMatchObject({ status: 200, contentType: 'text/html' })
    expect(fetched.url.pathname).toBe('/new')
    expect(fetched.body.toString()).toBe('<p>Recipe</p>')
    expect(userAgent).toBe('HouseholdPlanner/1.0')
  })
})
