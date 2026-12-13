import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrateDatabase, openDatabase } from '@planner/database'

const root = fileURLToPath(new URL('../../..', import.meta.url))

export const dataDir = () => path.resolve(process.env.DATA_DIR || path.join(root, 'data'))
export const backupDir = () => path.resolve(process.env.BACKUP_DIR || path.join(root, 'data/backups'))
export const databaseFile = () => path.join(dataDir(), 'planner.db')
export const migrationsDir = () => path.resolve(process.env.MIGRATIONS_DIR || path.join(root, 'packages/database/migrations'))
export const appUrl = () => new URL(process.env.APP_URL || 'http://localhost:3000').origin

export function open(file = databaseFile()) {
  const db = openDatabase(file)
  migrateDatabase(db, migrationsDir())
  return db
}
