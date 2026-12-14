import { randomUUID } from 'node:crypto'
import { schema, type SavedPrint } from '@planner/database'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { readPrinted } from '../../domain'
import { RuleError, type Change } from '../change'
import { day, id } from '../inputs'
import { findPrintedStore } from '../reading'
import { mutation } from '../runner'
import { writeReceipt } from './receipts'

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

  removeReading: mutation({
    area: 'receipts',
    input: z.object({ readingId: id }),
    run(change, { readingId }) {
      peopleOnly(change)
      change.update('receiptReading', readingId, { removedAt: change.now })
    },
  }),
}
