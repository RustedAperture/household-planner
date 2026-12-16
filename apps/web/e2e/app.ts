import { spawn, type ChildProcess } from 'node:child_process'
import { randomInt, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer as createWebServer } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test as base, expect, type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from '@playwright/test'
import { actorFor, change, createHousehold, makePhoneCode, read, redeemInvite, type Actor, type MutationInputs, type MutationName, type QueryName } from '@planner/core'
import { savePhoto } from '@planner/core/photos'
import { migrateDatabase, openDatabase, schema, type Database } from '@planner/database'
import sharp from 'sharp'
import { SMTPServer } from 'smtp-server'
import { makeDemo } from '../../../packages/cli/src/demo'

const web = path.resolve(import.meta.dirname, '..')
const migrations = path.resolve(web, '../../packages/database/migrations')
const server = path.join(web, '.next/standalone/apps/web/server.js')

/** Linux hands out ports from 32768 up again within seconds, so two tests could end up on one server. These are picked below that. */
const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const port = randomInt(10_000, 32_000)
    const probe = createServer()
    probe.once('error', () => resolve(freePort()))
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(port)))
  })

/** A stand-in for the program that reads photos. A photo waits until there is an answer for it. */
export class FakeReader {
  readonly answers: string[] = []
  isOn = true
  asked = 0
  private server = createWebServer(async (request, response) => {
    const send = (status: number, value: unknown) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    if (!this.isOn) return send(503, {})
    if (request.url === '/health') return send(200, {})
    this.asked++
    while (this.answers.length === 0 && !response.destroyed) await new Promise((resolve) => setTimeout(resolve, 100))
    if (!response.destroyed) send(200, { choices: [{ finish_reason: 'stop', message: { content: this.answers.shift() } }] })
  })

  get url() {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  start = () => new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))

  stop() {
    this.server.closeAllConnections()
    this.server.close()
  }
}

/** Recipe pages on this machine, for the import. The app may fetch them only because the test lists their host. */
export class RecipePages {
  private readonly pages = new Map<string, { status?: number; type?: string; body?: string | Buffer }>()
  private server = createWebServer((request, response) => {
    const page = this.pages.get(request.url ?? '/')
    if (!page) return response.writeHead(404).end()
    response.writeHead(page.status ?? 200, { 'content-type': page.type ?? 'text/html' }).end(page.body ?? '')
  })

  get host() {
    return `127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  get url() {
    return `http://${this.host}`
  }

  add(path: string, page: { status?: number; type?: string; body?: string | Buffer }) {
    this.pages.set(path, page)
  }

  start = () => new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))

  stop() {
    this.server.closeAllConnections()
    this.server.close()
  }
}

/** The real production server with its own folder, database and fake mail server. */
export class App {
  private process: ChildProcess | null = null
  private mailServer: SMTPServer | null = null
  readonly mail: string[] = []
  url = ''
  db!: Database
  alex!: Actor
  sam!: Actor

  private constructor(readonly folder: string, private port: number, private smtpPort: number, private readerUrl?: string, private importHosts?: string) {
    this.url = `http://localhost:${port}`
  }

  static async start({ isDemo = false, readerUrl, importHosts }: { isDemo?: boolean; readerUrl?: string; importHosts?: string } = {}) {
    if (!existsSync(server)) throw new Error('Run "pnpm build" first.')
    const app = new App(await mkdtemp(path.join(tmpdir(), 'planner-')), await freePort(), await freePort(), readerUrl, importHosts)
    app.db = openDatabase(path.join(app.folder, 'planner.db'))
    migrateDatabase(app.db, migrations)
    if (isDemo) {
      const { codes } = makeDemo(app.db)
      ;[app.alex, app.sam] = codes.map((c) => actorFor(app.db, c.userId)!) as [Actor, Actor]
    } else {
      const { code } = createHousehold(app.db, { name: 'Maple house', timeZone: 'America/Toronto' })
      const join = (invite: string, name: string) => actorFor(app.db, redeemInvite(app.db, invite, { userId: randomUUID(), name, email: `${name.toLowerCase()}@example.com` }))!
      app.alex = join(code, 'Alex')
      app.sam = join(app.run('createInvite', {}).code, 'Sam')
      // A new household's card is unclassified, and confirming would stop to ask how it pays.
      const card = app.db.select().from(schema.paymentCard).get()!
      app.run('saveCard', { cardId: card.id, name: card.name, isUsual: true, kind: 'debit' })
    }
    app.mailServer = new SMTPServer({
      authOptional: true,
      disabledCommands: ['STARTTLS'],
      onData: (stream, _, done) => {
        const parts: Buffer[] = []
        stream.on('data', (d) => parts.push(d)).on('end', () => (app.mail.push(Buffer.concat(parts).toString()), done()))
      },
    })
    await new Promise<void>((resolve) => app.mailServer!.listen(app.smtpPort, '127.0.0.1', resolve))
    await app.boot()
    return app
  }

  async boot() {
    this.process = spawn(process.execPath, [server], {
      env: { ...process.env, NODE_ENV: 'production', PORT: String(this.port), HOSTNAME: '127.0.0.1', APP_URL: this.url, AUTH_SECRET: 'a-test-secret-that-is-long-enough-1234', DATA_DIR: this.folder, MIGRATIONS_DIR: migrations, SMTP_HOST: '127.0.0.1', SMTP_PORT: String(this.smtpPort), MAIL_FROM: 'planner@example.com', READER_URL: this.readerUrl ?? '', IMPORT_PRIVATE_HOSTS: this.importHosts ?? '' },
      stdio: process.env.DEBUG_SERVER ? 'inherit' : 'ignore',
    })
    await expect.poll(() => fetch(`${this.url}/api/read/session`).then((r) => r.status, () => 0), { timeout: 20_000 }).toBe(401)
    if (!this.isRunning()) throw new Error('This test\'s server stopped, and another one answered.')
  }

  private isRunning = () => this.process !== null && this.process.exitCode === null && this.process.signalCode === null

  /** As if the power went out. */
  async halt() {
    if (!this.isRunning()) return
    const exited = new Promise((resolve) => this.process?.once('exit', resolve))
    this.process?.kill('SIGKILL')
    await exited
  }

  async stop() {
    await this.halt()
    await new Promise<void>((resolve) => this.mailServer!.close(() => resolve()))
    this.db.sqlite.close()
    await rm(this.folder, { recursive: true, force: true })
  }

  /** A change made straight in the database, to set a test up. Open screens are not told about it. */
  run<N extends MutationName>(name: N, input: MutationInputs[N], actor = this.alex): any {
    const result = change(this.db, actor, { id: randomUUID(), name, input })
    if (!result.ok) throw new Error(`${name}: ${result.message}`)
    return result.value
  }

  addTrip(items: string[], shopOn = '2026-12-12') {
    const tripId = randomUUID()
    this.run('createTrip', { tripId, shopOn, firstDinner: '2026-12-13', lastDinner: '2026-12-26' })
    for (const name of items) this.run('addItem', { tripId, itemId: randomUUID(), name, quotedCents: 300 })
    return tripId
  }

  /** A receipt photo whose text was read, or that still waits for that. Gives its id, which is also the receipt's. */
  async addReading(text: string | null) {
    const id = randomUUID()
    const data = await sharp({ create: { width: 300, height: 900, channels: 3, background: '#ddd' } }).jpeg().toBuffer()
    await savePhoto(this.db, this.folder, this.alex, id, 'receipt', data)
    this.run('addReceiptPhoto', { photoId: id, addedOn: '2026-12-12' })
    if (text !== null) this.run('finishReading', { readingId: id, text })
    return id
  }

  read = <N extends QueryName>(name: N, input: Record<string, unknown> = {}) => read(this.db, this.alex, name, input)

  list = (tripId: string) => read(this.db, this.alex, 'shopping', { tripId }).items

  async phone(browser: Browser, name: 'alex' | 'sam', device: BrowserContextOptions = {}): Promise<{ page: Page; context: BrowserContext }> {
    const context = await browser.newContext({ ...device, baseURL: this.url })
    const page = await context.newPage()
    await addPasskeyDevice(page)
    const { code } = makePhoneCode(this.db, `${name}@example.com`)
    await page.goto(`/join#${encodeURIComponent(code)}`)
    await page.getByRole('button', { name: 'Set up this phone' }).click()
    await page.waitForURL(`${this.url}/`)
    return { page, context }
  }
}

/** A pretend phone lock that always says yes. */
export async function addPasskeyDevice(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
}

/** A finger that moves sideways from the middle of something. */
export async function swipe(page: Page, target: Locator, by: number) {
  const box = (await target.boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  const cdp = await page.context().newCDPSession(page)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at === undefined ? [] : [{ x: at, y }] })
  await touch('touchStart', x)
  for (let i = 1; i <= 8; i++) await touch('touchMove', x + (by * i) / 8)
  await touch('touchEnd')
}

/** Waits until the app and its pages are saved on the phone. */
export async function waitUntilSaved(page: Page) {
  await page.evaluate(async () => void (await navigator.serviceWorker.ready))
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated')
}

export const test = base.extend<{ app: App; demo: App; reader: FakeReader; readingApp: App; pages: RecipePages; importApp: App }>({
  reader: async ({}, use) => {
    const reader = new FakeReader()
    await reader.start()
    await use(reader)
    reader.stop()
  },
  readingApp: async ({ reader }, use) => {
    const app = await App.start({ readerUrl: reader.url })
    await use(app)
    await app.stop()
  },
  pages: async ({}, use) => {
    const pages = new RecipePages()
    await pages.start()
    await use(pages)
    pages.stop()
  },
  importApp: async ({ pages }, use) => {
    const app = await App.start({ importHosts: pages.host })
    await use(app)
    await app.stop()
  },
  demo: async ({}, use) => {
    // Nothing answers there, so the screens also show a reader that is off.
    const app = await App.start({ isDemo: true, readerUrl: 'http://127.0.0.1:9' })
    await use(app)
    await app.stop()
  },
  app: async ({}, use) => {
    const app = await App.start()
    await use(app)
    await app.stop()
  },
})
export { expect }
