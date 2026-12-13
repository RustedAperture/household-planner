import { randomUUID } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { RuleError } from '@planner/core'
import { migrateDatabase, openDatabase, schema } from '@planner/database'
import Sqlite from 'better-sqlite3'

const BACKUP_NAME = /^planner-\d{4}-\d\d-\d\dT\d{6}Z\.db$/
const stamp = (now: number) => new Date(now).toISOString().replace(/:|\.\d+/g, '')

/** Photos never change once saved, so each is copied once and shared by every backup. */
function copyPhotos(from: string, to: string): number {
  if (!existsSync(from)) return 0
  mkdirSync(to, { recursive: true, mode: 0o700 })
  const missing = readdirSync(from).filter((name) => name.endsWith('.jpg') && !existsSync(path.join(to, name)))
  for (const name of missing) {
    copyFileSync(path.join(from, name), path.join(to, `${name}.part`))
    renameSync(path.join(to, `${name}.part`), path.join(to, name))
  }
  return missing.length
}

/** Opens a backup the way a restore will, and counts what is wrong with it. */
function inspect(file: string, photos: string): { damage: number; lostPhotos: number } {
  const sqlite = new Sqlite(file, { fileMustExist: true })
  try {
    // One file with nothing beside it is easier to copy somewhere else.
    sqlite.pragma('journal_mode = DELETE')
    const damage = (sqlite.pragma('integrity_check') as { integrity_check: string }[]).filter((r) => r.integrity_check !== 'ok').length
    if (damage) return { damage, lostPhotos: 0 }
    const brokenLinks = (sqlite.pragma('foreign_key_check') as unknown[]).length
    const photoIds = sqlite.prepare('select id from photo').all() as { id: string }[]
    return { damage: brokenLinks, lostPhotos: photoIds.filter(({ id }) => !existsSync(path.join(photos, `${id}.jpg`)) || !existsSync(path.join(photos, `${id}-small.jpg`))).length }
  } finally {
    sqlite.close()
  }
}

/** Safe to run while people use the app. */
export async function backup({ dataDir, to, keep, now = Date.now() }: { dataDir: string; to: string; keep: number; now?: number }) {
  const source = path.join(dataDir, 'planner.db')
  if (!existsSync(source)) throw new RuleError('not-found', `There is no household in ${dataDir}.`)
  if (!Number.isInteger(keep) || keep < 1) throw new RuleError('bad-input', '--keep needs a whole number, 1 or more.')
  mkdirSync(to, { recursive: true, mode: 0o700 })
  const file = path.join(to, `planner-${stamp(now)}.db`)
  const part = `${file}.part`

  const sqlite = new Sqlite(source, { fileMustExist: true })
  try {
    await sqlite.backup(part)
  } finally {
    sqlite.close()
  }
  // It holds sign-in sessions and receipts.
  chmodSync(part, 0o600)
  // The database first: a photo's file is always saved before its row, so this way none can be missing.
  const photos = path.join(to, 'photos')
  const photosCopied = copyPhotos(path.join(dataDir, 'photos'), photos)
  const { damage, lostPhotos } = inspect(part, photos)
  // Stops here, so a bad backup never pushes out a good one.
  if (damage) throw new RuleError('damaged', `The database is damaged. Your older backups were kept. This copy is at ${part}.`)
  renameSync(part, file)

  const old = readdirSync(to).filter((name) => BACKUP_NAME.test(name)).sort().slice(0, -keep)
  for (const name of old) rmSync(path.join(to, name))
  return { file, photosCopied, lostPhotos, removed: old.length }
}

/** SQLite only leaves WAL mode when nothing else has the file open. */
export function isInUse(file: string): boolean {
  const sqlite = new Sqlite(file, { fileMustExist: true, timeout: 500 })
  try {
    sqlite.pragma('journal_mode = DELETE')
    return false
  } catch (error) {
    if (String((error as { code?: string }).code).startsWith('SQLITE_BUSY')) return true
    // A damaged database is a reason to restore, not to refuse.
    return false
  } finally {
    sqlite.close()
  }
}

/** Puts a backup in place. What was there is moved aside, never deleted. */
export function restore({ from, dataDir, migrationsDir, now = Date.now() }: { from: string; dataDir: string; migrationsDir: string; now?: number }) {
  if (!existsSync(from)) throw new RuleError('not-found', `There is no file at ${from}.`)
  const target = path.join(dataDir, 'planner.db')
  if (existsSync(target) && isInUse(target)) throw new RuleError('in-use', 'The app is still running. Stop it first, then restore.')

  mkdirSync(dataDir, { recursive: true })
  const part = path.join(dataDir, 'planner.db.part')
  rmSync(part, { force: true })
  copyFileSync(from, part)
  const photos = path.join(path.dirname(from), 'photos')
  let found = { damage: 1, lostPhotos: 0 }
  try {
    found = inspect(part, photos)
  } catch {
    // Not a database at all, or not this app's.
  }
  if (found.damage) {
    rmSync(part, { force: true })
    throw new RuleError('bad-backup', 'That file is damaged, or is not a backup of this app. Nothing was changed.')
  }

  const db = openDatabase(part)
  try {
    migrateDatabase(db, migrationsDir)
    // Phones refuse older data unless this id is new.
    db.update(schema.databaseInfo).set({ id: randomUUID() }).run()
    db.sqlite.pragma('journal_mode = DELETE')
  } finally {
    db.sqlite.close()
  }
  copyPhotos(photos, path.join(dataDir, 'photos'))

  const aside = existsSync(target) ? path.join(dataDir, `planner-before-restore-${stamp(now)}.db`) : null
  if (aside) {
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(target + suffix)) renameSync(target + suffix, aside + suffix)
  }
  renameSync(part, target)
  return { aside, lostPhotos: found.lostPhotos }
}
