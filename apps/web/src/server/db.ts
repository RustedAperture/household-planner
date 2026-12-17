import path from 'node:path'
import { checkPrepOnce } from '@planner/core'
import { migrateDatabase, openDatabase, type Database } from '@planner/database'
import { env } from './env'

// Next.js loads this module more than once, so the one connection lives on globalThis.
const shared = globalThis as { plannerDatabase?: Database }

export function db(): Database {
  if (!shared.plannerDatabase) {
    const opened = openDatabase(path.join(env.dataDir, 'planner.db'))
    migrateDatabase(opened, env.migrationsDir)
    checkPrepOnce(opened, Date.now())
    shared.plannerDatabase = opened
  }
  return shared.plannerDatabase
}
