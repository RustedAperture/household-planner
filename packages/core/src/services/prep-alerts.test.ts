import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { describe, expect, it } from 'vitest'
import { instantAt } from '../domain'
import { MINUTE, testHousehold } from './household.testing'
import { dueAlerts, pushPhoneOf, removePushPhone, savePushPhone, sendPrepAlerts, type PushPhone } from './prep-alerts'

type Home = ReturnType<typeof testHousehold>
type Prep = { kind: 'overnight' } | { kind: 'hours'; hours: number } | null

const ZONE = 'America/Toronto'
const DINNER_DAY = '2026-12-03'
const TODAY = '2026-12-01'
const at = (day: string, hours: number, minutes = 0) => instantAt(ZONE, day, hours * 60 + minutes)
const OVERNIGHT: Prep = { kind: 'overnight' }
const FOUR_HOURS: Prep = { kind: 'hours', hours: 4 }

function addRecipe(home: Home, name: string, prepAhead: Prep, servings = 2) {
  const recipeId = randomUUID()
  home.run(home.alex, 'addRecipe', { recipeId, name, servings, recipe: { ingredients: [{ food: name }], steps: [] }, prepAhead })
  return recipeId
}

function planDinner(home: Home, name: string, recipeIds: string[], day = DINNER_DAY, servings = 2) {
  const dinnerId = randomUUID()
  home.run(home.alex, 'addDinner', { dinnerId, name, type: 'Carb', servings, recipes: recipeIds.map((recipeId, i) => ({ label: `Part ${i + 1}`, recipeId })) })
  const { plannedId } = home.run(home.alex, 'planDinner', { day, dinnerId }).value
  return { dinnerId, plannedId: plannedId as string }
}

function tacosWith(prep: Prep, day = DINNER_DAY) {
  const home = testHousehold()
  const recipeId = addRecipe(home, 'Marinated chicken', prep)
  return { home, recipeId, day, ...planDinner(home, 'Tacos', [recipeId], day) }
}
type Tacos = ReturnType<typeof tacosWith>

const phoneFor = (home: Home, actor: Home['alex'], endpoint: string) => savePushPhone(home.db, actor, { endpoint, p256dh: 'p', auth: 'a' }, home.now)

function fakePush(results: Record<string, 'sent' | 'gone' | 'failed' | 'throw'> = {}) {
  const calls: { endpoint: string; payload: string }[] = []
  const push = async (phone: PushPhone, payload: string) => {
    calls.push({ endpoint: phone.endpoint, payload })
    const result = results[phone.endpoint] ?? 'sent'
    if (result === 'throw') throw new Error('push service down')
    return result
  }
  return { calls, push }
}

describe('due alerts', () => {
  it.each([
    ['at 20:00 the night before', at('2026-12-02', 20), true],
    ['at 20:59', at('2026-12-02', 20, 59), true],
    ['at 19:59', at('2026-12-02', 19, 59), false],
    ['at 21:01', at('2026-12-02', 21, 1), false],
  ])('overnight is %s: %s', (_label, now, isDue) => {
    const { home } = tacosWith(OVERNIGHT)
    expect(dueAlerts(home.db, now)).toHaveLength(isDue ? 1 : 0)
  })

  it('tells the overnight prep to start tonight', () => {
    const { home, recipeId, plannedId } = tacosWith(OVERNIGHT)
    expect(dueAlerts(home.db, at('2026-12-02', 20))).toEqual([
      {
        householdId: home.householdId,
        plannedId,
        day: DINNER_DAY,
        recipeIds: [recipeId],
        sendAt: at('2026-12-02', 20),
        title: 'Prep ahead',
        body: 'Start Marinated chicken tonight for tomorrow’s Tacos.',
        url: `/dinner?planned=${plannedId}`,
      },
    ])
  })

  it('tells hours-ahead prep to start now, with the dinner time', () => {
    const { home } = tacosWith(FOUR_HOURS)
    const now = at(DINNER_DAY, 14)
    expect(dueAlerts(home.db, now - MINUTE)).toEqual([])
    expect(dueAlerts(home.db, now)[0]!.body).toBe('Start Marinated chicken now for Tacos at 6:00 pm.')
  })

  it.each([
    ['16 hours, moved to the evening before', 16, '2026-12-02', 20, 'Start Marinated chicken tonight for tomorrow’s Tacos.'],
    ['30 hours, the noon before', 30, '2026-12-02', 12, 'Start Marinated chicken now for Tacos on Thursday at 6:00 pm.'],
  ])('words %s by when it is sent', (_label, hours, day, hour, body) => {
    const { home } = tacosWith({ kind: 'hours', hours })
    expect(dueAlerts(home.db, at(day, hour))[0]!.body).toBe(body)
  })

  it('words an overnight and a 16 hour recipe on one dinner as one alert for tonight', () => {
    const home = testHousehold()
    planDinner(home, 'Tacos', [addRecipe(home, 'Marinated chicken', OVERNIGHT), addRecipe(home, 'Pickled onions', { kind: 'hours', hours: 16 })])
    const alerts = dueAlerts(home.db, at('2026-12-02', 20))
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.body).toBe('Start Marinated chicken and Pickled onions tonight for tomorrow’s Tacos.')
  })

  it('makes one alert for two recipes due together', () => {
    const home = testHousehold()
    const first = addRecipe(home, 'Marinated chicken', OVERNIGHT)
    const second = addRecipe(home, 'Pickled onions', OVERNIGHT)
    planDinner(home, 'Tacos', [first, second])
    const alerts = dueAlerts(home.db, at('2026-12-02', 20))
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.recipeIds).toEqual([first, second])
    expect(alerts[0]!.body).toBe('Start Marinated chicken and Pickled onions tonight for tomorrow’s Tacos.')
  })

  it('makes separate alerts for recipes due at different times', () => {
    const home = testHousehold()
    planDinner(home, 'Tacos', [addRecipe(home, 'Marinated chicken', OVERNIGHT), addRecipe(home, 'Slow beans', FOUR_HOURS)])
    expect(dueAlerts(home.db, at('2026-12-02', 20))).toHaveLength(1)
    expect(dueAlerts(home.db, at(DINNER_DAY, 14))).toHaveLength(1)
  })

  it.each([
    ['cooked', (h: Tacos) => h.home.run(h.home.alex, 'markCooked', { plannedId: h.plannedId }), TODAY],
    ['eating out', (h: Tacos) => h.home.run(h.home.alex, 'planEatingOut', { day: h.day }), DINNER_DAY],
    ['removed', (h: Tacos) => h.home.run(h.home.alex, 'clearDay', { day: h.day }), DINNER_DAY],
    ['fully from a batch at home', (h: Tacos) => h.home.run(h.home.alex, 'makeBatch', { batchId: randomUUID(), recipeId: h.recipeId }), DINNER_DAY],
  ])('sends nothing when the dinner is %s', (_label, change, day) => {
    const h = tacosWith(FOUR_HOURS, day)
    change(h)
    expect(dueAlerts(h.home.db, at(day, 14))).toEqual([])
  })

  it('sends nothing for a recipe without prep ahead', () => {
    const home = testHousehold()
    planDinner(home, 'Tacos', [addRecipe(home, 'Marinated chicken', null)])
    expect(dueAlerts(home.db, at('2026-12-02', 20))).toEqual([])
  })

  it('still alerts when a batch covers only part of the servings', () => {
    const home = testHousehold()
    const recipeId = addRecipe(home, 'Marinated chicken', OVERNIGHT, 1)
    planDinner(home, 'Tacos', [recipeId], DINNER_DAY, 2)
    home.run(home.alex, 'makeBatch', { batchId: randomUUID(), recipeId })
    expect(dueAlerts(home.db, at('2026-12-02', 20))).toHaveLength(1)
  })

  it('follows a dinner that moves to another day', () => {
    const { home, plannedId } = tacosWith(OVERNIGHT)
    home.run(home.alex, 'moveDinner', { plannedId, toDay: '2026-12-04' })
    expect(dueAlerts(home.db, at('2026-12-02', 20))).toEqual([])
    expect(dueAlerts(home.db, at('2026-12-03', 20))).toHaveLength(1)
  })

  it('uses the recipe a day was swapped to, not the one it replaced', () => {
    const { home, dinnerId, plannedId, recipeId } = tacosWith(OVERNIGHT)
    const plain = addRecipe(home, 'Plain rice', null)
    home.run(home.alex, 'setRecipes', { dinnerId, plannedId, scope: 'day', recipes: [{ label: 'Main', recipeId: plain }] })
    expect(dueAlerts(home.db, at('2026-12-02', 20))).toEqual([])

    const swappedTo = addRecipe(home, 'Brined pork', OVERNIGHT)
    home.run(home.alex, 'setRecipes', { dinnerId, plannedId, scope: 'day', recipes: [{ label: 'Main', recipeId: swappedTo }] })
    const [alert] = dueAlerts(home.db, at('2026-12-02', 20))
    expect(alert!.recipeIds).toEqual([swappedTo])
    expect(alert!.recipeIds).not.toContain(recipeId)
  })
})

describe('sending prep alerts', () => {
  it('pushes once to each phone, and not again', async () => {
    const { home } = tacosWith(OVERNIGHT)
    phoneFor(home, home.alex, 'alex-phone')
    phoneFor(home, home.sam, 'sam-phone')
    const { calls, push } = fakePush()
    const now = at('2026-12-02', 20, 5)
    expect(await sendPrepAlerts(home.db, now, push)).toBe(1)
    expect(calls.map((c) => c.endpoint).sort()).toEqual(['alex-phone', 'sam-phone'])
    expect(JSON.parse(calls[0]!.payload)).toMatchObject({ title: 'Prep ahead', body: 'Start Marinated chicken tonight for tomorrow’s Tacos.' })
    expect(await sendPrepAlerts(home.db, now + MINUTE, push)).toBe(0)
    expect(calls).toHaveLength(2)
  })

  it('deletes a phone that is gone and still pushes to the others', async () => {
    const { home } = tacosWith(OVERNIGHT)
    phoneFor(home, home.alex, 'old-phone')
    phoneFor(home, home.sam, 'sam-phone')
    const { calls, push } = fakePush({ 'old-phone': 'gone' })
    await sendPrepAlerts(home.db, at('2026-12-02', 20), push)
    expect(calls).toHaveLength(2)
    expect(home.db.select().from(schema.pushPhone).all().map((p) => p.endpoint)).toEqual(['sam-phone'])
  })

  it('sends nothing to a removed member’s phone', async () => {
    const { home } = tacosWith(OVERNIGHT)
    phoneFor(home, home.alex, 'alex-phone')
    phoneFor(home, home.sam, 'sam-phone')
    home.run(home.alex, 'removeMember', { memberId: home.sam.memberId })
    const { calls, push } = fakePush()
    await sendPrepAlerts(home.db, at('2026-12-02', 20), push)
    expect(calls.map((c) => c.endpoint)).toEqual(['alex-phone'])
  })

  it.each(['throw', 'failed'] as const)('records the alert and keeps pushing when a push is %s', async (result) => {
    const { home } = tacosWith(OVERNIGHT)
    phoneFor(home, home.alex, 'alex-phone')
    phoneFor(home, home.sam, 'sam-phone')
    const { calls, push } = fakePush({ 'alex-phone': result })
    const now = at('2026-12-02', 20)
    expect(await sendPrepAlerts(home.db, now, push)).toBe(1)
    expect(calls).toHaveLength(2)
    expect(dueAlerts(home.db, now)).toEqual([])
  })
})

describe('push phones', () => {
  it('moves a phone to whoever saved its endpoint last', () => {
    const home = testHousehold()
    phoneFor(home, home.alex, 'shared')
    phoneFor(home, home.sam, 'shared')
    expect(pushPhoneOf(home.db, home.alex, 'shared')).toBeNull()
    expect(pushPhoneOf(home.db, home.sam, 'shared')).toMatchObject({ endpoint: 'shared', p256dh: 'p', auth: 'a' })
  })

  it('removes only the actor’s own phone', () => {
    const home = testHousehold()
    phoneFor(home, home.sam, 'sam-phone')
    removePushPhone(home.db, home.alex, 'sam-phone')
    expect(pushPhoneOf(home.db, home.sam, 'sam-phone')).not.toBeNull()
    removePushPhone(home.db, home.sam, 'sam-phone')
    expect(pushPhoneOf(home.db, home.sam, 'sam-phone')).toBeNull()
  })
})
