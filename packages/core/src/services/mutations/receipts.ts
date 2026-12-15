import { randomUUID } from 'node:crypto'
import { schema } from '@planner/database'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { daysBetween, foodKey, formatMoney, normalUnit, isSameKind, isSameShelf, suggestKind, suggestMatch } from '../../domain'
import { nextPosition, RuleError, type Change } from '../change'
import { amount, cents, day, id, name, note, periodKey, signedCents, unit } from '../inputs'
import { foodCategory, loadPeriods } from '../periods'
import { aliasesFor, differenceOf, duplicatesOf, isTaxToCheck, linesOf, rawKey, rememberName, requireMethod, storeNamed, type LineRow, type ReceiptRow } from '../receipts'
import { itemsOnList, type TripItemRow } from '../items'
import { originalPlan } from '../marks'
import { rememberStore, startingCategory, workOutNames } from '../reading'
import { monthOf, payableCard } from '../forecast'
import { mutation } from '../runner'
import { refreshReceiptStock, rowFor } from '../stock'

const { trip, payPeriodStart, paymentCard, receipt, receiptLine } = schema

/** A receipt this close to a shopping day belongs to that trip. */
const TRIP_DAYS = 2

const lineInput = z.object({
  id: id.optional(),
  rawText: z.string().trim().max(200).default(''),
  name,
  isNameUnsure: z.boolean().default(false),
  count: z.number().positive().max(999).default(1),
  amount: amount.default(null),
  unit: unit.default(''),
  weightGrams: z.int().positive().max(100_000).nullable().default(null),
  unitPriceCents: cents.nullable().default(null),
  cents: signedCents,
  isTaxed: z.boolean().default(false),
  categoryId: id.nullish(),
})

export function draft(change: Change, receiptId: string, version?: number): ReceiptRow {
  const row = change.need('receipt', receiptId)
  if (row.removedAt !== null) throw new RuleError('not-found', 'That receipt was removed.')
  if (row.status === 'confirmed' && change.actor.agentId) throw new RuleError('is-confirmed', 'This receipt is confirmed. Only a person can correct it.')
  if (version !== undefined && version !== row.version) throw new RuleError('changed-since', 'This receipt changed after you opened it. Check it again.')
  return row
}

export const bump = (change: Change, row: ReceiptRow) => change.update('receipt', row.id, { version: change.need('receipt', row.id).version + 1 })

/** The number the period was given. A period keeps its dates once a receipt uses it. */
function keepPeriod(change: Change, period: string) {
  const { db, householdId } = change
  const isStored = db.select().from(payPeriodStart).where(and(eq(payPeriodStart.householdId, householdId), eq(payPeriodStart.id, period))).get()
  if (!isStored) change.insert('payPeriodStart', { id: period, startsOn: loadPeriods(db, householdId).startOf(period) })
}

/** Works out what a line is and which list item it bought, unless a person already chose. */
function matchLine(change: Change, line: LineRow, row: ReceiptRow) {
  if (line.isMatchChosen) return
  // Printed text can hold the word for another food.
  if (line.nameFrom === 'none') return change.update('receiptLine', line.id, { tripItemId: null, kind: 'unplanned' })
  const items = row.tripId ? itemsOnList(change.db, change.householdId, row.tripId) : []
  const match = rowFor(change.db, line, row)
  const before = items.find((i) => i.id === line.tripItemId)
  // "Chicken thighs" corrected to "Boneless thighs" is still the same purchase. "Chicken broth" is not.
  const item = items.find((i) => i.id === match?.id) ?? (before && isSameKind(line.name, before.name) && isSameShelf(line.name, before.name) ? before : null)
  change.update('receiptLine', line.id, { tripItemId: item?.id ?? null, kind: kindOf(line, item, item && originalPlan(change.db, change.householdId, item.tripId)) })
}

/** Gives a line the name a person chose, and the same to every line of the receipt with the same text. */
export function nameLine(change: Change, line: LineRow, row: ReceiptRow, given: string) {
  change.update('receiptLine', line.id, { name: given, foodKey: foodKey(given), isNameUnsure: false, ...(row.isRead && { nameFrom: 'person' }) })
  if (line.rawText) rememberName(change, row.storeId, line.rawText, given)
  matchLine(change, change.need('receiptLine', line.id), row)
  if (!row.isRead || !line.rawText) return
  const twins = linesOf(change.db, change.householdId, row.id).filter((l) => l.nameFrom !== 'person' && rawKey(l.rawText) === rawKey(line.rawText))
  for (const twin of twins) {
    change.update('receiptLine', twin.id, { name: given, foodKey: foodKey(given), isNameUnsure: false, nameFrom: 'fixed' })
    matchLine(change, change.need('receiptLine', twin.id), row)
  }
}

/** Compared with the original plan, so changing the list in the shop does not hide a swap or a stock-up. */
function kindOf(line: LineRow, item: TripItemRow | null, plan: readonly TripItemRow[] | null): LineRow['kind'] {
  if (!item) return 'unplanned'
  const planned = plan?.find((i) => i.id === item.id)
  const isSwapped = item.swappedFrom !== null && planned?.foodKey !== item.foodKey
  return isSwapped ? 'substitution' : suggestKind(line, planned ?? item)
}

/** A tick that syncs after the receipt can change when shopping started, and so what the original plan was. */
export function relabelLines(change: Change, tripId: string) {
  const { db, householdId } = change
  const rows = db.select({ line: receiptLine, row: receipt }).from(receiptLine).innerJoin(receipt, and(eq(receipt.householdId, receiptLine.householdId), eq(receipt.id, receiptLine.receiptId))).where(and(eq(receiptLine.householdId, householdId), eq(receipt.tripId, tripId), isNull(receipt.removedAt), eq(receiptLine.isMatchChosen, false))).all()
  if (rows.length === 0) return
  const plan = originalPlan(db, householdId, tripId)
  for (const { line, row } of rows) {
    if (!line.tripItemId) continue
    const kind = kindOf(line, change.need('tripItem', line.tripItemId), plan)
    if (kind === line.kind) continue
    change.update('receiptLine', line.id, { kind })
    bump(change, row)
  }
}

/** Another budget or list can give the lines of a receipt the app read other names. */
function nameAgain(change: Change, receiptId: string) {
  const row = change.need('receipt', receiptId)
  if (!row.isRead) return
  workOutNames(change, row)
  for (const line of linesOf(change.db, change.householdId, receiptId)) matchLine(change, line, row)
}

function checkReceipt(change: Change, row: ReceiptRow) {
  const { db } = change
  if (linesOf(db, row.householdId, row.id).length === 0) throw new RuleError('no-items', 'Add at least one item before you confirm.')
  const difference = differenceOf(db, row)
  if (difference !== 0) {
    throw new RuleError('does-not-add-up', `The items are ${formatMoney(Math.abs(difference))} ${difference > 0 ? 'less' : 'more'} than the total.`, { differenceCents: difference })
  }
  const [copy] = duplicatesOf(db, row)
  if (copy) throw new RuleError('maybe-duplicate', 'This looks like a receipt you already have.', { receiptId: copy.id })
}

const receiptInput = z.object({
  receiptId: id,
  version: z.int().optional(),
  store: name,
  boughtOn: day,
  totalCents: cents,
  taxCents: cents.default(0),
  discountCents: cents.default(0),
  lines: z.array(lineInput).max(300),
  categoryId: id.nullish(),
  cardId: id.nullish(),
  tripId: id.nullish(),
  note: note.optional(),
  photoId: id.nullish(),
  photoProblem: z.string().trim().max(300).optional(),
})

/** Saves what a receipt says, as typed by a person, sent by an agent or read from its photo. */
export function writeReceipt(change: Change, input: z.output<typeof receiptInput>) {
  const { db, householdId } = change
  const before = change.find('receipt', input.receiptId)
  if (before) draft(change, before.id, input.version)
  const reading = change.find('receiptReading', input.receiptId)
  if (!before && reading && reading.removedAt !== null) throw new RuleError('not-found', 'That photo was removed.')
  const printed = reading?.printed
  const isRead = before ? before.isRead : Boolean(printed)

  const sameStore = storeNamed(db, householdId, input.store)
  const storeId = sameStore?.id ?? randomUUID()
  if (!sameStore) change.insert('store', { id: storeId, name: input.store, position: nextPosition(db, householdId, 'store'), isPreferred: false })
  // A removed store is never matched to a photo, so it would be asked for on every receipt.
  else if (sameStore.removedAt !== null && before?.storeId !== storeId) change.update('store', storeId, { removedAt: null, isPreferred: false })
  const nearby = db
    .select()
    .from(trip)
    .where(and(eq(trip.householdId, householdId), isNull(trip.removedAt)))
    .all()
    .map((t) => ({ id: t.id, distance: Math.abs(daysBetween(t.shopOn, input.boughtOn)) }))
    .filter((t) => t.distance <= TRIP_DAYS)
    .sort((a, b) => a.distance - b.distance)[0]
  const usualCard = db.select().from(paymentCard).where(and(eq(paymentCard.householdId, householdId), eq(paymentCard.isUsual, true), isNull(paymentCard.removedAt))).get()
  const isStoreChanged = before !== undefined && before.storeId !== storeId
  const isBudgetOpen = isRead && (!before || (isStoreChanged && !before.isCategoryChosen && before.status === 'draft'))
  const categoryId = input.categoryId ?? (isBudgetOpen ? startingCategory(db, householdId, storeId) : (before?.categoryId ?? foodCategory(db, householdId)?.id))
  if (!categoryId) throw new RuleError('no-budget', 'Add a budget in Settings first.')

  const period = before && (before.isPeriodChosen || before.boughtOn === input.boughtOn) ? before.period : loadPeriods(db, householdId).containing(input.boughtOn)
  const cardId = input.cardId !== undefined ? input.cardId : before ? before.cardId : (usualCard?.id ?? null)
  const fields = {
    storeId,
    boughtOn: input.boughtOn,
    totalCents: input.totalCents,
    taxCents: input.taxCents,
    discountCents: input.discountCents,
    categoryId,
    tripId: input.tripId !== undefined ? input.tripId : before && before.boughtOn === input.boughtOn ? before.tripId : (nearby?.id ?? null),
    period,
    cardId,
    ...(before && cardId !== before.cardId && { isMethodChecked: false }),
    ...(input.cardId !== undefined && { isCardChosen: true }),
    ...(input.note !== undefined && { note: input.note }),
    ...(input.photoId !== undefined && { photoId: input.photoId }),
    ...(input.photoProblem !== undefined && { photoProblem: input.photoProblem }),
  }
  if (before) change.update('receipt', before.id, fields)
  else change.insert('receipt', { id: input.receiptId, photoId: reading?.id, ...fields, isRead, printedSubtotalCents: printed?.subtotalCents, notDuplicateOf: [], createdAt: change.now })
  if (reading && reading.status !== 'done') change.update('receiptReading', reading.id, { status: 'done' })
  if (isRead && printed && storeId !== (before?.storeId ?? printed.storeId)) rememberStore(change, printed.store, storeId)

  const aliases = aliasesFor(db, householdId, storeId)
  const isAgent = change.actor.agentId !== undefined
  const read = new Map(isRead && !before ? printed!.lines.map((l) => [l.id, l]) : [])
  const old = new Map(before ? linesOf(db, householdId, before.id).map((l) => [l.id, l]) : [])
  const touched = [...old.values()].flatMap((l) => l.tripItemId ?? [])
  const kept = new Set<string>()
  const renamed: { id: string; name: string }[] = []
  input.lines.forEach((line, position) => {
    const known = line.rawText && !isRead ? aliases.get(rawKey(line.rawText)) : undefined
    const existing = line.id ? old.get(line.id) : undefined
    const lineName = known && !existing ? known : line.name
    const lineId = existing?.id ?? (line.id && read.has(line.id) ? line.id : randomUUID())
    // The edit form sends every name back. Only one that changed was given by someone.
    const isGiven = isRead && line.name !== (existing?.name ?? (read.has(lineId) ? line.rawText : undefined))
    if (isGiven && !isAgent) renamed.push({ id: lineId, name: line.name })
    const values = {
      position,
      rawText: line.rawText,
      name: lineName,
      foodKey: foodKey(lineName),
      isNameUnsure: known ? false : line.isNameUnsure,
      count: line.count,
      amount: line.amount,
      unit: normalUnit(line.unit),
      weightGrams: line.weightGrams,
      unitPriceCents: line.unitPriceCents,
      cents: line.cents,
      isTaxed: line.isTaxed,
      ...(isRead && { nameFrom: isGiven ? ('match' as const) : (existing?.nameFrom ?? ('none' as const)), isNameUnsure: isGiven || (existing?.isNameUnsure ?? false) }),
      ...(line.categoryId !== undefined && { categoryId: line.categoryId }),
    }
    kept.add(lineId)
    if (existing) change.update('receiptLine', lineId, values)
    else change.insert('receiptLine', { id: lineId, receiptId: input.receiptId, kind: 'unplanned', ...values })
  })
  for (const line of old.values()) if (!kept.has(line.id)) change.update('receiptLine', line.id, { removedAt: change.now })

  const row = change.need('receipt', input.receiptId)
  if (isRead) {
    for (const { id: lineId, name: given } of renamed) nameLine(change, change.need('receiptLine', lineId), row, given)
    const isMoved = !before || isStoreChanged || before.tripId !== row.tripId
    if (isStoreChanged) for (const l of linesOf(db, householdId, row.id)) if (l.nameFrom === 'person') rememberName(change, storeId, l.rawText, l.name)
    if (isMoved) workOutNames(change, row)
    const centsOf = (lines: Iterable<LineRow>) => JSON.stringify([...lines].map((l) => l.cents))
    const isMoneySame = before && before.totalCents === row.totalCents && before.taxCents === row.taxCents && before.discountCents === row.discountCents && centsOf(old.values()) === centsOf(linesOf(db, householdId, row.id))
    if (!isMoneySame) change.update('receipt', row.id, { isTaxAccepted: false })
  }
  for (const line of linesOf(db, householdId, row.id)) matchLine(change, line, row)
  putOnChargingCard(change, row.id)
  if (before) bump(change, row)
  if (row.status === 'confirmed') {
    if (before?.cardId !== row.cardId) requireMethod(db, householdId, row.cardId)
    checkReceipt(change, row)
    keepPeriod(change, row.period)
  }
  // Items ticked at the store it was from no longer have a receipt there.
  const atOldStore = before?.tripId && (isStoreChanged || before.tripId !== row.tripId) ? itemsOnList(db, householdId, before.tripId).filter((i) => i.storeId === before.storeId).map((i) => i.id) : []
  refreshReceiptStock(change, row.id, [...touched, ...atOldStore])
  return { receiptId: row.id, differenceCents: differenceOf(db, row), possibleDuplicates: duplicatesOf(db, row).map((d) => d.id), isPhotoMissing: !row.photoId }
}

const confirmInput = z.object({ receiptId: id, version: z.int() })

function confirm(change: Change, { receiptId, version }: z.output<typeof confirmInput>, isMethodRequired: boolean) {
  if (change.actor.agentId) throw new RuleError('not-allowed', 'A person has to confirm a receipt before it counts.')
  const row = draft(change, receiptId, version)
  if (row.status === 'confirmed') return
  if (isMethodRequired) requireMethod(change.db, change.householdId, row.cardId)
  if (isMethodRequired) checkCharging(change, row)
  checkReceipt(change, row)
  if (isTaxToCheck(change.db, row)) throw new RuleError('check-tax', 'Check the tax and items first.')
  // An item or a tick can come after the receipt was typed in, from a phone that had no signal.
  for (const line of linesOf(change.db, change.householdId, receiptId)) matchLine(change, line, row)
  change.update('receipt', receiptId, { status: 'confirmed', confirmedAt: change.now, confirmedBy: change.actor.userId })
  keepPeriod(change, row.period)
  refreshReceiptStock(change, receiptId)
}

/** Receipts from before the app asked how they were paid. Only the Notion import can use it, so the method stays missing and the forecast says so. */
export const importMutations = {
  importConfirmReceipt: mutation({
    area: 'receipts',
    input: confirmInput,
    run: (change, input) => confirm(change, input, false),
  }),
}

export const receiptMutations = {
  /** Creates a receipt to review, or replaces what one says. A confirmed receipt must still add up afterwards. */
  saveReceipt: mutation({
    area: 'receipts',
    input: receiptInput,
    run: writeReceipt,
  }),

  updateReceipt: mutation({
    area: 'receipts',
    input: z.object({ receiptId: id, categoryId: id.optional(), period: periodKey.optional(), cardId: id.nullable().optional(), note: note.optional(), photoId: id.optional(), photoProblem: z.string().trim().max(300).optional(), tripId: id.nullable().optional() }),
    run(change, { receiptId, ...patch }) {
      const row = draft(change, receiptId)
      if (row.status === 'confirmed' && patch.cardId !== undefined) requireMethod(change.db, change.householdId, patch.cardId)
      const touched = linesOf(change.db, change.householdId, receiptId).flatMap((l) => l.tripItemId ?? [])
      change.update('receipt', receiptId, { ...patch, ...(patch.period && { isPeriodChosen: true }), ...(patch.photoId && { photoProblem: '' }), ...(patch.categoryId && { isCategoryChosen: true }), ...(patch.cardId !== undefined && { isCardChosen: true, ...(patch.cardId !== row.cardId && { isMethodChecked: false }) }) })
      if (patch.categoryId || patch.tripId !== undefined) nameAgain(change, receiptId)
      if (patch.categoryId) putOnChargingCard(change, receiptId)
      if (patch.tripId !== undefined) {
        for (const line of linesOf(change.db, change.householdId, receiptId)) {
          change.update('receiptLine', line.id, { isMatchChosen: false })
          matchLine(change, { ...line, isMatchChosen: false }, change.need('receipt', receiptId))
        }
      }
      // A new photo or note does not change what someone is about to confirm. These do.
      if (patch.categoryId || patch.period || patch.cardId !== undefined || patch.tripId !== undefined) bump(change, row)
      if (row.status === 'confirmed') keepPeriod(change, change.need('receipt', receiptId).period)
      refreshReceiptStock(change, receiptId, touched)
    },
  }),

  /** A person says away charging really was paid with a method other than the month's charging card. */
  checkReceiptMethod: mutation({
    area: 'receipts',
    input: z.object({ receiptId: id }),
    run(change, { receiptId }) {
      if (change.actor.agentId) throw new RuleError('not-allowed', 'A person has to say how this was paid.')
      draft(change, receiptId)
      change.update('receipt', receiptId, { isMethodChecked: true })
    },
  }),

  /** One category for the whole receipt, also for lines that had their own. */
  setReceiptCategory: mutation({
    area: 'receipts',
    input: z.object({ receiptId: id, categoryId: id }),
    run(change, { receiptId, categoryId }) {
      const row = draft(change, receiptId)
      const touched = linesOf(change.db, change.householdId, receiptId).flatMap((l) => l.tripItemId ?? [])
      change.update('receipt', receiptId, { categoryId, isCategoryChosen: true })
      for (const line of linesOf(change.db, change.householdId, receiptId)) if (line.categoryId) change.update('receiptLine', line.id, { categoryId: null })
      nameAgain(change, receiptId)
      putOnChargingCard(change, receiptId)
      bump(change, row)
      refreshReceiptStock(change, receiptId, touched)
    },
  }),

  /** What all of the receipt's costs in one category were for. It does not change what someone is about to confirm. */
  setBudgetNote: mutation({
    area: 'receipts',
    input: z.object({ receiptId: id, categoryId: id, note: z.string().trim().max(120) }),
    run(change, { receiptId, categoryId, note }) {
      const row = draft(change, receiptId)
      for (const line of linesOf(change.db, change.householdId, receiptId)) if ((line.categoryId ?? row.categoryId) === categoryId) change.update('receiptLine', line.id, { budgetNote: note })
    },
  }),

  /** Details of one line that do not change what the receipt adds up to. */
  updateReceiptLine: mutation({
    area: 'receipts',
    input: z.object({
      lineId: id,
      name: name.optional(),
      categoryId: id.nullable().optional(),
      tripItemId: id.nullable().optional(),
      kind: z.enum(['planned', 'substitution', 'stock-up', 'unplanned']).optional(),
      covers: z.int().min(0).max(99).nullable().optional(),
      splitPeriods: z.int().min(1).max(24).optional(),
      budgetNote: z.string().trim().max(120).optional(),
    }),
    run(change, { lineId, ...patch }) {
      const line = change.need('receiptLine', lineId)
      const row = draft(change, line.receiptId)
      const isMatching = patch.tripItemId !== undefined || patch.kind !== undefined
      const tripItemId = patch.kind === 'unplanned' ? null : patch.tripItemId === undefined ? line.tripItemId : patch.tripItemId
      const item = tripItemId ? change.need('tripItem', tripItemId) : null
      change.update('receiptLine', lineId, {
        ...patch,
        ...(patch.name && { foodKey: foodKey(patch.name), isNameUnsure: row.isRead, ...(row.isRead && { nameFrom: 'match' }) }),
        ...(isMatching && {
          tripItemId,
          isMatchChosen: true,
          extraCount: null,
          kind: patch.kind ?? (item && suggestMatch(line, row.storeId, [item]) ? kindOf(line, item, originalPlan(change.db, change.householdId, item.tripId)) : item ? 'substitution' : 'unplanned'),
        }),
      })
      if (patch.name && row.isRead && !change.actor.agentId) nameLine(change, change.need('receiptLine', lineId), row, patch.name)
      else if (patch.name) matchLine(change, change.need('receiptLine', lineId), row)
      if (patch.categoryId !== undefined) {
        nameAgain(change, row.id)
        putOnChargingCard(change, row.id)
      }
      bump(change, row)
      refreshReceiptStock(change, row.id, line.tripItemId ? [line.tripItemId] : [])
    },
  }),

  /** The person says what a store's short text means. It is remembered for that store. */
  confirmName: mutation({
    area: 'receipts',
    input: z.object({ lineId: id, name }),
    run(change, input) {
      if (change.actor.agentId) throw new RuleError('not-allowed', 'A person has to confirm what receipt text means.')
      const line = change.need('receiptLine', input.lineId)
      const row = draft(change, line.receiptId)
      nameLine(change, line, row, input.name)
      bump(change, row)
      refreshReceiptStock(change, row.id, line.tripItemId ? [line.tripItemId] : [])
    },
  }),

  notDuplicate: mutation({
    area: 'receipts',
    input: z.object({ receiptId: id, otherId: id }),
    run(change, { receiptId, otherId }) {
      if (change.actor.agentId) throw new RuleError('not-allowed', 'A person has to say these are two receipts.')
      const row = draft(change, receiptId)
      change.need('receipt', otherId)
      change.update('receipt', receiptId, { notDuplicateOf: [...row.notDuplicateOf, otherId] })
    },
  }),

  confirmReceipt: mutation({
    area: 'receipts',
    input: confirmInput,
    run: (change, input) => confirm(change, input, true),
  }),

  removeReceipt: mutation({
    area: 'receipts',
    input: z.object({ receiptId: id }),
    run(change, { receiptId }) {
      if (change.actor.agentId && change.need('receipt', receiptId).status === 'confirmed') throw new RuleError('is-confirmed', 'Only a person can remove a confirmed receipt.')
      change.update('receipt', receiptId, { removedAt: change.now })
      refreshReceiptStock(change, receiptId)
    },
  }),

  /** Which of the bought units were extra, when more was bought than planned. */
  pickExtras: mutation({
    area: 'receipts',
    input: z.object({ extras: z.array(z.object({ lineId: id, extraCount: z.number().min(0).max(999) })).min(1).max(60) }),
    run(change, { extras }) {
      for (const { lineId, extraCount } of extras) {
        const line = change.need('receiptLine', lineId)
        draft(change, line.receiptId)
        if (extraCount > line.count) throw new RuleError('too-many', 'That is more than were bought.')
        change.update('receiptLine', lineId, { extraCount })
      }
    },
  }),
}


const isCharging = (change: Change, categoryId: string) => change.find('budgetCategory', categoryId)?.role === 'charging'

function isAwayCharging(change: Change, row: ReceiptRow) {
  if (change.need('store', row.storeId).isHomeCharger) return false
  const lines = linesOf(change.db, change.householdId, row.id)
  return lines.length === 0 ? isCharging(change, row.categoryId) : lines.some((l) => isCharging(change, l.categoryId ?? row.categoryId))
}

/** The card the month of a pay period puts away charging on, while it can still be paid. */
function chargingCardFor(change: Change, period: string): string | null {
  const cardId = monthOf(change.db, change.householdId, period.slice(0, 7))?.chargingCardId
  return cardId && payableCard(change.db, change.householdId, cardId) ? cardId : null
}

/** Away charging goes on the month's charging card, whichever provider it was, unless someone already said how it was paid. A draft that stops being charging goes back to the usual card. */
function putOnChargingCard(change: Change, receiptId: string) {
  const row = change.need('receipt', receiptId)
  if (row.status !== 'draft' || row.isCardChosen) return
  const chargingCardId = chargingCardFor(change, row.period)
  const usualCardId = change.db.select().from(paymentCard).where(and(eq(paymentCard.householdId, change.householdId), eq(paymentCard.isUsual, true), isNull(paymentCard.removedAt))).get()?.id
  const cardId = isAwayCharging(change, row) ? chargingCardId : chargingCardId && row.cardId === chargingCardId ? usualCardId : row.cardId
  if (cardId && cardId !== row.cardId) change.update('receipt', receiptId, { cardId, isMethodChecked: false })
}

/** Charging away from home on another method is unusual, so a person says once that it is right. */
function checkCharging(change: Change, row: ReceiptRow) {
  if (row.isMethodChecked || !isAwayCharging(change, row)) return
  const expected = chargingCardFor(change, row.period)
  if (!expected || !row.cardId || row.cardId === expected) return
  const [paid, usual] = [change.need('paymentCard', row.cardId), change.need('paymentCard', expected)]
  throw new RuleError('check-method', `Was this charging really paid with ${paid.name}? The month’s charging card is ${usual.name}.`, { cardId: row.cardId, chargingCardId: expected })
}
