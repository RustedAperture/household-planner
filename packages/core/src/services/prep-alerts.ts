import { schema, type Database } from '@planner/database'
import { and, eq, gte, inArray, isNull } from 'drizzle-orm'
import { addDays, clockText, dayIn, instantAt, prepSendAt, weekday, type Day } from '../domain'
import type { Actor, Reader } from './change'
import { plannedBetween } from './dinners'
import { recipeRows, recipesToCook } from './recipes'

const { household, member, prepAlert, pushPhone } = schema

const WINDOW = 60 * 60_000
const DAYS_AHEAD = 4
const NIGHT_START = 20 * 60

export interface PushPhone {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

export interface PrepAlert {
  householdId: string
  plannedId: string
  day: Day
  recipeIds: string[]
  sendAt: number
  title: 'Prep ahead'
  body: string
  url: string
}

const namesText = (names: readonly string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** Worded by when it is sent, so a long prep moved to the evening before never reads as today. */
function bodyOf(names: string, dinner: string, day: Day, sendAt: number, home: { timeZone: string; dinnerTime: number }): string {
  const time = clockText(home.dinnerTime)
  if (dayIn(home.timeZone, sendAt) === day) return `Start ${names} now for ${dinner} at ${time}.`
  if (sendAt === instantAt(home.timeZone, addDays(day, -1), NIGHT_START)) return `Start ${names} tonight for tomorrow’s ${dinner}.`
  return `Start ${names} now for ${dinner} on ${weekday(day)} at ${time}.`
}

/** Alerts whose send time is within the last hour and that have not been recorded yet. */
export function dueAlerts(db: Reader, now: number): PrepAlert[] {
  const alerts: PrepAlert[] = []
  for (const home of db.select().from(household).all()) {
    const today = dayIn(home.timeZone, now)
    const last = addDays(today, DAYS_AHEAD)
    const recipes = recipesToCook(db, home.id, today, last)
    const library = recipeRows(db, home.id)
    const done = new Set(db.select().from(prepAlert).where(and(eq(prepAlert.householdId, home.id), gte(prepAlert.day, today))).all().map((a) => `${a.day}|${a.recipeId}|${a.sendAt}`))
    for (const { planned, dinner } of plannedBetween(db, home.id, today, last)) {
      if (!dinner) continue
      const groups = new Map<number, { recipeId: string; name: string }[]>()
      for (const { recipeId, name, fromBatch } of recipes.get(planned.id) ?? []) {
        const prep = library.get(recipeId)?.prepAhead
        if (!prep || fromBatch >= planned.servings) continue
        const sendAt = prepSendAt(prep, planned.day, home.dinnerTime, home.timeZone)
        if (sendAt > now || now - sendAt > WINDOW || done.has(`${planned.day}|${recipeId}|${sendAt}`)) continue
        groups.set(sendAt, [...(groups.get(sendAt) ?? []), { recipeId, name }])
      }
      for (const [sendAt, due] of groups) {
        const names = namesText(due.map((r) => r.name))
        alerts.push({
          householdId: home.id,
          plannedId: planned.id,
          day: planned.day,
          recipeIds: due.map((r) => r.recipeId),
          sendAt,
          title: 'Prep ahead',
          body: bodyOf(names, dinner.name, planned.day, sendAt, home),
          url: `/dinner?planned=${planned.id}`,
        })
      }
    }
  }
  return alerts
}

/**
 * Records each due alert, then pushes it to every phone of the household's live members.
 * Recording comes first, so a crash while pushing never sends an alert twice.
 */
export async function sendPrepAlerts(
  db: Database,
  now: number,
  push: (phone: PushPhone, payload: string) => Promise<'sent' | 'gone' | 'failed'>,
): Promise<number> {
  const alerts = dueAlerts(db, now)
  // Every alert is recorded before the first push, so an overlapping run finds them all done.
  for (const alert of alerts) {
    db.insert(prepAlert).values(alert.recipeIds.map((recipeId) => ({ householdId: alert.householdId, day: alert.day, recipeId, sendAt: alert.sendAt, sentAt: now }))).onConflictDoNothing().run()
  }
  for (const alert of alerts) {
    const members = db.select({ id: member.id }).from(member).where(and(eq(member.householdId, alert.householdId), isNull(member.removedAt))).all()
    const phones = db.select().from(pushPhone).where(and(eq(pushPhone.householdId, alert.householdId), inArray(pushPhone.memberId, members.map((m) => m.id)))).all()
    const payload = JSON.stringify({ title: alert.title, body: alert.body, url: alert.url })
    for (const phone of phones) {
      const result = await push(phone, payload).catch((): 'failed' => 'failed')
      if (result === 'gone') db.delete(pushPhone).where(and(eq(pushPhone.householdId, phone.householdId), eq(pushPhone.id, phone.id))).run()
    }
  }
  return alerts.length
}

/** Saves a phone's push address for this person, or moves it to them if another person had it. */
export function savePushPhone(db: Database, actor: Actor, phone: { endpoint: string; p256dh: string; auth: string }, now: number): void {
  db.transaction((tx) => {
    tx.delete(pushPhone).where(eq(pushPhone.endpoint, phone.endpoint)).run()
    tx.insert(pushPhone).values({ householdId: actor.householdId, id: crypto.randomUUID(), memberId: actor.memberId, ...phone, createdAt: now }).run()
  })
}

export function removePushPhone(db: Database, actor: Actor, endpoint: string): void {
  db.delete(pushPhone).where(and(eq(pushPhone.endpoint, endpoint), eq(pushPhone.memberId, actor.memberId))).run()
}

export function pushPhoneOf(db: Reader, actor: Actor, endpoint: string): PushPhone | null {
  const found = db.select().from(pushPhone).where(and(eq(pushPhone.endpoint, endpoint), eq(pushPhone.memberId, actor.memberId))).get()
  return found ? { id: found.id, endpoint: found.endpoint, p256dh: found.p256dh, auth: found.auth } : null
}
