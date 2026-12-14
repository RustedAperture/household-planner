'use client'

import { dayIn } from '@planner/core/domain'
import { useSyncExternalStore } from 'react'
import { ApiError, post, queryClient, uploadPhoto } from './api'
import { savedMember, savedPhotos, type WaitingPhoto } from './saved'
import { toast } from './toast'

interface PhotosState {
  photos: readonly WaitingPhoto[]
  hasSignal: boolean
}

const RETRY_MS = 15_000
let state: PhotosState = { photos: [], hasSignal: true }
const listeners = new Set<() => void>()
let channel: BroadcastChannel | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let sending: Promise<void> | null = null
let isSendingAgain = false

function set(patch: Partial<PhotosState>) {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

async function mine(): Promise<WaitingPhoto[]> {
  const memberId = savedMember()
  return (await (await savedPhotos()).getAll('photos')).filter((p) => p.memberId === memberId)
}

const load = async () => set({ photos: await mine() })

/** For this tab and the others. */
async function changed() {
  await load()
  const others = new BroadcastChannel('planner-photos')
  others.postMessage('changed')
  others.close()
}

const isOutOfSpace = (error: unknown) => (error as DOMException | null)?.name === 'QuotaExceededError'

/** Saves photos on this phone and then sends them. Answers whether they were saved: all of them are, or none. */
export async function addPhotos(files: readonly File[]): Promise<boolean> {
  const memberId = savedMember()
  if (!memberId || files.length === 0) return false
  const addedOn = dayIn(Intl.DateTimeFormat().resolvedOptions().timeZone, Date.now())
  try {
    // A picked file can be gone once the app is closed, so its bytes are what is kept.
    const photos = await Promise.all(files.map(async (f) => ({ id: crypto.randomUUID(), changeId: crypto.randomUUID(), memberId, addedOn, photo: new Blob([await f.arrayBuffer()], { type: f.type }) })))
    const tx = (await savedPhotos()).transaction('photos', 'readwrite', { durability: 'strict' })
    await Promise.all([...photos.map((p) => tx.store.add(p)), tx.done]).catch((error: unknown) => {
      throw tx.error ?? error
    })
  } catch (error) {
    toast(isOutOfSpace(error) ? 'This phone is out of space. Nothing was added.' : 'Those photos could not be saved here. Try again.')
    return false
  }
  await changed()
  void sendPhotos()
  return true
}

export async function removeWaitingPhoto(id: string) {
  const db = await savedPhotos()
  const key = await db.getKeyFromIndex('photos', 'byId', id)
  if (key !== undefined) await db.delete('photos', key)
  await changed()
}

/** Sends every photo that waits here. Only one tab sends at a time. Answers whether none are left. */
export async function sendPhotos(): Promise<boolean> {
  if (sending) isSendingAgain = true
  else {
    clearTimeout(timer)
    sending = (async () => {
      do {
        isSendingAgain = false
        await navigator.locks.request('planner-photos', sendEach)
      } while (isSendingAgain && state.hasSignal)
    })().finally(() => (sending = null))
  }
  await sending
  const isAllSent = (await mine()).length === 0
  clearTimeout(timer)
  if (!isAllSent) timer = setTimeout(sendPhotos, RETRY_MS)
  return isAllSent
}

async function sendEach() {
  for (const photo of await mine()) {
    const done = await send(photo)
    if (done === 'no signal') return set({ hasSignal: false })
    set({ hasSignal: true })
    if (done === 'later') continue
    await removeWaitingPhoto(photo.id)
  }
}

/** A photo the server refuses is dropped, so it cannot hold up the others. */
async function send({ id, changeId, memberId, photo, addedOn }: WaitingPhoto): Promise<'sent' | 'refused' | 'later' | 'no signal'> {
  const isStillWanted = async () => savedMember() === memberId && (await mine()).some((p) => p.id === id)
  try {
    if (!(await isStillWanted())) return 'later'
    await uploadPhoto(photo, 'receipt', id)
    if (!(await isStillWanted())) return 'later'
    const result = await post('/api/change', { id: changeId, name: 'addReceiptPhoto', input: { photoId: id, addedOn } })
    if (!result.ok) {
      toast(result.message)
      return 'refused'
    }
    // The row of the server is there before the one of this phone goes away.
    await queryClient.invalidateQueries({ queryKey: ['receipts'] })
    return 'sent'
  } catch (error) {
    if (!(error instanceof ApiError)) return 'no signal'
    const isRefused = error.status === 400 || error.status === 413
    if (isRefused) toast(error.message)
    return isRefused ? 'refused' : 'later'
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    channel = new BroadcastChannel('planner-photos')
    channel.onmessage = () => void load()
    window.addEventListener('online', sendNow)
    void load().then(sendPhotos)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    channel?.close()
    channel = null
    window.removeEventListener('online', sendNow)
  }
}

/** There is signal again, as far as the phone can tell. */
function sendNow() {
  set({ hasSignal: true })
  void sendPhotos()
}

const getState = () => state
export const useWaitingPhotos = (): PhotosState => useSyncExternalStore(subscribe, getState)
