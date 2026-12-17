import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { migrateDatabase, openDatabase, schema } from '@planner/database'
import { change, createHousehold, actorFor, read, redeemInvite, type Actor, type MutationInputs, type MutationName } from '../index'

const MIGRATIONS = fileURLToPath(new URL('../../../database/migrations', import.meta.url))

/** 1 December 2026, noon in Toronto. */
export const NOON = Date.parse('2026-12-01T17:00:00Z')
export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE

/** A household with two people in its own database in memory. */
export function testHousehold() {
  const db = openDatabase(':memory:')
  migrateDatabase(db, MIGRATIONS)
  const { householdId, code } = createHousehold(db, { name: 'Maple house', timeZone: 'America/Toronto' }, NOON - DAY)

  const join = (inviteCode: string, name: string): Actor => {
    const userId = redeemInvite(db, inviteCode, { userId: randomUUID(), name, email: `${name.toLowerCase()}@example.com` }, NOON - DAY)
    return actorFor(db, userId)!
  }
  const alex = join(code, 'Alex')
  let now = NOON

  /** Runs a change and fails the test if it is refused. */
  const run = <N extends MutationName>(actor: Actor, name: N, input: MutationInputs[N], options: { id?: string; at?: number; seenAt?: number } = {}) => {
    const id = options.id ?? randomUUID()
    const result = change(db, actor, { ...options, id, name, input }, now)
    if (!result.ok) throw new Error(`${name} was refused: ${result.code} ${result.message}`)
    return { id, value: result.value as any, rev: result.rev }
  }
  const tryRun = <N extends MutationName>(actor: Actor, name: N, input: MutationInputs[N], options: { id?: string; at?: number; seenAt?: number } = {}) =>
    change(db, actor, { id: randomUUID(), ...options, name, input }, now)

  const sam = join(run(alex, 'createInvite', {}).value.code, 'Sam')
  const groceries = db.select().from(schema.budgetCategory).get()!.id
  // An invented credit card, so receipts can be confirmed the way the app now asks.
  const lenderId = randomUUID()
  const card = db.select().from(schema.paymentCard).get()!
  run(alex, 'saveLender', { lenderId, name: 'Test bank' })
  run(alex, 'saveCard', { cardId: card.id, name: card.name, isUsual: true, kind: 'credit', lenderId })
  return {
    db, householdId, alex, sam, groceries, cardId: card.id, lenderId, run, tryRun, join,
    get now() { return now },
    setNow(time: number) { now = time },
    shopping: (tripId: string, actor = alex) => read(db, actor, 'shopping', { tripId }, now),
    pantry: () => Object.fromEntries(read(db, alex, 'pantry', {}, now).items.map((i) => [i.name, i.trackBy === 'dinners' ? i.dinnersLeft : i.level])),
    /** "Update list", with everything it offers. */
    remake(tripId: string) {
      run(alex, 'remakeList', { tripId, keys: read(db, alex, 'listChanges', { tripId }, now).keys })
    },
    addTrip(shopOn = '2026-12-12') {
      const tripId = randomUUID()
      run(alex, 'createTrip', { tripId, shopOn, firstDinner: '2026-12-13', lastDinner: '2026-12-26' })
      return tripId
    },
    addItem(tripId: string, name: string, extra: Partial<MutationInputs['addItem']> = {}, actor = alex) {
      const itemId = randomUUID()
      run(actor, 'addItem', { tripId, itemId, name, ...extra })
      return itemId
    },
    addDinner(name: string, ingredients: { food: string; amount?: number | null; unit?: string; isOptional?: boolean }[], servings = 2) {
      const dinnerId = randomUUID()
      run(alex, 'addDinner', { dinnerId, name, type: 'Carb', servings, recipes: [{ label: 'Main', recipeId: randomUUID(), new: { name, servings, recipe: { ingredients, steps: [] } } }] })
      return dinnerId
    },
    addReceipt(input: Partial<MutationInputs['saveReceipt']> & Pick<MutationInputs['saveReceipt'], 'lines'>) {
      const receiptId = randomUUID()
      const totalCents = input.lines.reduce((sum, l) => sum + l.cents, 0) + (input.taxCents ?? 0) - (input.discountCents ?? 0)
      run(alex, 'saveReceipt', { receiptId, store: 'Corner Market', boughtOn: '2026-12-12', totalCents, ...input })
      return receiptId
    },
    /** A receipt's photo, as if a phone had sent it. */
    addPhoto(takenOn: string | null = null) {
      const id = randomUUID()
      db.insert(schema.photo).values({ householdId, id, kind: 'receipt', bytes: 1, width: 1, height: 1, takenOn, createdBy: alex.userId, createdAt: now }).run()
      return id
    },
    /** Sends a photo and gives back what the reader saw in it, with " / " between rows. The receipt gets the photo's id. */
    readPhoto(text: string, options: { photoId?: string; addedOn?: string } = {}) {
      const photoId = options.photoId ?? this.addPhoto()
      run(alex, 'addReceiptPhoto', { photoId, addedOn: options.addedOn ?? '2026-12-12' })
      run(alex, 'finishReading', { readingId: photoId, text: text.split(' / ').join('\n') })
      return photoId
    },
    confirm: (receiptId: string) => run(alex, 'confirmReceipt', { receiptId, version: read(db, alex, 'receipt', { receiptId }, now).version }),
  }
}
