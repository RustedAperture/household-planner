import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { desc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { hasBudgetGrant, read, type RuleError } from '../index'
import { testHousehold } from './household.testing'

type Home = ReturnType<typeof testHousehold>

/** A chat connection the person approved, as the sign-in flow leaves it. */
function connect(home: Home, actor = home.alex) {
  const clientId = `chat-${randomUUID()}`
  home.db.insert(schema.oauthClient).values({ id: randomUUID(), clientId, redirectUris: [] } as never).run()
  home.db.insert(schema.oauthConsent).values({ id: randomUUID(), clientId, userId: actor.userId, scopes: [], createdAt: new Date(home.now), updatedAt: new Date(home.now) }).run()
  return { ...actor, agentId: clientId }
}

describe('full budget access for a chat', () => {
  it('starts without it, also for connections made before', () => {
    const home = testHousehold()
    const chat = connect(home)
    expect(hasBudgetGrant(home.db, chat)).toBe(false)
    expect(read(home.db, home.alex, 'agents', {}, home.now)).toMatchObject([{ clientId: chat.agentId, hasBudgetAccess: false }])
  })

  it('is given to one connection only, by its own person', () => {
    const home = testHousehold()
    const [chat, other] = [connect(home), connect(home)]
    expect(home.tryRun(home.sam, 'setAgentBudgetAccess', { userId: home.alex.userId, clientId: chat.agentId, isGranted: true })).toMatchObject({ ok: false, code: 'not-yours' })
    home.run(home.alex, 'setAgentBudgetAccess', { userId: home.alex.userId, clientId: chat.agentId, isGranted: true })
    expect([hasBudgetGrant(home.db, chat), hasBudgetGrant(home.db, other)]).toEqual([true, false])
    home.run(home.sam, 'setAgentBudgetAccess', { userId: home.alex.userId, clientId: chat.agentId, isGranted: false })
    expect(hasBudgetGrant(home.db, chat)).toBe(false)
  })

  it('ends when the connection is disconnected', () => {
    const home = testHousehold()
    const chat = connect(home)
    home.run(home.alex, 'setAgentBudgetAccess', { userId: home.alex.userId, clientId: chat.agentId, isGranted: true })
    home.run(home.alex, 'disconnectAgent', { userId: home.alex.userId, clientId: chat.agentId })
    connect(home)
    expect(hasBudgetGrant(home.db, chat)).toBe(false)
  })

  it('cannot be turned back on by the other person through an old value', () => {
    const home = testHousehold()
    const chat = connect(home)
    const input = { userId: home.alex.userId, clientId: chat.agentId }
    home.run(home.alex, 'setAgentBudgetAccess', { ...input, isGranted: true })
    home.run(home.alex, 'setAgentBudgetAccess', { ...input, isGranted: false })
    const { seq } = home.db.select().from(schema.changeLog).where(eq(schema.changeLog.entity, 'agentBudgetGrant')).orderBy(desc(schema.changeLog.seq)).get()!
    expect(home.tryRun(home.sam, 'restoreValue', { seq })).toMatchObject({ ok: false, code: 'nothing-to-undo' })
    expect(hasBudgetGrant(home.db, chat)).toBe(false)
  })

  it('can never be given by the chat itself', () => {
    const home = testHousehold()
    const chat = connect(home)
    expect(home.tryRun(chat, 'setAgentBudgetAccess', { userId: home.alex.userId, clientId: chat.agentId, isGranted: true })).toMatchObject({ ok: false, code: 'not-allowed' })
  })
})

describe('what a chat without full budget access sees', () => {
  it('keeps the Home money summary from a chat without full budget access', () => {
    const home = testHousehold()
    const chat = connect(home)
    home.run(home.alex, 'startMonth', { month: read(home.db, home.alex, 'budgetPlan', {}, home.now).month })
    expect(read(home.db, chat, 'home', {}, home.now).money).toBeNull()
    home.run(home.alex, 'setAgentBudgetAccess', { userId: home.alex.userId, clientId: chat.agentId, isGranted: true })
    expect(read(home.db, chat, 'home', {}, home.now).money).not.toBeNull()
  })

  it('gets a receipt as it was before the money plan, and no plan at all', () => {
    const home = testHousehold()
    const chat = connect(home)
    const receiptId = home.addReceipt({ lines: [{ name: 'Milk', cents: 500 }] })
    home.run(home.alex, 'startMonth', { month: '2026-12' })
    const receipt = read(home.db, chat, 'receipt', { receiptId }, home.now)
    expect(receipt).not.toHaveProperty('unpaidAfterMonthCents')
    expect(receipt.cards).toEqual([{ id: home.cardId, name: expect.any(String) }])
    expect(() => read(home.db, chat, 'budgetPlan', {}, home.now)).toThrow('Full budget access')
    expect(() => read(home.db, chat, 'budgetPreview', { month: '2026-12' }, home.now)).toThrow('Full budget access')

    home.run(home.alex, 'setAgentBudgetAccess', { userId: home.alex.userId, clientId: chat.agentId, isGranted: true })
    expect(read(home.db, chat, 'receipt', { receiptId }, home.now)).toMatchObject({ unpaidAfterMonthCents: 0, cards: [{ id: home.cardId, kind: 'credit' }] })
    expect(read(home.db, chat, 'budgetPlan', {}, home.now).month).toBe('2026-12')
  })
})


function january() {
  const home = testHousehold()
  home.run(home.alex, 'startMonth', { month: '2027-01' })
  const version = read(home.db, home.alex, 'budgetPlan', { month: '2027-01' }, home.now).plan!.version
  const rowId = randomUUID()
  home.run(home.alex, 'saveBudgetRow', { month: '2027-01', version, rowId, half: 1, kind: 'income', name: 'Pay', day: 1, cents: 1000_00, increaseCents: 50_00 })
  return { home, version: version + 1, rowId }
}

const preview = (home: Home, input: Record<string, unknown>) => read(home.db, home.alex, 'budgetPreview', { month: '2027-01', ...input }, home.now)
const refusalOf = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    return (error as RuleError).code
  }
}

describe('previewing a budget change', () => {
  it('previews the saved target instead of the fallback shares', () => {
    const { home, version } = january()
    home.run(home.alex, 'saveMonthPlan', { month: '2027-01', version, goalCents: 1050_00 })
    const shown = preview(home, {
      split: { savings: 9500, travel: 500, debt: 0, targetPercent: 80 },
      debtSplit: [{ lenderId: home.lenderId, weight: 10000 }],
    })
    expect(shown.changes[0]?.after).toBe('Maintain 80% of goal, 5% travel')
    expect(shown.totals).toMatchObject({ savings: { after: 840_00 }, travel: { after: 52_50 } })
  })

  it('shows old and new values and totals, and changes nothing', () => {
    const { home, rowId } = january()
    const before = read(home.db, home.alex, 'budgetPlan', { month: '2027-01' }, home.now)
    const shown = preview(home, { rows: [{ rowId, cents: 1200_00 }], split: { savings: 5000, travel: 5000, debt: 0 } })
    expect(shown.changes).toEqual([
      { what: 'Pay', before: { cents: 1000_00 }, after: { cents: 1200_00 } },
      { what: 'Savings, travel and debt', before: '100% / 0% / 0%', after: '50% / 50% / 0%' },
    ])
    expect(shown.totals).toMatchObject({ savings: { before: 1050_00, after: 625_00 }, travel: { before: 0, after: 625_00 } })
    expect(read(home.db, home.alex, 'budgetPlan', { month: '2027-01' }, home.now)).toEqual(before)
  })

  it('shows every field that changes, as saving would leave it', () => {
    const { home, rowId } = january()
    expect(preview(home, { rows: [{ rowId, half: 2, kind: 'bill', day: 20 }] }).changes).toEqual([
      { what: 'Pay', before: { half: 1, kind: 'income', day: 1, increaseCents: 50_00 }, after: { half: 2, kind: 'bill', day: 20, increaseCents: 0 } },
    ])
  })

  it.each([
    ['a new bill below zero', 'bad-input', (_rowId: string, _lenderId: string) => ({ rows: [{ half: 1, kind: 'bill', name: 'Phone', day: 3, cents: -60_00 }] })],
    ['an edited line below zero', 'bad-input', (rowId: string, _lenderId: string) => ({ rows: [{ rowId, cents: -1_00 }] })],
    ['a split over 100%', 'bad-split', (_rowId: string, _lenderId: string) => ({ split: { savings: 6000, travel: 3000, debt: 2000 } })],
    ['lenders under 100%', 'bad-split', (_rowId: string, lenderId: string) => ({ split: { savings: 5000, travel: 0, debt: 5000 }, debtSplit: [{ lenderId, weight: 9000 }] })],
    ['a lender the household does not have', 'bad-split', (_rowId: string, _lenderId: string) => ({ split: { savings: 5000, travel: 0, debt: 5000 }, debtSplit: [{ lenderId: randomUUID(), weight: 10000 }] })],
  ] as const)('refuses %s, as saving would', (_, code, input) => {
    const { home, rowId } = january()
    expect(refusalOf(() => preview(home, input(rowId, home.lenderId)))).toBe(code)
  })

  it('refuses to change money back from savings, which can only be removed', () => {
    const { home, version } = january()
    const returned = randomUUID()
    home.run(home.alex, 'returnFromSavings', { month: '2027-01', version, rowId: returned, half: 1, day: 10, cents: 20_00 })
    expect(refusalOf(() => preview(home, { rows: [{ rowId: returned, cents: 30_00 }] }))).toBe('bad-input')
    expect(preview(home, { rows: [{ rowId: returned, isRemoved: true }] }).changes).toMatchObject([{ what: 'Back from savings', after: null }])
  })
})
