'use client'

import { byDepartment, checksFor, formatAmount, formatMoney, longDate, statusMark, statusOf, tripTotals, type Check, type ListItem, type ShoppingSnapshot } from '@planner/core/domain'
import { Check as CheckIcon, ChevronDown, ChevronRight, CloudOff, Plus, TriangleAlert, Utensils, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { fetchRead, useChange } from '@/client/api'
import { followTrip } from '@/client/live'
import { go, Link, useRoute } from '@/client/router'
import { shoppingStore, type ShoppingState, type ShoppingStore } from '@/client/shopping-store'
import { toast } from '@/client/toast'
import { Avatar, Empty, Screen, Top, Waiting } from '@/components/parts'
import { Bar, Button, CheckBox, cn, IconButton } from '@/components/ui'
import { ItemSheet } from './shopping-item'

const ANY_STORE = 'any'

export function ShoppingList() {
  const { get } = useRoute()
  const tripId = get('id')
  if (!tripId) return <Waiting error={new Error('Choose a trip first.')} />
  return <TripList key={tripId} tripId={tripId} openItemId={get('item')} />
}

function TripList({ tripId, openItemId }: { tripId: string; openItemId?: string }) {
  const store = shoppingStore(tripId)
  const state = useSyncExternalStore(store.subscribe, store.getState)
  useEffect(() => {
    followTrip(tripId)
    return () => followTrip(null)
  }, [tripId])
  useReplacedNotices(state.view)

  if (!state.isLoaded) return null
  if (!state.view) {
    const why = { 'signed-out': 'Sign in to see this list.', gone: 'That trip is no longer here.', offline: 'No signal, and this list is not saved on this phone yet.', online: '' }[state.connection]
    return (
      <Screen>
        <Top title="Shopping list" parent="/trips" />
        {why ? <Waiting error={new Error(why)} onRetry={() => void store.sync()} /> : <div aria-busy />}
        {state.connection === 'signed-out' && <div className="px-5"><Button className="w-full" href={`/sign-in?next=${encodeURIComponent(`/trip?id=${tripId}`)}`}>Sign in</Button></div>}
      </Screen>
    )
  }
  return <List store={store} state={state} view={state.view} openItemId={openItemId} />
}

function List({ store, state, view, openItemId }: { store: ShoppingStore; state: ShoppingState; view: ShoppingSnapshot; openItemId?: string }) {
  const myNew = useMemo(() => new Set(view.items.filter((i) => i.addedBy === view.me.userId).map((i) => i.id)), [view])
  const { touchedAt, onTouch } = useTouch()
  const { items, showMine } = useSteadyRows(store, view.items, myNew, touchedAt)
  const isOnline = state.connection === 'online'
  // These sit above the rows, so they also wait for a quiet moment before they push the rows up or down.
  const connection = useSteady(state.connection, touchedAt)
  const refused = useSteady(state.refused, touchedAt)
  const checks = useSteady(useMemo(() => (isOnline && view.trip.doneAt === null ? checksFor(view) : []), [view, isOnline]), touchedAt)
  const [pickedStore, setPickedStore] = useState<string>()
  const waiting = useSteady(useMemo(() => new Set(state.waiting.flatMap((c) => ('itemId' in c.input ? [c.input.itemId] : 'hint' in c && c.hint ? [c.hint.itemId] : []))), [state.waiting]), touchedAt)

  const stores = [...view.stores.filter((s) => items.some((i) => i.storeId === s.id)), ...(items.some((i) => !i.storeId) ? [{ id: ANY_STORE, name: 'Any store' }] : [])]
  const at = stores.find((s) => s.id === pickedStore) ?? stores[0]
  const here = items.filter((i) => (i.storeId ?? ANY_STORE) === at?.id)
  const opened = openItemId ? view.items.find((i) => i.id === openItemId) : undefined

  const act = async (item: ListItem, kind: 'tick' | 'skip' | 'clear') => {
    const id = await showMine(item.id, () => store[kind](item))
    const text = { tick: `${item.name} in cart`, skip: `${item.name} skipped`, clear: `${item.name} back on the list` }[kind]
    toast(text, { label: 'Undo', run: () => void showMine(item.id, () => store.undo(id, item)) })
  }
  const closeItem = () => (history.state?.plannerDepth ? history.back() : go(`/trip?id=${view.trip.id}`, { isReplacing: true }))

  return (
    <Screen>
      <ConnectionBanner connection={connection} count={state.waiting.length} tripId={view.trip.id} />
      <Top title={longDate(view.trip.shopOn)} parent="/trips" right={<People view={view} isOnline={isOnline} />} />
      <Money view={view} />
      {refused.length > 0 && <Refused store={store} refused={refused} />}
      {checks.length > 0 && <Checks checks={checks} tripId={view.trip.id} />}
      <div onPointerDown={onTouch}>
        {stores.length > 0 && (
          <div role="group" aria-label="Store" className="no-bar flex gap-2 overflow-x-auto px-5 pb-1">
            {stores.map((s) => {
              const all = items.filter((i) => (i.storeId ?? ANY_STORE) === s.id)
              const done = all.filter((i) => statusOf(i.marks) !== 'todo').length
              const isPicked = s.id === at?.id
              return (
                <button key={s.id} type="button" aria-pressed={isPicked} aria-label={`${s.name}, ${done} of ${all.length} done`} onClick={() => setPickedStore(s.id)} className={cn('flex h-11 shrink-0 items-center gap-1.5 rounded-[10px] border px-3.5 text-[15px] font-medium', isPicked ? 'border-foreground bg-foreground text-background' : 'bg-card')}>
                  {s.name}
                  {done === all.length && !isPicked ? <CheckIcon aria-hidden size={15} strokeWidth={3} /> : <span className="font-normal opacity-80">{done}/{all.length}</span>}
                </button>
              )
            })}
          </div>
        )}
        <main className="flex flex-col gap-3 px-5 pt-4 pb-6">
          {items.length === 0 && <Empty>Nothing on the list yet.</Empty>}
          {byDepartment(here).map(({ department, items: list }) => (
            <Department key={`${at?.id}:${department}`} name={department} items={list}>
              {list.map((item) => <ItemRow key={item.id} item={item} view={view} isWaiting={waiting.has(item.id)} onAct={act} />)}
            </Department>
          ))}
        </main>
      </div>
      <AddBar store={store} storeId={at && at.id !== ANY_STORE ? at.id : null} />
      <ItemSheet item={opened} view={view} isOnline={isOnline} onClose={closeItem} onAct={act} />
    </Screen>
  )
}

const QUIET_MS = 1_500

/** When the rows were last touched, or Infinity while a finger is still down. */
function useTouch() {
  const touchedAt = useRef(0)
  useEffect(() => {
    const lift = () => {
      if (touchedAt.current === Infinity) touchedAt.current = Date.now()
    }
    // Not pointercancel: that comes when scrolling starts, with the finger still down.
    const ends = ['pointerup', 'touchend', 'touchcancel'] as const
    for (const end of ends) window.addEventListener(end, lift)
    return () => {
      for (const end of ends) window.removeEventListener(end, lift)
    }
  }, [])
  return { touchedAt, onTouch: () => void (touchedAt.current = Infinity) }
}

/** Follows a value, but only once the rows have not been touched for a moment, so nothing moves under a finger. */
function useSteady<T>(value: T, touchedAt: RefObject<number>): T {
  const [shown, setShown] = useState(() => value)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const settle = () => {
      const wait = touchedAt.current + QUIET_MS - Date.now()
      if (wait <= 0) setShown(() => value)
      else timer = setTimeout(settle, Math.min(wait, QUIET_MS))
    }
    settle()
    return () => clearTimeout(timer)
  }, [value, touchedAt])
  return shown
}

/** Anything from the other phone waits for a quiet moment, because even a longer name can push rows down. What I do shows at once. */
function useSteadyRows(store: ShoppingStore, items: ListItem[], mine: ReadonlySet<string>, touchedAt: RefObject<number>) {
  const shown = useSteady(items, touchedAt)
  const acted = useRef({ since: shown, marks: new Map<string, ListItem['marks'] | 'live'>() })
  if (acted.current.since !== shown) acted.current = { since: shown, marks: new Map() }
  const live = new Map(items.map((i) => [i.id, i]))
  const known = new Set(shown.map((i) => i.id))
  const inPlace = (i: ListItem) => {
    const marks = acted.current.marks.get(i.id)
    return marks ? { ...i, marks: marks === 'live' ? (live.get(i.id)?.marks ?? i.marks) : marks } : i
  }
  return {
    items: [...shown.map(inPlace), ...items.filter((i) => !known.has(i.id) && mine.has(i.id))],
    /** Shows a row as my change left it. What the other phone does to that row afterwards waits like the rest. */
    showMine: async <T,>(itemId: string, save: () => Promise<T>): Promise<T> => {
      acted.current.marks.set(itemId, 'live')
      const result = await save()
      const marks = store.getState().view?.items.find((i) => i.id === itemId)?.marks
      if (marks) acted.current.marks.set(itemId, marks)
      return result
    },
  }
}

/** Says when someone else replaced a value I set, with a way to put mine back. */
function useReplacedNotices(view: ShoppingSnapshot | null) {
  const { run } = useChange('restoreValue')
  const restore = useRef(run)
  restore.current = run
  const rev = view?.rev
  useEffect(() => {
    if (rev === undefined) return
    const key = 'planner-seen-rev'
    const seen = Number(localStorage.getItem(key) ?? rev)
    localStorage.setItem(key, String(rev))
    if (seen >= rev) return
    void fetchRead('replacedSince', { rev: seen })
      .then((notices) => {
        const last = notices.at(-1)
        if (last) toast(last.text, { label: 'Undo', run: () => void restore.current({ seq: last.seq }) })
      })
      .catch(() => {})
  }, [rev])
}

function ConnectionBanner({ connection, count, tripId }: { connection: ShoppingState['connection']; count: number; tripId: string }) {
  const changes = `${count} change${count === 1 ? '' : 's'} waiting`
  if (connection === 'online') return null
  const text = { offline: count ? `No signal, ${changes}` : 'No signal', 'signed-out': count ? `Signed out, ${changes}` : 'Signed out', gone: 'This trip was removed' }[connection]
  return (
    <div role="status" className="sticky top-0 z-10 flex min-h-11 items-center gap-2.5 bg-warning px-5 py-3 text-[15px] font-semibold text-warning-foreground">
      <CloudOff aria-hidden size={20} className="shrink-0" />
      <span className="flex-1">{text}</span>
      {connection === 'signed-out' && <Link href={`/sign-in?next=${encodeURIComponent(`/trip?id=${tripId}`)}`} className="-my-3 flex h-11 items-center text-inherit underline">Sign in</Link>}
    </div>
  )
}

function People({ view, isOnline }: { view: ShoppingSnapshot; isOnline: boolean }) {
  return (
    <span className="flex">
      {view.people.map((p, i) => <Avatar key={p.userId} name={p.name} position={p.position} className={cn(i > 0 && '-ml-1.5', !isOnline && p.userId !== view.me.userId && 'grayscale opacity-50')} />)}
    </span>
  )
}

function Money({ view }: { view: ShoppingSnapshot }) {
  const { listCents, cartCents } = tripTotals(view.items)
  const { budgetCents } = view.trip
  const whole = Math.max(budgetCents ?? 0, listCents) || 1
  const isOver = budgetCents !== null && listCents > budgetCents
  return (
    <div className="mx-5 mb-4 flex flex-col gap-2.5 rounded-[14px] bg-primary-soft px-4 pt-3.5 pb-4">
      <div className="flex items-baseline gap-[7px]">
        <span className="money text-[26px] font-semibold tracking-[-0.02em]">{formatMoney(listCents)}</span>
        <span className="flex-1 text-primary-on-soft">{budgetCents !== null && `of ${formatMoney(budgetCents).replace('.00', '')}`}</span>
        <span className="money text-[15px] font-medium">{formatMoney(cartCents)} in cart</span>
      </div>
      <Bar parts={[{ share: cartCents / whole, tone: isOver ? 'over' : 'fill' }, { share: (listCents - cartCents) / whole, tone: 'light' }]} />
    </div>
  )
}

function Fold({ title, count, icon, isWarning, children }: { title: string; count?: ReactNode; icon?: ReactNode; isWarning?: boolean; children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(true)
  return (
    <section aria-label={title} className={cn(isWarning && 'mx-5 mb-4 overflow-hidden rounded-[14px] border border-warning-border')}>
      <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className={cn('flex h-12 w-full items-center gap-2 text-left', isWarning ? 'bg-warning px-4 text-warning-foreground' : 'rounded-[10px] bg-muted px-3')}>
        {isWarning && icon}
        <span className="flex-1 font-semibold">{title}</span>
        {!isWarning && icon}
        {(isWarning || !isOpen) && <span className={cn('text-[15px]', isWarning ? 'font-semibold' : 'font-medium text-muted-foreground')}>{count}</span>}
        <ChevronDown aria-hidden size={18} className={cn(isOpen && 'rotate-180', !isWarning && 'text-muted-foreground')} />
      </button>
      {isOpen && <div className={cn('divide-y', isWarning ? 'px-4' : 'pt-0.5')}>{children}</div>}
    </section>
  )
}

function Department({ name, items, children }: { name: string; items: ListItem[]; children: ReactNode }) {
  const left = items.filter((i) => statusOf(i.marks) === 'todo').length
  return <Fold title={name} count={items.length} icon={left === 0 ? <CheckIcon aria-label="All done" size={16} strokeWidth={3} className="text-link" /> : undefined}>{children}</Fold>
}

export function ForDinners({ names, isQuiet }: { names: string[]; isQuiet?: boolean }) {
  if (names.length === 0) return null
  return (
    <span className={cn('flex items-center gap-[5px] text-sm font-medium', isQuiet ? 'text-muted-foreground' : 'text-link')}>
      <Utensils aria-hidden size={14} className="shrink-0" />
      {names.length <= 2 ? names.join(', ') : `${names[0]} + ${names.length - 1} more`}
    </span>
  )
}

/** "×3" for things you count, "454 g" for the rest, and nothing for a single one. */
export function shortAmount(item: ListItem): string {
  const text = formatAmount(item)
  if (text === '1') return ''
  return /^\d+$/.test(text) ? `×${text}` : text
}

function ItemRow({ item, view, isWaiting, onAct }: { item: ListItem; view: ShoppingSnapshot; isWaiting: boolean; onAct: (item: ListItem, kind: 'tick' | 'skip' | 'clear') => void }) {
  const status = statusOf(item.marks)
  const mark = statusMark(item.marks)
  const person = mark && view.people.find((p) => p.userId === mark.userId)
  const who = person && <Avatar name={person.userId === view.me.userId ? 'You' : person.name} letter={person.name} position={person.position} isSmall />
  const waiting = isWaiting && <CloudOff role="img" aria-label="Waiting to sync" size={17} className="shrink-0 text-star-line" />
  const dinners = <ForDinners names={[...new Set(item.dinners.map((d) => d.name))]} isQuiet={status !== 'todo'} />

  if (status === 'skipped') {
    return (
      <div className="flex min-h-[54px] items-center gap-3 py-[5px] pl-1">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-[7px] text-muted-foreground">{item.name}{who}{waiting}</span>
          {dinners}
        </span>
        <Button look="outline" size="small" onClick={() => onAct(item, 'clear')}>Put back</Button>
      </div>
    )
  }
  const isPurchased = status === 'purchased'
  return (
    <div className="flex min-h-[54px] items-center gap-2 py-[5px]">
      <CheckBox label={item.name} isOn={isPurchased} onChange={() => onAct(item, isPurchased ? 'clear' : 'tick')} />
      <Link href={`/trip?id=${view.trip.id}&item=${item.id}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-inherit no-underline">
        <span className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="flex flex-wrap items-center gap-x-[7px]">
            <span className={cn(isPurchased ? 'text-muted-foreground line-through' : 'font-medium')}>{item.name}</span>
            {shortAmount(item) && <span className="text-sm text-muted-foreground">{shortAmount(item)}</span>}
            {item.isOptional && <span className="text-sm text-muted-foreground">optional</span>}
            {who}
            {waiting}
          </span>
          {dinners}
        </span>
        <span className={cn('money text-[15px] font-medium', isPurchased && 'text-muted-foreground')}>{item.quotedCents === null ? <span aria-label="No price">–</span> : formatMoney(item.quotedCents)}</span>
        <ChevronRight aria-hidden size={20} className="shrink-0 text-muted-foreground" />
      </Link>
    </div>
  )
}

function Refused({ store, refused }: { store: ShoppingStore; refused: ShoppingState['refused'] }) {
  return (
    <Fold isWarning title="Couldn’t be saved" count={refused.length} icon={<TriangleAlert aria-hidden size={18} />}>
      {refused.map((r) => (
        <div key={r.id} className="flex min-h-15 items-center gap-2 py-2">
          <span className="flex flex-1 flex-col"><span className="font-medium">{r.what}</span><span className="text-sm text-muted-foreground">{r.why}</span></span>
          <IconButton icon={X} label={`Dismiss: ${r.what}`} className="-mr-3 text-muted-foreground" onClick={() => void store.dismissRefused(r.id)} />
        </div>
      ))}
    </Fold>
  )
}

function Checks({ checks, tripId }: { checks: Check[]; tripId: string }) {
  return (
    <Fold isWarning title="Check" count={checks.length} icon={<TriangleAlert aria-hidden size={18} />}>
      {checks.map((check) => <CheckRow key={check.key} check={check} tripId={tripId} />)}
    </Fold>
  )
}

function CheckRow({ check, tripId }: { check: Check; tripId: string }) {
  const answer = useChange('answerCheck')
  const merge = useChange('mergeItems')
  const addMissing = useChange('addMissing')
  const remove = useChange('removeItem')
  const isBusy = answer.isBusy || merge.isBusy || addMissing.isBusy || remove.isBusy
  const reply = (value: 'ignore' | 'yes' | 'no') => void answer.run({ tripId, key: check.key, answer: value }).then(() => shoppingStore(tripId).sync())
  const then = (done: Promise<unknown>) => void done.then(() => shoppingStore(tripId).sync())
  const button = (label: string, run: () => void) => <Button look="outline" size="small" disabled={isBusy} onClick={run} aria-label={`${label}: ${check.title}`}>{label}</Button>

  const actions: Record<Check['kind'], () => ReactNode> = {
    duplicate: () => check.kind === 'duplicate' && button('Merge', () => then(merge.run({ itemId: check.itemId, otherId: check.otherId }))),
    missing: () => check.kind === 'missing' && button('Add', () => then(addMissing.run({ tripId, foods: check.foods! }))),
    ask: () => <>{button('Yes', () => reply('yes'))}{button('No', () => reply('no'))}</>,
    'not-on-receipt': () => <>{button('Bought', () => reply('yes'))}{button('Not bought', () => reply('no'))}</>,
    'not-needed': () => check.kind === 'not-needed' && button('Remove', () => then(remove.run({ itemId: check.itemId! }))),
    'no-price': () => check.kind === 'no-price' && button('Add price', () => go(`/trip?id=${tripId}&item=${check.itemId}`)),
  }
  const isQuestion = check.kind === 'ask' || check.kind === 'not-on-receipt'
  return (
    <div className="flex min-h-15 flex-wrap items-center justify-end gap-2 py-2">
      <span className="flex min-w-[45%] flex-1 flex-col">
        <span className="font-medium">{check.title}</span>
        {'dinner' in check && check.dinner && <ForDinners names={[check.dinner]} />}
      </span>
      {actions[check.kind]()}
      {!isQuestion && <IconButton icon={X} label={`Ignore: ${check.title}`} disabled={isBusy} className="-mr-3 -ml-2 text-muted-foreground" onClick={() => reply('ignore')} />}
    </div>
  )
}

function AddBar({ store, storeId }: { store: ShoppingStore; storeId: string | null }) {
  const [name, setName] = useState('')
  return (
    <form
      className="sticky bottom-0 z-10 mt-auto flex gap-2 border-t bg-background px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+20px)]"
      onSubmit={(event) => {
        event.preventDefault()
        if (!name.trim()) return
        void store.add({ name: name.trim(), storeId })
        setName('')
      }}
    >
      <input aria-label="Add an item" placeholder="Add an item" value={name} onChange={(e) => setName(e.target.value)} enterKeyHint="done" autoComplete="off" maxLength={120} className="h-12 min-w-0 flex-1 rounded-[10px] border border-input bg-card px-3.5 text-base" />
      <Button type="submit" size="icon" icon={Plus} aria-label="Add item" />
    </form>
  )
}

