import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import Sqlite from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import * as schema from './schema'

export { schema }
export { and, eq } from 'drizzle-orm'
export type { AgentAccess, MonthSplit, Openings, RecipeDocument, SavedPrint } from './schema'

export function openDatabase(file: string) {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true })
  const sqlite = new Sqlite(file)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('busy_timeout = 5000')
  // A phone deletes its waiting changes once the server says they are saved, so a power cut must not undo them.
  sqlite.pragma('synchronous = FULL')
  return Object.assign(drizzle(sqlite, { schema }), { sqlite })
}

export type Database = ReturnType<typeof openDatabase>

export function migrateDatabase(db: Database, migrationsFolder: string) {
  migrate(db, { migrationsFolder })
  if (!db.select().from(schema.databaseInfo).get()) db.insert(schema.databaseInfo).values({ id: randomUUID() }).run()
}
