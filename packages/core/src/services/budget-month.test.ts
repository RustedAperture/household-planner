import { randomUUID } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrateDatabase, openDatabase, schema } from '@planner/database'
import { describe, expect, it } from 'vitest'
import { changeForImport, read } from '../index'
import { NOON, testHousehold } from './household.testing'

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

describe('paying and lenders', () => {
  it('refuses credit without a lender', () => {
    const home = testHousehold()
    const result = home.tryRun(home.alex, 'saveCard', { cardId: randomUUID(), name: 'Blue card', kind: 'credit' })
    expect(result).toMatchObject({ ok: false, code: 'needs-lender' })
  })

  it('links a credit method to its lender', () => {
    const home = testHousehold()
    const lenderId = randomUUID()
    const cardId = randomUUID()
    home.run(home.alex, 'saveLender', { lenderId, name: 'Blue bank' })
    home.run(home.alex, 'saveCard', { cardId, name: 'Blue card', kind: 'credit', lenderId })
    expect(read(home.db, home.alex, 'settings', {}, home.now)).toMatchObject({ lenders: expect.arrayContaining([{ id: lenderId, name: 'Blue bank' }]), cards: expect.arrayContaining([{ id: cardId, name: 'Blue card', isUsual: false, kind: 'credit', lenderId }]) })
  })

  it('refuses a lender named with a card number', () => {
    const home = testHousehold()
    expect(home.tryRun(home.alex, 'saveLender', { lenderId: randomUUID(), name: 'Card 4111 1111 1111 1111' })).toMatchObject({ ok: false, code: 'card-number' })
  })

  it('keeps one budget per role', () => {
    const home = testHousehold()
    const leisure = randomUUID()
    home.run(home.alex, 'addBudget', { categoryId: leisure, name: 'Leisure', cents: 5000, fromPeriod: '2026-12-1' })
    const result = home.tryRun(home.alex, 'setBudgetRoles', { grocery: home.groceries, leisure: home.groceries, pet: null, charging: null, homeChargerStoreId: null })
    expect(result).toMatchObject({ ok: false, code: 'bad-input' })
    home.run(home.alex, 'setBudgetRoles', { grocery: home.groceries, leisure, pet: null, charging: null, homeChargerStoreId: null })
    expect(read(home.db, home.alex, 'settings', {}, home.now).budgets.map((b) => b.role)).toEqual(['grocery', 'leisure'])
  })

  it.each([
    ['setBudgets', { fromPeriod: '2026-12-1', amounts: [] }],
    ['addBudget', { categoryId: randomUUID(), name: 'Gifts', cents: null, fromPeriod: '2026-12-1' }],
    ['setUsualPeriods', { firstDay: 1, secondDay: 15 }],
    ['saveCard', { cardId: randomUUID(), name: 'Blue card' }],
    ['saveLender', { lenderId: randomUUID(), name: 'Blue bank' }],
  ] as const)('refuses an agent %s even when every switch is on', (name, input) => {
    const home = testHousehold()
    home.run(home.alex, 'setAgentAccess', { access: { dinners: true, shopping: true, receipts: true, pantry: true, settings: true } })
    expect(home.tryRun({ ...home.alex, agentId: 'chat' }, name, input as never)).toMatchObject({ ok: false, code: 'not-allowed' })
  })
})

type Home = ReturnType<typeof testHousehold>

/** A started month without the start change, for the forecast's own tests. */
function startedMonth(home: Home, month: string) {
  home.db.insert(schema.budgetMonth).values({ householdId: home.householdId, id: month, advanceCardId: null, split: { savings: 10000, travel: 0, debt: 0 }, debtSplit: [], openings: { general: 0, investment: 0, travel: 0 }, startedAt: home.now, startedBy: home.alex.userId }).run()
}

const planOf = (home: Home, month: string) => read(home.db, home.alex, 'budgetPlan', { month }, home.now)

function debitCard(home: Home) {
  const cardId = randomUUID()
  home.run(home.alex, 'saveCard', { cardId, name: 'Bank card', kind: 'debit' })
  return cardId
}

describe('the forecast from receipts', () => {
  it('says a month is not started and leaves the spending views alone', () => {
    const home = testHousehold()
    home.confirm(home.addReceipt({ boughtOn: '2026-12-03', lines: [{ name: 'Milk', cents: 500 }] }))
    expect(planOf(home, '2026-12')).toMatchObject({ isStarted: false, forecast: null })
    expect(read(home.db, home.alex, 'budgetMonth', { month: '2026-12' }, home.now).categories).toMatchObject([{ spentCents: 500 }])
  })

  it('counts an old receipt without a method in spending and marks the month incomplete', () => {
    const home = testHousehold()
    startedMonth(home, '2026-12')
    const receiptId = home.addReceipt({ boughtOn: '2026-12-03', cardId: null, lines: [{ name: 'Milk', cents: 500 }] })
    changeForImport(home.db, home.alex, { id: randomUUID(), name: 'importConfirmReceipt', input: { receiptId, version: read(home.db, home.alex, 'receipt', { receiptId }, home.now).version } }, home.now)
    expect(read(home.db, home.alex, 'budgetMonth', { month: '2026-12' }, home.now).categories).toMatchObject([{ spentCents: 500 }])
    expect(planOf(home, '2026-12').incomplete).toEqual([{ receiptId, title: 'Corner Market, December 3' }])
  })

  it('moves spending and credit with the assigned period, but leaves debit on the purchase date', () => {
    const home = testHousehold()
    for (const month of ['2027-05', '2027-06']) startedMonth(home, month)
    const cardId = debitCard(home)
    const debit = home.addReceipt({ boughtOn: '2027-05-30', cardId, lines: [{ name: 'Freezer', cents: 300_00 }] })
    const credit = home.addReceipt({ boughtOn: '2027-05-30', store: 'Hardware', lines: [{ name: 'Drill', cents: 80_00 }] })
    for (const receiptId of [debit, credit]) {
      home.run(home.alex, 'updateReceipt', { receiptId, period: '2027-06-1' })
      home.confirm(receiptId)
    }
    expect(planOf(home, '2027-05').forecast!.debitCents).toEqual([0, 300_00])
    expect(planOf(home, '2027-06').forecast!.debitCents).toEqual([0, 0])
    expect(planOf(home, '2027-06').forecast!.reserves).toEqual([{ lenderId: home.lenderId, cents: 80_00 }])
    expect(planOf(home, '2027-05').forecast!.reserves).toEqual([])
  })

  it('moves debit when the purchase date is corrected', () => {
    const home = testHousehold()
    for (const month of ['2027-05', '2027-06']) startedMonth(home, month)
    const cardId = debitCard(home)
    const receiptId = home.addReceipt({ boughtOn: '2027-05-30', cardId, lines: [{ name: 'Freezer', cents: 300_00 }] })
    home.confirm(receiptId)
    const saved = read(home.db, home.alex, 'receipt', { receiptId }, home.now)
    home.run(home.alex, 'saveReceipt', { receiptId, version: saved.version, store: saved.store, boughtOn: '2027-06-02', totalCents: 300_00, cardId, lines: saved.lines.map((l) => ({ id: l.id, name: l.name, cents: l.cents })) })
    expect(planOf(home, '2027-05').forecast!.debitCents).toEqual([0, 0])
    expect(planOf(home, '2027-06').forecast!.debitCents).toEqual([300_00, 0])
  })

  it('works the figures out again after a receipt is removed and the removal undone', () => {
    const home = testHousehold()
    startedMonth(home, '2026-12')
    const receiptId = home.addReceipt({ boughtOn: '2026-12-03', lines: [{ name: 'Milk', cents: 500 }] })
    home.confirm(receiptId)
    const reserved = () => planOf(home, '2026-12').forecast!.reserves
    expect(reserved()).toEqual([{ lenderId: home.lenderId, cents: 500 }])
    const removal = home.run(home.alex, 'removeReceipt', { receiptId })
    expect(reserved()).toEqual([])
    home.run(home.alex, 'undo', { mutationId: removal.id })
    expect(reserved()).toEqual([{ lenderId: home.lenderId, cents: 500 }])
  })
})

function addRow(home: Home, month: string, row: Partial<typeof schema.budgetRow.$inferInsert> & Pick<typeof schema.budgetRow.$inferInsert, 'kind' | 'cents'>) {
  home.db.insert(schema.budgetRow).values({ householdId: home.householdId, id: randomUUID(), month, half: 1, name: row.kind, day: 2, position: 0, ...row }).run()
}

const rowsIn = (home: Home, month: string) => planOf(home, month).plan!.rows.map((r) => ({ kind: r.kind, name: r.name, day: r.day, cents: r.cents, increaseCents: r.increaseCents, isToReview: r.isToReview }))

describe('starting a month', () => {
  it('copies the last plan and starts its reviews fresh', () => {
    const home = testHousehold()
    startedMonth(home, '2027-01')
    home.db.update(schema.budgetMonth).set({ split: { savings: 4000, travel: 1000, debt: 5000 }, debtSplit: [{ lenderId: home.lenderId, weight: 1 }], advanceCardId: home.cardId, overageReductionCents: 17_00, investmentCents: 50_00, goalCents: 500_00 }).run()
    addRow(home, '2027-01', { kind: 'income', name: 'Pay', cents: 3000_00, increaseCents: 200_00 })
    addRow(home, '2027-01', { kind: 'bill', name: 'Phone', cents: 60_00, day: 31, half: 2, isReviewedMonthly: true })
    addRow(home, '2027-01', { kind: 'bill', name: 'Rent', cents: 1500_00, day: 1 })
    addRow(home, '2027-01', { kind: 'correction', name: 'Bank fee', cents: -5_00 })
    addRow(home, '2027-01', { kind: 'return', name: 'From savings', cents: 100_00 })
    home.run(home.alex, 'startMonth', { month: '2027-02' })
    expect(planOf(home, '2027-02').plan).toMatchObject({ split: { savings: 4000, travel: 1000, debt: 5000 }, debtSplit: [{ lenderId: home.lenderId, weight: 1 }], advanceCardId: home.cardId, overageReductionCents: 0, investmentCents: 50_00, goalCents: 500_00, rowsToReview: 1 })
    expect(rowsIn(home, '2027-02')).toEqual([
      { kind: 'income', name: 'Pay', day: 2, cents: 3000_00, increaseCents: 200_00, isToReview: false },
      { kind: 'bill', name: 'Rent', day: 1, cents: 1500_00, increaseCents: 0, isToReview: false },
      { kind: 'bill', name: 'Phone', day: 28, cents: 60_00, increaseCents: 0, isToReview: true },
    ].sort((a, b) => a.day - b.day))
  })

  it('starts January with usual pay', () => {
    const home = testHousehold()
    startedMonth(home, '2026-12')
    addRow(home, '2026-12', { kind: 'income', name: 'Pay', cents: 3000_00, increaseCents: 200_00 })
    home.run(home.alex, 'startMonth', { month: '2027-01' })
    expect(rowsIn(home, '2027-01')).toMatchObject([{ cents: 3000_00, increaseCents: 0 }])
  })

  it('starts the first month empty, with openings to type', () => {
    const home = testHousehold()
    home.run(home.alex, 'startMonth', { month: '2027-01' })
    expect(planOf(home, '2027-01').plan).toMatchObject({ rows: [], openings: { general: null, investment: null, travel: null }, split: { savings: 10000, travel: 0, debt: 0 } })
  })

  it('leaves the first plan alone when started twice', () => {
    const home = testHousehold()
    home.run(home.alex, 'startMonth', { month: '2027-01' })
    home.db.update(schema.budgetMonth).set({ goalCents: 300_00 }).run()
    home.run(home.sam, 'startMonth', { month: '2027-01' })
    expect(planOf(home, '2027-01').plan).toMatchObject({ goalCents: 300_00, startedBy: home.alex.userId })
  })

  it('keeps its openings and limits when the month before is edited later', () => {
    const home = testHousehold()
    home.run(home.alex, 'setBudgets', { fromPeriod: '2027-01-1', amounts: [{ categoryId: home.groceries, cents: 300_00 }] })
    startedMonth(home, '2027-01')
    home.db.update(schema.budgetMonth).set({ openings: { general: 1000_00, investment: 0, travel: 0 } }).run()
    addRow(home, '2027-01', { kind: 'saving', name: 'Savings', cents: 200_00 })
    home.run(home.alex, 'startMonth', { month: '2027-02' })
    addRow(home, '2027-01', { kind: 'saving', name: 'More savings', cents: 50_00 })
    home.run(home.alex, 'setBudgets', { fromPeriod: '2027-01-1', amounts: [{ categoryId: home.groceries, cents: 400_00 }] })
    expect(planOf(home, '2027-02').plan!.openings).toEqual({ general: 1200_00, investment: 0, travel: 0 })
    expect(read(home.db, home.alex, 'budget', { period: '2027-02-1' }, home.now).categories[0]).toMatchObject({ limitCents: 300_00 })
    expect(read(home.db, home.alex, 'budget', { period: '2027-01-2' }, home.now).categories[0]).toMatchObject({ limitCents: 400_00 + 400_00 })
  })

  it('counts receipts already in the month at once', () => {
    const home = testHousehold()
    home.confirm(home.addReceipt({ boughtOn: '2027-01-05', lines: [{ name: 'Milk', cents: 500 }] }))
    home.run(home.alex, 'startMonth', { month: '2027-01' })
    expect(planOf(home, '2027-01').forecast!.reserves).toEqual([{ lenderId: home.lenderId, cents: 500 }])
  })

  it('is refused to an agent', () => {
    const home = testHousehold()
    expect(home.tryRun({ ...home.alex, agentId: 'chat' }, 'startMonth', { month: '2027-01' })).toMatchObject({ ok: false, code: 'not-allowed' })
  })
})
