import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { actorFor, findInvite, isMembershipRemoved, read, redeemInvite, RemovedError, RuleError, type MutationInputs, type MutationName } from '../index'
import { MINUTE, NOON, testHousehold } from './household.testing'

type Home = ReturnType<typeof testHousehold>
const agentOf = (home: Home) => ({ ...home.alex, agentId: 'some-agent' })

describe('invites', () => {
  it('work once, for ten minutes, however the code is typed', () => {
    const home = testHousehold()
    const { code } = home.run(home.alex, 'createInvite', {}).value
    expect(findInvite(home.db, code.toLowerCase().replace(' ', '-'), NOON + 9 * MINUTE)).not.toBeNull()
    expect(findInvite(home.db, code, NOON + 10 * MINUTE)).toBeNull()
    home.join(code, 'Robin')
    expect(() => home.join(code, 'Jo')).toThrow(RuleError)
  })

  it('never save the code itself', () => {
    const home = testHousehold()
    const { id, value } = home.run(home.alex, 'createInvite', {})
    const saved = home.db.select().from(schema.mutationLog).where(eq(schema.mutationLog.id, id)).get()
    expect(JSON.stringify(saved)).not.toContain(value.code)
  })

  it('a new-phone code signs in the same person', () => {
    const home = testHousehold()
    const { code } = home.run(home.alex, 'createPhoneCode', { memberId: home.sam.memberId }).value
    expect(redeemInvite(home.db, code, null, NOON)).toBe(home.sam.userId)
  })
})

describe('removing a person', () => {
  it('ends their access, keeps their history, and frees their email', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    home.addItem(tripId, 'Milk', {}, home.sam)
    home.run(home.alex, 'removeMember', { memberId: home.sam.memberId })
    expect(actorFor(home.db, home.sam.userId)).toBeNull()
    expect(isMembershipRemoved(home.db, home.sam.memberId)).toBe(true)
    expect(() => home.tryRun(home.sam, 'addItem', { tripId, itemId: randomUUID(), name: 'Gum' })).toThrow(RemovedError)
    expect(home.shopping(tripId).items.map((i) => i.name)).toEqual(['Milk'])
    const again = home.join(home.run(home.alex, 'createInvite', {}).value.code, 'Sam')
    expect(again.memberId).not.toBe(home.sam.memberId)
  })

  it('is refused for the last person', () => {
    const home = testHousehold()
    home.run(home.alex, 'removeMember', { memberId: home.sam.memberId })
    expect(home.tryRun(home.alex, 'removeMember', { memberId: home.alex.memberId })).toMatchObject({ ok: false, code: 'last-person' })
  })
})

describe('agents', () => {
  const attempts: [MutationName, (home: Home) => MutationInputs[MutationName]][] = [
    ['createInvite', () => ({})],
    ['removeMember', (home) => ({ memberId: home.sam.memberId })],
    ['setAgentAccess', () => ({ access: { dinners: true, shopping: true, receipts: true, pantry: true, settings: true } })],
    ['setHouseholdName', () => ({ name: 'Mine now' })],
    ['disconnectAgent', (home) => ({ userId: home.alex.userId, clientId: 'x' })],
  ]
  it.each(attempts)('cannot run %s', (name, input) => {
    const home = testHousehold()
    expect(home.tryRun(agentOf(home), name, input(home) as never)).toMatchObject({ ok: false, code: 'not-allowed' })
  })

  it('lose an area at once when the household turns it off', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const add = () => home.tryRun(agentOf(home), 'addItem', { tripId, itemId: randomUUID(), name: 'Milk' })
    expect(add().ok).toBe(true)
    home.run(home.alex, 'setAgentAccess', { access: { dinners: true, shopping: false, receipts: true, pantry: true, settings: false } })
    expect(add()).toMatchObject({ ok: false, code: 'not-allowed' })
  })

  it('can draft a receipt but not confirm it', () => {
    const home = testHousehold()
    const receiptId = randomUUID()
    const input = { receiptId, store: 'Corner Market', boughtOn: '2026-12-12', totalCents: 500, lines: [{ name: 'Milk', cents: 500 }] }
    expect(home.tryRun(agentOf(home), 'saveReceipt', input).ok).toBe(true)
    expect(home.tryRun(agentOf(home), 'confirmReceipt', { receiptId, version: 1 })).toMatchObject({ ok: false, code: 'not-allowed' })
  })
})

describe('another household', () => {
  it('cannot be read or changed, or linked to', () => {
    const home = testHousehold()
    const tripId = home.addTrip()
    const { household, user, member } = schema
    const mine = home.db.select().from(household).get()!
    home.db.insert(household).values({ ...mine, id: 'other', name: 'Other' }).run()
    home.db.insert(user).values({ id: 'other-user', name: 'Pat', email: 'pat@example.com', updatedAt: new Date() }).run()
    home.db.insert(member).values({ householdId: 'other', id: 'other-member', userId: 'other-user', name: 'Pat', position: 0, joinedAt: 0 }).run()
    const pat = actorFor(home.db, 'other-user')!
    expect(() => read(home.db, pat, 'shopping', { tripId }, NOON)).toThrow(RuleError)
    expect(home.tryRun(pat, 'addItem', { tripId, itemId: randomUUID(), name: 'Milk' })).toMatchObject({ ok: false, code: 'not-found' })
    const theirTrip = randomUUID()
    home.run(pat, 'createTrip', { tripId: theirTrip, shopOn: '2026-12-12', firstDinner: '2026-12-13', lastDinner: '2026-12-26' })
    home.run(home.alex, 'saveStore', { storeId: 'a0000000-0000-4000-8000-000000000000', name: 'Corner Market' })
    expect(home.tryRun(pat, 'addItem', { tripId: theirTrip, itemId: randomUUID(), name: 'Milk', storeId: 'a0000000-0000-4000-8000-000000000000' })).toMatchObject({ ok: false, code: 'not-found' })
  })
})
