import { randomUUID } from 'node:crypto'
import { nextReading } from '@planner/core'
import { db } from './db'
import { env } from './env'
import { apply } from './http'
import { openPhoto } from './photos'
import { askReader, isReaderReady, readNext } from './reader'

const PAUSE_MS = 5_000
// Next.js can load this module more than once, and two loops would read every photo twice.
const shared = globalThis as { plannerReads?: boolean }

/** Reads waiting receipt photos one at a time, for as long as the server runs. A restart starts the photo it was on again. */
export function startReading() {
  const url = env.readerUrl
  if (!url || shared.plannerReads) return
  shared.plannerReads = true
  const turn = async () => {
    const done = await readNext({
      next: () => nextReading(db()),
      isReady: () => isReaderReady(url),
      open: async (actor, readingId) => (await openPhoto(actor, readingId, 'full')).data,
      ask: (photo) => askReader(url, photo),
      finish: (actor, readingId, text) => apply(actor, { id: randomUUID(), name: 'finishReading', input: { readingId, text } }).ok,
    }).catch((error: unknown) => {
      console.error('Reading receipt photos had a fault:', (error as Error).message)
      return 'failed' as const
    })
    setTimeout(turn, done === 'read' ? 0 : PAUSE_MS)
  }
  void turn()
}
