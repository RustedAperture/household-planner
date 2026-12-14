import type { ShoppingChange, ShoppingSnapshot } from '@planner/core/domain'
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

/** What this phone keeps so shopping works with no signal. Everything is kept apart by membership. */
interface SavedData extends DBSchema {
  lists: { key: [string, string]; value: { memberId: string; tripId: string; snapshot: ShoppingSnapshot; savedAt: number; clockOffset: number } }
  changes: { key: number; value: WaitingChange; indexes: { byList: [string, string] } }
  refused: { key: string; value: RefusedChange; indexes: { byList: [string, string] } }
  photos: { key: number; value: WaitingPhoto; indexes: { byId: string } }
}

export interface WaitingChange {
  order?: number
  memberId: string
  tripId: string
  change: ShoppingChange
}

export interface RefusedChange {
  id: string
  memberId: string
  tripId: string
  what: string
  why: string
}

/** A receipt photo that the server does not have yet. Its ids are made here, so sending it twice makes one receipt. */
export interface WaitingPhoto {
  order?: number
  id: string
  changeId: string
  memberId: string
  photo: Blob
  addedOn: string
}

let opened: Promise<IDBPDatabase<SavedData>> | undefined

export const savedData = () =>
  (opened ??= openDB<SavedData>('planner', 2, {
    upgrade(db, before) {
      if (before < 1) {
        db.createObjectStore('lists', { keyPath: ['memberId', 'tripId'] })
        db.createObjectStore('changes', { keyPath: 'order', autoIncrement: true }).createIndex('byList', ['memberId', 'tripId'])
        db.createObjectStore('refused', { keyPath: 'id' }).createIndex('byList', ['memberId', 'tripId'])
      }
      db.createObjectStore('photos', { keyPath: 'order', autoIncrement: true }).createIndex('byId', 'id', { unique: true })
    },
    blocking(_, __, event) {
      ;(event.target as IDBDatabase).close()
      opened = undefined
    },
    terminated() {
      opened = undefined
    },
  }))

const MEMBER_KEY = 'planner-member'

export const savedMember = (): string | null => localStorage.getItem(MEMBER_KEY)

export function rememberMember(memberId: string) {
  localStorage.setItem(MEMBER_KEY, memberId)
}

/** For a person who was removed, or who signs out on purpose. A login that only expired keeps everything. */
export async function clearEverything() {
  localStorage.removeItem(MEMBER_KEY)
  const db = await savedData()
  const tx = db.transaction(['lists', 'changes', 'refused', 'photos'], 'readwrite')
  await Promise.all([tx.objectStore('lists').clear(), tx.objectStore('changes').clear(), tx.objectStore('refused').clear(), tx.objectStore('photos').clear(), tx.done])
}

/** Lists with changes from this person that the server does not have yet. */
export async function tripsWaiting(): Promise<string[]> {
  const memberId = savedMember()
  return [...new Set((await (await savedData()).getAll('changes')).filter((c) => c.memberId === memberId).map((c) => c.tripId))]
}

/** The list to offer when the app is opened with no signal. */
export async function lastSavedList(): Promise<{ tripId: string; shopOn: string } | null> {
  const memberId = savedMember()
  if (!memberId) return null
  const lists = (await (await savedData()).getAll('lists')).filter((l) => l.memberId === memberId && l.snapshot.trip.doneAt === null)
  const [last] = lists.sort((a, b) => b.savedAt - a.savedAt)
  return last ? { tripId: last.tripId, shopOn: last.snapshot.trip.shopOn } : null
}
