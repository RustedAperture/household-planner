import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrateDatabase, openDatabase } from '@planner/database'
import { describe, expect, it } from 'vitest'
import { read } from '../index'
import { NOON } from './household.testing'

const MIGRATIONS = fileURLToPath(new URL('../../../database/migrations', import.meta.url))

/** The migrations as they were before v3, so a database can hold v2 records when v3's arrive. */
function migrationsBefore(tag: string) {
  const folder = mkdtempSync(path.join(tmpdir(), 'planner-migrations-'))
  cpSync(MIGRATIONS, folder, { recursive: true })
  const journalFile = path.join(folder, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as { entries: { tag: string }[] }
  const at = journal.entries.findIndex((e) => e.tag === tag)
  if (at < 0) throw new Error(`No migration ${tag}`)
  journal.entries = journal.entries.slice(0, at)
  writeFileSync(journalFile, JSON.stringify(journal))
  return folder
}

describe('moving to v3', () => {
  it('keeps every receipt and budget when the tables are added', () => {
    const before = migrationsBefore('0013_budget_v3')
    const db = openDatabase(':memory:')
    migrateDatabase(db, before)
    rmSync(before, { recursive: true, force: true })
    db.sqlite.exec(`
      INSERT INTO household (id, name, time_zone, second_period_day, dinners_per_week, gym_days, favourite_sources, agent_access, created_at)
        VALUES ('h', 'Maple house', 'America/Toronto', 15, '{}', '[]', '[]', '{"dinners":true,"shopping":true,"receipts":true,"pantry":true,"settings":false}', 0);
      INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('u', 'Alex', 'alex@example.com', 1, 0, 0);
      INSERT INTO member (household_id, id, user_id, name, position, joined_at) VALUES ('h', 'm', 'u', 'Alex', 0, 0);
      INSERT INTO budget_category (household_id, id, name, position, is_food) VALUES ('h', 'c', 'Groceries', 0, 1);
      INSERT INTO budget_amount (household_id, id, category_id, from_period, cents) VALUES ('h', 'a', 'c', '2000-01-1', 30000);
      INSERT INTO payment_card (household_id, id, name, is_usual, position) VALUES ('h', 'k', 'Card', 1, 0);
      INSERT INTO store (household_id, id, name, position) VALUES ('h', 's', 'Corner Market', 0);
      INSERT INTO receipt (household_id, id, store_id, bought_on, total_cents, status, category_id, period, card_id, not_duplicate_of, created_at)
        VALUES ('h', 'r', 's', '2026-12-02', 4200, 'confirmed', 'c', '2026-12-1', 'k', '[]', 0);
      INSERT INTO receipt_line (household_id, id, receipt_id, position, name, food_key, cents, kind, split_periods)
        VALUES ('h', 'l', 'r', 0, 'Eggs', 'egg', 4200, 'unplanned', 2);
    `)
    migrateDatabase(db, MIGRATIONS)
    const alex = { householdId: 'h', userId: 'u', memberId: 'm' }
    expect(read(db, alex, 'budget', { period: '2026-12-2' }, NOON).categories).toMatchObject([{ name: 'Groceries', limitCents: 30000 + 30000 - 2100, spentCents: 2100 }])
    expect(read(db, alex, 'budgetMonth', { month: '2026-12' }, NOON).categories).toMatchObject([{ spentCents: 4200, leftCents: 60000 - 4200 }])
  })
})
