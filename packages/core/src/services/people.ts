import { createHash, randomInt, randomUUID } from 'node:crypto'
import { schema, type Database } from '@planner/database'
import { and, eq, gt, isNull, ne } from 'drizzle-orm'
import { z } from 'zod'
import { RuleError, type Actor, type Change, type Reader } from './change'
import { id, name } from './inputs'
import { mutation } from './runner'

const { household, member, invite, user, session, passkey, oauthConsent, oauthAccessToken, oauthRefreshToken, budgetCategory, budgetAmount, paymentCard } = schema

const INVITE_MS = 10 * 60_000
/** No 0, O, 1, I or L, so a code is easy to read out loud. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

const hashCode = (code: string) => createHash('sha256').update(cleanCode(code)).digest('hex')
export const cleanCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '')

function makeInvite(db: Reader, values: { householdId: string; kind: 'person' | 'phone'; userId?: string; createdBy: string | null }, now: number, lastsMs = INVITE_MS) {
  const code = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
  db.insert(invite).values({ ...values, id: randomUUID(), codeHash: hashCode(code), expiresAt: now + lastsMs }).run()
  return { code: `${code.slice(0, 4)} ${code.slice(4)}`, expiresAt: now + lastsMs }
}

/** Creates the first household and the code its first person joins with. Only the install command calls this. */
export function createHousehold(db: Database, input: { name: string; timeZone: string }, now = Date.now()) {
  return db.transaction((tx) => {
    if (tx.select().from(household).get()) throw new RuleError('exists', 'This app already has a household.')
    const householdId = randomUUID()
    tx.insert(household)
      .values({
        id: householdId,
        name: input.name,
        timeZone: input.timeZone,
        secondPeriodDay: 15,
        dinnersPerWeek: { Protein: 2, 'Vegetarian protein': 1, Vegetarian: 2, Carb: 2 },
        gymDays: [],
        favouriteSources: [],
        agentAccess: { dinners: true, shopping: true, receipts: true, pantry: true, settings: false },
        createdAt: now,
      })
      .run()
    const groceries = randomUUID()
    tx.insert(budgetCategory).values({ householdId, id: groceries, name: 'Groceries', position: 0, isFood: true }).run()
    tx.insert(budgetAmount).values({ householdId, id: randomUUID(), categoryId: groceries, fromPeriod: '2000-01-1', cents: null }).run()
    tx.insert(paymentCard).values({ householdId, id: randomUUID(), name: 'Card', isUsual: true, position: 0 }).run()
    return { householdId, ...makeInvite(tx, { householdId, kind: 'person', createdBy: null }, now, 24 * 60 * 60_000) }
  })
}

/** A new code for an existing person, for the last resort when nobody can sign in. */
export function makePhoneCode(db: Database, email: string, now = Date.now(), lastsMs = INVITE_MS) {
  const found = db.select({ userId: user.id, householdId: member.householdId }).from(user).innerJoin(member, eq(member.userId, user.id)).where(and(eq(user.email, email.trim().toLowerCase()), isNull(member.removedAt))).get()
  if (!found) throw new RuleError('not-found', 'Nobody in the household uses that email.')
  return makeInvite(db, { ...found, kind: 'phone', createdBy: null }, now, lastsMs)
}

export function findInvite(db: Reader, code: string, now = Date.now()) {
  const found = db.select().from(invite).where(and(eq(invite.codeHash, hashCode(code)), isNull(invite.usedAt), gt(invite.expiresAt, now))).get()
  if (!found) return null
  const person = found.userId ? db.select({ name: member.name }).from(member).where(and(eq(member.userId, found.userId), isNull(member.removedAt))).get() : undefined
  if (found.kind === 'phone' && !person) return null
  return { ...found, personName: person?.name ?? null }
}

/** Uses up a code. Only one request can win, because it only changes a code that is still unused. */
function takeInvite(db: Reader, code: string, now: number) {
  const found = findInvite(db, code, now)
  const isTaken = found && db.update(invite).set({ usedAt: now }).where(and(eq(invite.codeHash, found.codeHash), isNull(invite.usedAt))).run().changes === 1
  if (!isTaken) throw new RuleError('bad-code', 'That code has expired or was already used.')
  return found
}

/** Adds a new person, or finds the person a new-phone code belongs to. Runs only after their passkey is checked. */
export function redeemInvite(db: Database, code: string, person: { userId: string; name: string; email: string } | null, now = Date.now()): string {
  return db.transaction(
    (tx) => {
      const found = takeInvite(tx, code, now)
      if (found.kind === 'phone') return found.userId!
      if (!person) throw new RuleError('bad-input', 'Add your name and email.')
      const email = person.email.trim().toLowerCase()
      if (tx.select().from(user).where(eq(user.email, email)).get()) throw new RuleError('email-used', 'Someone here already uses that email.')
      // The household's invite vouches for the email. Unverified, the first emailed link would sign out their other phones.
      tx.insert(user).values({ id: person.userId, name: person.name, email, emailVerified: true, updatedAt: new Date(now) }).run()
      const others = tx.select().from(member).where(eq(member.householdId, found.householdId)).all()
      tx.insert(member).values({ householdId: found.householdId, id: randomUUID(), userId: person.userId, name: person.name, position: others.length, joinedAt: now }).run()
      tx.update(household).set({ rev: (tx.select().from(household).where(eq(household.id, found.householdId)).get()?.rev ?? 0) + 1 }).where(eq(household.id, found.householdId)).run()
      return person.userId
    },
    { behavior: 'immediate' },
  )
}

/** The household a signed-in person belongs to. Nothing a request says can change it. */
export function actorFor(db: Reader, userId: string, agentId?: string): Actor | null {
  const found = db.select().from(member).where(and(eq(member.userId, userId), isNull(member.removedAt))).get()
  return found ? { householdId: found.householdId, userId, memberId: found.id, ...(agentId && { agentId }) } : null
}

/** True only for a membership that existed and has ended. A phone holding its id then clears what it saved. */
export function isMembershipRemoved(db: Reader, memberId: string): boolean {
  const found = db.select({ removedAt: member.removedAt }).from(member).where(eq(member.id, memberId)).get()
  return found !== undefined && found.removedAt !== null
}

export function isAgentConnected(db: Reader, userId: string, clientId: string): boolean {
  return db.select({ id: oauthConsent.id }).from(oauthConsent).where(and(eq(oauthConsent.userId, userId), eq(oauthConsent.clientId, clientId))).get() !== undefined
}

function needMember(change: Change, memberId: string) {
  const found = change.need('member', memberId)
  if (found.removedAt !== null) throw new RuleError('not-found', 'That person was already removed.')
  return found
}

function disconnect(db: Reader, now: number, userId: string, clientId?: string) {
  for (const t of [oauthAccessToken, oauthRefreshToken, oauthConsent]) {
    db.delete(t).where(clientId ? and(eq(t.userId, userId), eq(t.clientId, clientId)) : eq(t.userId, userId)).run()
  }
  const grant = schema.agentBudgetGrant
  db.update(grant).set({ removedAt: now }).where(and(clientId ? and(eq(grant.userId, userId), eq(grant.clientId, clientId)) : eq(grant.userId, userId), isNull(grant.removedAt))).run()
}

export const peopleMutations = {
  createInvite: mutation({
    area: 'people',
    isSecret: true,
    input: z.object({}),
    run: (change) => makeInvite(change.db, { householdId: change.householdId, kind: 'person', createdBy: change.actor.userId }, change.now),
  }),

  createPhoneCode: mutation({
    area: 'people',
    isSecret: true,
    input: z.object({ memberId: id }),
    run: (change, { memberId }) => makeInvite(change.db, { householdId: change.householdId, kind: 'phone', userId: needMember(change, memberId).userId, createdBy: change.actor.userId }, change.now),
  }),

  setMyName: mutation({
    area: 'people',
    input: z.object({ name }),
    run(change, input) {
      change.update('member', change.actor.memberId, { name: input.name })
      change.db.update(user).set({ name: input.name }).where(eq(user.id, change.actor.userId)).run()
    },
  }),

  signOutDevice: mutation({
    area: 'people',
    input: z.object({ memberId: id, sessionId: z.string().max(200) }),
    run(change, { memberId, sessionId }) {
      const found = needMember(change, memberId)
      change.db.delete(session).where(and(eq(session.id, sessionId), eq(session.userId, found.userId))).run()
    },
  }),

  /** Signs out their phones and disconnects their agents. Everything they did stays in the history. */
  removeMember: mutation({
    area: 'people',
    input: z.object({ memberId: id }),
    run(change, { memberId }) {
      const { db, householdId } = change
      const found = needMember(change, memberId)
      const others = db.select().from(member).where(and(eq(member.householdId, householdId), isNull(member.removedAt), ne(member.id, memberId))).all()
      if (others.length === 0) throw new RuleError('last-person', 'The last person in a household cannot be removed.')
      change.update('member', memberId, { removedAt: change.now })
      db.delete(session).where(eq(session.userId, found.userId)).run()
      db.delete(passkey).where(eq(passkey.userId, found.userId)).run()
      disconnect(db, change.now, found.userId)
      db.update(invite).set({ usedAt: change.now }).where(and(eq(invite.householdId, householdId), eq(invite.userId, found.userId), isNull(invite.usedAt))).run()
      // Frees the email, so the same person can be invited again as a new member.
      db.update(user).set({ email: `removed-${found.userId}@invalid` }).where(eq(user.id, found.userId)).run()
    },
  }),

  disconnectAgent: mutation({
    area: 'people',
    input: z.object({ userId: z.string().max(200), clientId: z.string().max(2000) }),
    run(change, { userId, clientId }) {
      const isMember = change.db.select().from(member).where(and(eq(member.householdId, change.householdId), eq(member.userId, userId))).get()
      if (!isMember) throw new RuleError('not-found', 'That agent is not connected.')
      disconnect(change.db, change.now, userId, clientId)
    },
  }),
}
