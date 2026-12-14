import { randomUUID } from 'node:crypto'
import { schema, type SavedPrint } from '@planner/database'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { readPrinted } from '../../domain'
import { RuleError, type Change } from '../change'
import { day, id, name } from '../inputs'
import { findPrintedStore } from '../reading'
import { linesOf } from '../receipts'
import { mutation } from '../runner'
import { refreshReceiptStock } from '../stock'
import { bump, draft, nameLine, writeReceipt } from './receipts'

/** A photo gets this many tries before a person has to look. */
const TRIES = 3

const photoOf = (change: Change, photoId: string) =>
  change.db.select().from(schema.photo).where(and(eq(schema.photo.householdId, change.householdId), eq(schema.photo.id, photoId))).get()

function peopleOnly(change: Change) {
  if (change.actor.agentId) throw new RuleError('not-allowed', 'Only a person can add receipt photos to be read.')
}

export const readingMutations = {
  /** Puts a receipt's photo in the queue to be read. Sending it again changes nothing. */
  addReceiptPhoto: mutation({
    area: 'receipts',
    input: z.object({ photoId: id, addedOn: day }),
    run(change, { photoId, addedOn }) {
      peopleOnly(change)
      if (photoOf(change, photoId)?.kind !== 'receipt') throw new RuleError('not-found', 'That photo is no longer here.')
      if (change.find('receiptReading', photoId)) return
      change.insert('receiptReading', { id: photoId, addedOn, createdBy: change.actor.userId, createdAt: change.now })
    },
  }),

  /** What the reader saw in a photo, or null when it could not answer. The text itself is never saved: it can hold card numbers. */
  finishReading: mutation({
    area: 'receipts',
    input: z.object({ readingId: id, text: z.string().max(100_000).nullable() }),
    run(change, { readingId, text }) {
      peopleOnly(change)
      const reading = change.need('receiptReading', readingId)
      // Someone can remove a photo while it is being read.
      if (reading.status !== 'waiting' || reading.removedAt !== null) return
      if (text === null) {
        const tries = reading.tries + 1
        return change.update('receiptReading', readingId, { tries, ...(tries >= TRIES && { status: 'unreadable' }) })
      }

      const takenOn = photoOf(change, readingId)!.takenOn
      const read = readPrinted(text, takenOn && takenOn <= reading.addedOn ? takenOn : reading.addedOn)
      if (!read) return change.update('receiptReading', readingId, { status: 'unreadable' })
      const { headings, lines, ...money } = read
      const { storeId, printed: store } = findPrintedStore(change.db, change.householdId, headings)
      const printed: SavedPrint = { ...money, store: store.slice(0, 120), storeId, lines: lines.map((l) => ({ ...l, id: randomUUID(), rawText: l.rawText.slice(0, 120) })) }
      change.update('receiptReading', readingId, { status: 'incomplete', printed })

      const { boughtOn, totalCents, taxCents, discountCents } = printed
      if (!storeId || boughtOn === null || totalCents === null) return
      writeReceipt(change, {
        receiptId: readingId,
        store: change.need('store', storeId).name,
        boughtOn,
        totalCents,
        taxCents,
        discountCents,
        lines: printed.lines.map((l) => ({ ...l, name: l.rawText, isNameUnsure: false })),
      })
    },
  }),

  /** "Name these": several names at once. Each is remembered for the store. */
  nameLines: mutation({
    area: 'receipts',
    input: z.object({ receiptId: id, version: z.int().optional(), names: z.array(z.object({ lineId: id, name })).min(1).max(300) }),
    run(change, { receiptId, version, names }) {
      if (change.actor.agentId) throw new RuleError('not-allowed', 'A person has to say what receipt text means.')
      const row = draft(change, receiptId, version)
      const touched = linesOf(change.db, change.householdId, receiptId).flatMap((l) => l.tripItemId ?? [])
      for (const given of names) {
        const line = change.need('receiptLine', given.lineId)
        if (line.receiptId === receiptId && line.removedAt === null) nameLine(change, line, row, given.name)
      }
      bump(change, row)
      refreshReceiptStock(change, receiptId, touched)
      return { version: change.need('receipt', receiptId).version }
    },
  }),

  /** "It's right": the items are as bought, whatever the printed subtotal says. */
  acceptTax: mutation({
    area: 'receipts',
    input: z.object({ receiptId: id }),
    run(change, { receiptId }) {
      if (change.actor.agentId) throw new RuleError('not-allowed', 'A person has to check the tax and items.')
      const row = draft(change, receiptId)
      change.update('receipt', receiptId, { isTaxAccepted: true })
      bump(change, row)
    },
  }),

  removeReading: mutation({
    area: 'receipts',
    input: z.object({ readingId: id }),
    run(change, { readingId }) {
      peopleOnly(change)
      if (change.need('receiptReading', readingId).status === 'done') throw new RuleError('changed-since', 'That photo is a receipt by now. Open it to remove it.')
      change.update('receiptReading', readingId, { removedAt: change.now })
    },
  }),
}
