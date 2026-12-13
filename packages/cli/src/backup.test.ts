import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHousehold } from '@planner/core'
import { migrateDatabase, openDatabase, schema } from '@planner/database'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { backup, restore } from './backup'

const migrationsDir = fileURLToPath(new URL('../../database/migrations', import.meta.url))
const DAY = 24 * 60 * 60_000
const NOW = Date.parse('2026-12-01T17:00:00Z')

let root: string
let dataDir: string
let to: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'planner-'))
  dataDir = path.join(root, 'data')
  to = path.join(root, 'backups')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function openApp() {
  const db = openDatabase(path.join(dataDir, 'planner.db'))
  migrateDatabase(db, migrationsDir)
  return db
}
const names = (db: ReturnType<typeof openApp>) => db.select().from(schema.household).all().map((h) => h.name)
const databaseId = (db: ReturnType<typeof openApp>) => db.select().from(schema.databaseInfo).get()!.id

function addPhoto(db: ReturnType<typeof openApp>, householdId: string) {
  const id = randomUUID()
  mkdirSync(path.join(dataDir, 'photos'), { recursive: true })
  writeFileSync(path.join(dataDir, 'photos', `${id}.jpg`), 'full photo')
  writeFileSync(path.join(dataDir, 'photos', `${id}-small.jpg`), 'small photo')
  db.insert(schema.photo).values({ householdId, id, kind: 'receipt', bytes: 10, width: 1, height: 1, createdBy: 'alex', createdAt: NOW }).run()
  return id
}

test('a backup taken while the app runs brings back the records and photos after a loss', async () => {
  const app = openApp()
  const { householdId } = createHousehold(app, { name: 'Maple house', timeZone: 'America/Toronto' }, NOW)
  const photoId = addPhoto(app, householdId)
  const { file, lostPhotos } = await backup({ dataDir, to, keep: 3, now: NOW })
  expect(lostPhotos).toBe(0)

  app.update(schema.household).set({ name: 'Changed later' }).run()
  const idBefore = databaseId(app)
  app.sqlite.close()
  rmSync(path.join(dataDir, 'photos'), { recursive: true })

  const { aside } = restore({ from: file, dataDir, migrationsDir, now: NOW })
  const restored = openApp()
  expect(names(restored)).toEqual(['Maple house'])
  expect(readFileSync(path.join(dataDir, 'photos', `${photoId}.jpg`), 'utf8')).toBe('full photo')
  // Phones only accept older data when this is different.
  expect(databaseId(restored)).not.toBe(idBefore)
  restored.sqlite.close()

  const before = openDatabase(aside!)
  expect(names(before)).toEqual(['Changed later'])
  before.sqlite.close()
})

test('restoring is refused while the app has the database open', async () => {
  const app = openApp()
  createHousehold(app, { name: 'Maple house', timeZone: 'America/Toronto' }, NOW)
  const { file } = await backup({ dataDir, to, keep: 3, now: NOW })
  app.update(schema.household).set({ name: 'Still in use' }).run()
  expect(() => restore({ from: file, dataDir, migrationsDir, now: NOW })).toThrow('still running')
  expect(names(app)).toEqual(['Still in use'])
  app.sqlite.close()
})

test.each([
  ['is not a database', (_good: Buffer) => Buffer.from('not a database at all')],
  ['is cut short', (good: Buffer) => good.subarray(0, Math.floor(good.length / 2))],
])('a file that %s changes nothing', async (_, spoil) => {
  const app = openApp()
  createHousehold(app, { name: 'Maple house', timeZone: 'America/Toronto' }, NOW)
  const { file } = await backup({ dataDir, to, keep: 3, now: NOW })
  app.sqlite.close()
  writeFileSync(file, spoil(readFileSync(file)))
  expect(() => restore({ from: file, dataDir, migrationsDir, now: NOW })).toThrow('Nothing was changed')
  const after = openApp()
  expect(names(after)).toEqual(['Maple house'])
  after.sqlite.close()
  expect(readdirSync(dataDir).filter((name) => name.includes('part'))).toEqual([])
})

test('a damaged database can still be replaced', async () => {
  const app = openApp()
  createHousehold(app, { name: 'Maple house', timeZone: 'America/Toronto' }, NOW)
  const { file } = await backup({ dataDir, to, keep: 3, now: NOW })
  app.sqlite.close()
  writeFileSync(path.join(dataDir, 'planner.db'), 'broken')
  restore({ from: file, dataDir, migrationsDir, now: NOW })
  const after = openApp()
  expect(names(after)).toEqual(['Maple house'])
  after.sqlite.close()
})

test('only the newest backups are kept, and other files are left alone', async () => {
  openApp().sqlite.close()
  mkdirSync(to)
  writeFileSync(path.join(to, 'notes.txt'), 'mine')
  for (const day of [0, 1, 2]) await backup({ dataDir, to, keep: 2, now: NOW + day * DAY })
  expect(readdirSync(to).filter((name) => name !== 'photos').sort()).toEqual(['notes.txt', 'planner-2026-12-02T170000Z.db', 'planner-2026-12-03T170000Z.db'])
  expect(existsSync(path.join(to, 'planner-2026-12-01T170000Z.db'))).toBe(false)
})
