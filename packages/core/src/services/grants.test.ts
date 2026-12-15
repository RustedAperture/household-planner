import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { describe, expect, it } from 'vitest'
import { hasBudgetGrant, read } from '../index'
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

  it('can never be given by the chat itself', () => {
    const home = testHousehold()
    const chat = connect(home)
    expect(home.tryRun(chat, 'setAgentBudgetAccess', { userId: home.alex.userId, clientId: chat.agentId, isGranted: true })).toMatchObject({ ok: false, code: 'not-allowed' })
  })
})

describe('previewing a budget change', () => {
  it('shows old and new values and totals, and changes nothing', () => {
    const home = testHousehold()
    home.run(home.alex, 'startMonth', { month: '2027-01' })
    const version = read(home.db, home.alex, 'budgetPlan', { month: '2027-01' }, home.now).plan!.version
    const rowId = randomUUID()
    home.run(home.alex, 'saveBudgetRow', { month: '2027-01', version, rowId, half: 1, kind: 'income', name: 'Pay', day: 1, cents: 1000_00 })
    const before = read(home.db, home.alex, 'budgetPlan', { month: '2027-01' }, home.now)
    const preview = read(home.db, home.alex, 'budgetPreview', { month: '2027-01', rows: [{ rowId, cents: 1200_00 }], split: { savings: 5000, travel: 5000, debt: 0 } }, home.now)
    expect(preview.changes).toEqual([
      { what: 'Pay', before: 1000_00, after: 1200_00 },
      { what: 'Savings, travel and debt', before: '100% / 0% / 0%', after: '50% / 50% / 0%' },
    ])
    expect(preview.totals).toMatchObject({ savings: { before: 1000_00, after: 600_00 }, travel: { before: 0, after: 600_00 } })
    expect(read(home.db, home.alex, 'budgetPlan', { month: '2027-01' }, home.now)).toEqual(before)
  })
})
