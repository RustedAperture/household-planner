import { applyChanges, type AddItemInput, type ListItem, type ShoppingChange, type ShoppingSnapshot } from '@planner/core/domain'
import { ApiError, post } from './api'
import { sendPhotos } from './receipt-photos'
import { savedData, savedMember, tripsWaiting, type RefusedChange, type WaitingChange } from './saved'

export interface ShoppingState {
  isLoaded: boolean
  /** The server's last answer with this phone's waiting changes on top. */
  view: ShoppingSnapshot | null
  waiting: ShoppingChange[]
  refused: RefusedChange[]
  connection: 'online' | 'offline' | 'signed-out' | 'gone'
}

const RETRY_MS = 8_000

const describe = (change: ShoppingChange, view: ShoppingSnapshot | null): string => {
  const itemName = 'itemId' in change.input ? view?.items.find((i) => i.id === (change.input as { itemId: string }).itemId)?.name : undefined
  switch (change.name) {
    case 'addItem': return `Add ${change.input.name}`
    case 'tickItem': return `${itemName ?? 'An item'} in cart`
    case 'skipItem': return `Skip ${itemName ?? 'an item'}`
    case 'clearItem': return `Put back ${itemName ?? 'an item'}`
    case 'undo': return 'Undo'
  }
}

/** One shopping list on this phone. Every change is saved here first, then sent when there is signal. */
export class ShoppingStore {
  private state: ShoppingState = { isLoaded: false, view: null, waiting: [], refused: [], connection: 'online' }
  private snapshot: ShoppingSnapshot | null = null
  private clockOffset = 0
  private listeners = new Set<() => void>()
  private channel: BroadcastChannel | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private sending: Promise<void> | null = null
  private isSendingAgain = false

  constructor(readonly tripId: string) {}

  getState = () => this.state

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) this.start()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.stop()
    }
  }

  private start() {
    this.channel = new BroadcastChannel('planner-lists')
    this.channel.onmessage = () => void this.load()
    window.addEventListener('online', this.sync)
    document.addEventListener('visibilitychange', this.whenShown)
    void this.load().then(this.sync)
  }

  private stop() {
    this.channel?.close()
    this.channel = null
    window.removeEventListener('online', this.sync)
    document.removeEventListener('visibilitychange', this.whenShown)
    clearTimeout(this.timer)
  }

  private whenShown = () => {
    if (document.visibilityState === 'visible') void this.sync()
  }

  private set(patch: Partial<ShoppingState>) {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }

  /** Reads what is saved on the phone. The screen only ever shows things that are already saved. */
  private async load() {
    const memberId = savedMember()
    if (!memberId) return this.set({ isLoaded: true, view: null, waiting: [], refused: [] })
    const tx = (await savedData()).transaction(['lists', 'changes', 'refused'])
    const key: [string, string] = [memberId, this.tripId]
    const [list, changes, refused] = await Promise.all([tx.objectStore('lists').get(key), tx.objectStore('changes').index('byList').getAll(key), tx.objectStore('refused').index('byList').getAll(key)])
    this.snapshot = list?.snapshot ?? null
    this.clockOffset = list?.clockOffset ?? 0
    const waiting = changes.map((c) => c.change)
    this.set({ isLoaded: true, view: this.snapshot && applyChanges(this.snapshot, waiting), waiting, refused })
  }

  /** The phone's clock can be wrong, so times are corrected to the server's. */
  private now = () => Math.round(Date.now() + this.clockOffset)

  private async save(change: ShoppingChange) {
    const memberId = savedMember()
    if (!memberId) return
    const tx = (await savedData()).transaction('changes', 'readwrite', { durability: 'strict' })
    await Promise.all([tx.store.add({ memberId, tripId: this.tripId, change } satisfies WaitingChange), tx.done])
    await this.load()
    this.channel?.postMessage('changed')
    void this.sync()
  }

  private async mark(name: 'tickItem' | 'clearItem' | 'skipItem', item: ListItem): Promise<string> {
    const id = crypto.randomUUID()
    await this.save({ id, at: this.now(), name, input: { itemId: item.id, seen: item.marks.map((m) => m.id) } })
    return id
  }

  tick = (item: ListItem) => this.mark('tickItem', item)
  skip = (item: ListItem) => this.mark('skipItem', item)
  clear = (item: ListItem) => this.mark('clearItem', item)

  /** Gives the new item's id. */
  async add(input: Omit<AddItemInput, 'tripId' | 'itemId'>): Promise<string> {
    const itemId = crypto.randomUUID()
    await this.save({ id: crypto.randomUUID(), at: this.now(), name: 'addItem', input: { ...input, tripId: this.tripId, itemId } })
    return itemId
  }

  /** Takes back a change made on this phone, even one that has not been sent yet. */
  async undo(mutationId: string, before: ListItem) {
    await this.save({ id: crypto.randomUUID(), at: this.now(), name: 'undo', input: { mutationId }, hint: { itemId: before.id, restored: before.marks } })
  }

  async dismissRefused(id: string) {
    await (await savedData()).delete('refused', id)
    await this.load()
  }

  /** Sends what is waiting and gets the list as it is now. Only one tab sends at a time. */
  sync = (): Promise<void> => {
    if (this.sending) {
      this.isSendingAgain = true
      return this.sending
    }
    clearTimeout(this.timer)
    this.sending = (async () => {
      do {
        this.isSendingAgain = false
        await navigator.locks.request('planner-send', () => this.send())
      } while (this.isSendingAgain && this.state.connection === 'online')
    })().finally(() => {
      this.sending = null
      if (this.listeners.size > 0 && this.state.connection === 'offline') this.timer = setTimeout(this.sync, RETRY_MS)
    })
    return this.sending
  }

  private async send() {
    const memberId = savedMember()
    if (!memberId) return
    const db = await savedData()
    const key: [string, string] = [memberId, this.tripId]
    const waiting = (await db.getAllFromIndex('changes', 'byList', key)).slice(0, 500)
    const before = await db.get('lists', key)
    const sentAt = Date.now()

    let answer: { results: { id: string; result: { ok: boolean; message?: string } }[]; snapshot: ShoppingSnapshot | null }
    try {
      answer = await post('/api/shopping/sync', { tripId: this.tripId, seenAt: before?.snapshot.serverTime, changes: waiting.map(({ change: { id, at, name, input } }) => ({ id, at, name, input })) })
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0
      return this.set({ connection: status === 401 ? 'signed-out' : 'offline' })
    }

    // This person may have been removed or signed out while the answer was on its way. Then nothing may be saved again.
    if (savedMember() !== memberId) return this.load()
    const results = new Map(answer.results.map((r) => [r.id, r.result]))
    const tx = db.transaction(['lists', 'changes', 'refused'], 'readwrite', { durability: 'strict' })
    for (const { order, change } of waiting) {
      const result = results.get(change.id)
      if (!result) continue
      void tx.objectStore('changes').delete(order!)
      if (!result.ok) void tx.objectStore('refused').put({ id: change.id, memberId, tripId: this.tripId, what: describe(change, this.state.view), why: result.message ?? '' })
    }
    const { snapshot } = answer
    const latest = await tx.objectStore('lists').get(key)
    // After a backup is restored the numbers start lower again, so an older number is only refused from the same database.
    const isNewer = snapshot && (!latest || latest.snapshot.databaseId !== snapshot.databaseId || latest.snapshot.rev <= snapshot.rev)
    if (isNewer) {
      const clockOffset = snapshot.serverTime - (sentAt + Date.now()) / 2
      void tx.objectStore('lists').put({ memberId, tripId: this.tripId, snapshot, savedAt: Date.now(), clockOffset })
    }
    if (!snapshot) void tx.objectStore('lists').delete(key)
    await tx.done
    this.state = { ...this.state, connection: snapshot ? 'online' : 'gone' }
    await this.load()
    this.channel?.postMessage('changed')
  }
}

const stores = new Map<string, ShoppingStore>()

export function shoppingStore(tripId: string): ShoppingStore {
  let store = stores.get(tripId)
  if (!store) stores.set(tripId, (store = new ShoppingStore(tripId)))
  return store
}


/** Sends what is waiting on every list, not only the one on screen, and the receipt photos. Answers whether it all went. */
export async function sendAllWaiting(): Promise<boolean> {
  const photos = sendPhotos()
  for (const tripId of await tripsWaiting()) await shoppingStore(tripId).sync()
  return (await photos) && (await tripsWaiting()).length === 0
}
