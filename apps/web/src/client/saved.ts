import type { ShoppingChange, ShoppingSnapshot } from '@planner/core/domain'
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

/** What this phone keeps so shopping works with no signal. Everything is kept apart by membership. */
interface SavedData extends DBSchema {
  lists: { key: [string, string]; value: { memberId: string; tripId: string; snapshot: ShoppingSnapshot; savedAt: number; clockOffset: number } }
  changes: { key: number; value: WaitingChange; indexes: { byList: [string, string] } }
  refused: { key: string; value: RefusedChange; indexes: { byList: [string, string] } }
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
  (opened ??= openDB<SavedData>('planner', 1, {
    upgrade(db) {
      db.createObjectStore('lists', { keyPath: ['memberId', 'tripId'] })
      db.createObjectStore('changes', { keyPath: 'order', autoIncrement: true }).createIndex('byList', ['memberId', 'tripId'])
      db.createObjectStore('refused', { keyPath: 'id' }).createIndex('byList', ['memberId', 'tripId'])
    },
    blocking(_, __, event) {
      ;(event.target as IDBDatabase).close()
      opened = undefined
    },
    terminated() {
      opened = undefined
    },
  }))

interface SavedPhotos extends DBSchema {
  photos: { key: number; value: WaitingPhoto; indexes: { byId: string } }
}

let openedPhotos: Promise<IDBPDatabase<SavedPhotos>> | undefined

/** Apart from the shopping data, whose version cannot go up without stopping pages of the first version that are still open. */
export const savedPhotos = () =>
  (openedPhotos ??= openDB<SavedPhotos>('planner-photos', 1, {
    upgrade(db) {
      db.createObjectStore('photos', { keyPath: 'order', autoIncrement: true }).createIndex('byId', 'id', { unique: true })
    },
    terminated() {
      openedPhotos = undefined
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
  const tx = db.transaction(['lists', 'changes', 'refused'], 'readwrite')
  await Promise.all([tx.objectStore('lists').clear(), tx.objectStore('changes').clear(), tx.objectStore('refused').clear(), tx.done])
  await (await savedPhotos()).clear('photos')
}

/** Lists with changes from this person that the server does not have yet. */
export async function tripsWaiting(): Promise<string[]> {
  const memberId = savedMember()
  return [...new Set((await (await savedData()).getAll('changes')).filter((c) => c.memberId === memberId).map((c) => c.tripId))]
}

export async function savedTripIds(): Promise<Set<string>> {
  const memberId = savedMember()
  const keys = await (await savedData()).getAllKeys('lists')
  return new Set(keys.flatMap(([owner, tripId]) => owner === memberId ? [tripId] : []))
}

/** The list to offer when the app is opened with no signal. */
export async function lastSavedList(): Promise<{ tripId: string; shopOn: string } | null> {
  const memberId = savedMember()
  if (!memberId) return null
  const lists = (await (await savedData()).getAll('lists')).filter((l) => l.memberId === memberId && l.snapshot.trip.doneAt === null)
  const [last] = lists.sort((a, b) => b.savedAt - a.savedAt)
  return last ? { tripId: last.tripId, shopOn: last.snapshot.trip.shopOn } : null
}
