import type { Amount } from './amounts'
import type { Day } from './dates'
import { DEPARTMENTS, foodKey, guessDepartment, shownDepartment } from './food'

export interface Mark {
  id: string
  kind: 'purchased' | 'skipped'
  userId: string
  at: number
}

export interface ItemDinner {
  plannedId: string
  /** The baking recipe, when the item is for baking rather than a dinner. */
  bakingId?: string
  day: Day
  name: string
  amount: number | null
  unit: string
}

export interface ListItem extends Amount {
  id: string
  name: string
  foodKey: string
  storeId: string | null
  department: string
  quotedCents: number | null
  priceSource: string
  isOptional: boolean
  covers: number
  swappedFrom: string | null
  position: number
  addedBy: string
  dinners: ItemDinner[]
  /** The lowest price paid at another store, when it beats this one. */
  cheaper: { store: string; cents: number; quantity: string; boughtOn: Day } | null
  /** Only the marks that still count. */
  marks: Mark[]
}

export interface Person {
  userId: string
  name: string
  position: number
}

/** Checks that need more than the list itself, so the server works them out. */
export interface ServerCheck {
  key: string
  kind: 'list-change' | 'ask' | 'not-on-receipt'
  title: string
  dinner: string
  itemId?: string
  foods?: string[]
  /** What updating the list would do with this food. */
  how?: 'add' | 'change' | 'remove'
}

export interface ShoppingSnapshot {
  databaseId: string
  rev: number
  serverTime: number
  me: Person & { memberId: string }
  people: Person[]
  stores: { id: string; name: string }[]
  /** In the household's order. A list saved on a phone by an older version has none. */
  departments?: string[]
  trip: { id: string; shopOn: Day; firstDinner: Day; lastDinner: Day; doneAt: number | null; budgetCents: number | null }
  /** Baking on this trip. A list saved on a phone by an older version has none. */
  bakes?: { id: string; dinnerId: string; name: string; bakedAt: number | null }[]
  items: ListItem[]
  checks: ServerCheck[]
  answered: string[]
}

/** The four changes that work with no signal. */
export type ShoppingChange = { id: string; at: number } & (
  | { name: 'tickItem' | 'clearItem' | 'skipItem'; input: { itemId: string; seen: string[] } }
  | { name: 'addItem'; input: AddItemInput }
  | { name: 'undo'; input: { mutationId: string }; /** What the phone saw, so it can show the undo before it syncs. */ hint?: { itemId: string; restored: Mark[] } }
)

export interface AddItemInput {
  tripId: string
  /** Meant for the next list, whichever that is by the time it arrives. */
  isForNextList?: boolean
  itemId: string
  name: string
  amount?: number | null
  unit?: string
  storeId?: string | null
  department?: string
}

export type ItemStatus = 'todo' | 'purchased' | 'skipped'

/** Purchased beats Skip whichever phone syncs first, because a mark is only removed by someone who saw it. */
export function statusOf(marks: readonly Mark[]): ItemStatus {
  if (marks.some((m) => m.kind === 'purchased')) return 'purchased'
  return marks.some((m) => m.kind === 'skipped') ? 'skipped' : 'todo'
}

/** The mark that explains the status: who bought or skipped it first. */
export function statusMark(marks: readonly Mark[]): Mark | null {
  const status = statusOf(marks)
  return marks.filter((m) => m.kind === status).sort((a, b) => a.at - b.at)[0] ?? null
}

/** The list as this person should see it: the server's last answer plus their changes it has not answered yet. */
export function applyChanges(snapshot: ShoppingSnapshot, waiting: readonly ShoppingChange[]): ShoppingSnapshot {
  const ids = new Set(waiting.map((c) => c.id))
  // An undo of a change that has not been sent yet cancels it, as if neither had happened.
  const cancelled = new Set(waiting.flatMap((c) => (c.name === 'undo' && ids.has(c.input.mutationId) ? [c.id, c.input.mutationId] : [])))
  return waiting.filter((c) => !cancelled.has(c.id)).reduce(applyChange, snapshot)
}

function applyChange(snapshot: ShoppingSnapshot, change: ShoppingChange): ShoppingSnapshot {
  const update = (id: string, edit: (item: ListItem) => ListItem) => ({
    ...snapshot,
    items: snapshot.items.map((i) => (i.id === id ? edit(i) : i)),
  })
  const me = snapshot.me.userId

  switch (change.name) {
    case 'addItem': {
      const { input } = change
      if (snapshot.items.some((i) => i.id === input.itemId)) return snapshot
      const item: ListItem = {
        id: input.itemId,
        name: input.name,
        foodKey: foodKey(input.name),
        amount: input.amount ?? null,
        unit: input.unit ?? '',
        storeId: input.storeId ?? null,
        department: input.department ?? guessDepartment(input.name),
        quotedCents: null,
        priceSource: '',
        isOptional: false,
        covers: 0,
        swappedFrom: null,
        cheaper: null,
        position: Math.max(0, ...snapshot.items.map((i) => i.position)) + 1,
        addedBy: me,
        dinners: [],
        marks: [],
      }
      return { ...snapshot, items: [...snapshot.items, item] }
    }
    case 'undo':
      return change.hint
        ? update(change.hint.itemId, (item) => {
            const marks = item.marks.filter((m) => m.id !== change.input.mutationId)
            const restored = change.hint!.restored.filter((r) => !marks.some((m) => m.id === r.id))
            return { ...item, marks: [...marks, ...restored] }
          })
        : snapshot
    default: {
      const { itemId, seen } = change.input
      return update(itemId, (item) => {
        const kept = item.marks.filter((m) => m.id !== change.id && !isCleared(change.name, m, seen))
        if (change.name === 'clearItem') return { ...item, marks: kept }
        const kind = change.name === 'tickItem' ? 'purchased' : 'skipped'
        return { ...item, marks: [...kept, { id: change.id, kind, userId: me, at: change.at }] }
      })
    }
  }
}

/** A tick replaces skips, a skip replaces ticks, and clearing removes both, but only the marks that person saw. */
export function isCleared(change: 'tickItem' | 'clearItem' | 'skipItem', mark: Pick<Mark, 'id' | 'kind'>, seen: readonly string[]): boolean {
  if (!seen.includes(mark.id)) return false
  return change === 'clearItem' || (change === 'tickItem' ? mark.kind === 'skipped' : mark.kind === 'purchased')
}

export type Check =
  | { kind: 'duplicate'; key: string; title: string; itemId: string; otherId: string }
  | { kind: 'no-price'; key: string; title: string; itemId: string }
  | ServerCheck

export const duplicateKey = (firstId: string, otherId: string) => `duplicate:${firstId}:${otherId}`

export function checksFor(snapshot: ShoppingSnapshot): Check[] {
  const answered = new Set(snapshot.answered)
  const found: Check[] = []
  const first = new Map<string, ListItem>()
  for (const item of snapshot.items) {
    const earlier = first.get(item.foodKey)
    if (earlier) {
      found.push({ kind: 'duplicate', key: duplicateKey(earlier.id, item.id), title: `${item.name} added twice`, itemId: earlier.id, otherId: item.id })
    } else first.set(item.foodKey, item)
  }
  found.push(...snapshot.checks)
  for (const item of snapshot.items) {
    if (item.quotedCents === null && statusOf(item.marks) === 'todo') {
      found.push({ kind: 'no-price', key: `no-price:${item.id}`, title: `${item.name} has no price`, itemId: item.id })
    }
  }
  return found.filter((c) => c.kind !== 'list-change' && !answered.has(c.key))
}

/** How the list differs from what the dinners need now, unless someone already said no to it. */
export function listChangesOf(snapshot: ShoppingSnapshot) {
  const open = snapshot.checks.filter((c) => c.kind === 'list-change' && !snapshot.answered.includes(c.key))
  if (open.length === 0) return null
  const named = (how: ServerCheck['how']) => open.filter((c) => c.how === how).map((c) => c.title)
  return { add: named('add'), change: named('change'), remove: named('remove'), keys: open.map((c) => c.key) }
}

export function tripTotals(items: readonly ListItem[]) {
  let listCents = 0
  let cartCents = 0
  for (const item of items) {
    const status = statusOf(item.marks)
    if (status === 'skipped') continue
    listCents += item.quotedCents ?? 0
    if (status === 'purchased') cartCents += item.quotedCents ?? 0
  }
  return { listCents, cartCents }
}

/** One department's items under each store, in the household's order of stores. Items for any store come last. */
export function byStore<T extends Pick<ListItem, 'storeId'>>(items: readonly T[], stores: ShoppingSnapshot['stores']): { id: string; name: string; items: T[] }[] {
  const known = new Set(stores.map((s) => s.id))
  return [
    ...stores.map((s) => ({ ...s, items: items.filter((i) => i.storeId === s.id) })),
    { id: 'any', name: 'Any store', items: items.filter((i) => i.storeId === null || !known.has(i.storeId)) },
  ].filter((s) => s.items.length > 0)
}

/** Items stay in the order they were added. Ticking one never moves it. */
export function byDepartment<T extends Pick<ListItem, 'department' | 'position' | 'id'>>(items: readonly T[], order: readonly string[] = DEPARTMENTS): { department: string; items: T[] }[] {
  const groups = new Map<string, T[]>()
  for (const item of [...items].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))) {
    const department = shownDepartment(item.department, order)
    groups.set(department, [...(groups.get(department) ?? []), item])
  }
  return [...groups]
    .map(([department, list]) => ({ department, items: list }))
    .sort((a, b) => order.indexOf(a.department) - order.indexOf(b.department))
}
