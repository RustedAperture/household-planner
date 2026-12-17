'use client'

import { byDepartment, byStore, checksFor, formatMoney, listChangesOf, longDate, measureText, monthDay, statusMark, statusOf, tripTotals, type Check, type ListItem, type ShoppingSnapshot } from '@planner/core/domain'
import { Ban, Check as CheckIcon, ChevronRight, CloudOff, TriangleAlert, Undo2, Utensils, X } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { fetchRead, useChange } from '@/client/api'
import { useList } from '@/client/live'
import { go, Link, useRoute } from '@/client/router'
import { shoppingStore, type ShoppingState, type ShoppingStore } from '@/client/shopping-store'
import { toast } from '@/client/toast'
import { AddItem } from '@/components/add-item'
import { Avatar, Empty, PAGE, Screen, Top, Waiting } from '@/components/parts'
import { SwipeRow } from '@/components/swipe-row'
import { Bar, Button, CheckBox, cn, FoldArrow, Folding, IconButton, ListRow } from '@/components/ui'
import { ItemSheet } from './shopping-item'

export function ShoppingList() {
  const { get } = useRoute()
  const tripId = get('id')
  if (!tripId) return <Waiting error={new Error('Choose a trip first.')} />
  return <TripList key={tripId} tripId={tripId} openItemId={get('item')} />
}

function TripList({ tripId, openItemId }: { tripId: string; openItemId?: string }) {
  const store = shoppingStore(tripId)
  const state = useList(store)
  useReplacedNotices(state.view)

  if (!state.isLoaded) return null
  if (!state.view) {
    const why = { 'signed-out': 'Sign in to see this list.', gone: 'That trip is no longer here.', offline: 'No signal, and this list is not saved on this phone yet.', online: '' }[state.connection]
    return (
      <Screen>
        <Top title="Shopping list" parent="/trips" />
        {why ? <Waiting error={new Error(why)} onRetry={() => void store.sync()} /> : <div aria-busy />}
        {state.connection === 'signed-out' && <div className={cn(PAGE, 'px-5')}><Button className="w-full" href={`/sign-in?next=${encodeURIComponent(`/trip?id=${tripId}`)}`}>Sign in</Button></div>}
      </Screen>
    )
  }
  return <List store={store} state={state} view={state.view} openItemId={openItemId} />
}

function List({ store, state, view, openItemId }: { store: ShoppingStore; state: ShoppingState; view: ShoppingSnapshot; openItemId?: string }) {
  const myNew = useMemo(() => new Set(view.items.filter((i) => i.addedBy === view.me.userId).map((i) => i.id)), [view])
  const { touchedAt, onTouch } = useTouch()
  const { items, stores, showMine } = useSteadyRows(store, view, myNew, touchedAt)
  const isOnline = state.connection === 'online'
  // These sit above the rows, so they also wait for a quiet moment before they push the rows up or down.
  const connection = useSteady(state.connection, touchedAt)
  const refused = useSteady(state.refused, touchedAt)
  const checks = useSteady(useMemo(() => (isOnline && view.trip.doneAt === null ? checksFor(view) : []), [view, isOnline]), touchedAt)
  const changes = useSteady(useMemo(() => (isOnline && view.trip.doneAt === null ? listChangesOf(view) : null), [view, isOnline]), touchedAt)
  const waiting = useSteady(useMemo(() => new Set(state.waiting.flatMap((c) => ('itemId' in c.input ? [c.input.itemId] : 'hint' in c && c.hint ? [c.hint.itemId] : []))), [state.waiting]), touchedAt)

  const departments = byDepartment(items, view.departments)
  const [pickedDepartment, setPickedDepartment] = useState(() => lastDepartment.get(view.trip.id))
  const at = departments.find((d) => d.department === pickedDepartment) ?? departments[0]
  // Kept even when nobody picked it, or an item added to an earlier department would change what is on screen.
  useEffect(() => {
    if (!at) return
    lastDepartment.set(view.trip.id, at.department)
    setPickedDepartment(at.department)
  }, [at?.department, view.trip.id])
  const isSkipped = (i: ListItem) => statusOf(i.marks) === 'skipped'
  const here = at?.items.filter((i) => !isSkipped(i)) ?? []
  const skipped = at?.items.filter(isSkipped) ?? []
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
      {/* On a phone the two columns melt into one, with what needs an answer above the departments. */}
      <div className={cn(PAGE, 'flex flex-col gap-4 px-5 pb-6 wide:grid wide:grid-cols-[17rem_1fr] wide:items-start wide:gap-6')}>
        <div className="contents wide:sticky wide:top-4 wide:flex wide:flex-col wide:gap-4">
          <Money view={view} />
          {(view.bakes?.length ?? 0) > 0 && <TripRecipes view={view} />}
          {at && (
            <div role="group" aria-label="Department" className="no-bar order-3 -mx-5 flex gap-2 overflow-x-auto px-5 wide:mx-0 wide:flex-col wide:px-0" onPointerDown={onTouch}>
              {departments.map(({ department, items: all }) => {
                const left = all.filter((i) => statusOf(i.marks) === 'todo').length
                const isPicked = department === at.department
                return (
                  <button key={department} type="button" aria-pressed={isPicked} aria-label={`${department}, ${left} left`} onClick={() => setPickedDepartment(department)} className={cn('flex h-13 shrink-0 items-center gap-2.5 rounded-xl border px-4 font-semibold', isPicked ? 'border-primary bg-primary text-white' : 'border-input bg-card')}>
                    <span className="flex-1 text-left">{department}</span>
                    {left === 0 ? <CheckIcon aria-hidden size={18} strokeWidth={3} /> : <span className={cn('money font-medium', !isPicked && 'text-muted-foreground')}>{left}</span>}
                  </button>
                )
              })}
            </div>
          )}
        </div>
        <div className="contents wide:flex wide:min-w-0 wide:flex-col wide:gap-4">
          {changes && <ListChanges changes={changes} tripId={view.trip.id} />}
          {refused.length > 0 && <Refused store={store} refused={refused} />}
          {checks.length > 0 && <Checks checks={checks} tripId={view.trip.id} />}
          {/* Keyed, so changing department shows the new list at once instead of folding one list into another. */}
          <main key={at?.department} className="order-4 -mb-4 flex flex-col" onPointerDown={onTouch}>
            {items.length === 0 && <div className="pb-4"><Empty>Nothing on the list yet.</Empty></div>}
            <AnimatePresence initial={false}>
              {byStore(here, stores).map((s) => (
                <ListRow key={`${at!.department}:${s.id}`}>
                  <div className="pb-4">
                    <StoreGroup name={s.name} items={s.items}>
                      <AnimatePresence initial={false}>
                        {s.items.map((item) => <ListRow key={item.id}><ItemRow item={item} view={view} isWaiting={waiting.has(item.id)} onAct={act} /></ListRow>)}
                      </AnimatePresence>
                    </StoreGroup>
                  </div>
                </ListRow>
              ))}
              {skipped.length > 0 && (
                <ListRow key="skipped">
                  <div className="pb-4">
                    <Fold title="Skipped" count={skipped.length}>
                      <AnimatePresence initial={false}>
                        {skipped.map((item) => <ListRow key={item.id}><SkippedRow item={item} view={view} isWaiting={waiting.has(item.id)} onPutBack={() => void act(item, 'clear')} /></ListRow>)}
                      </AnimatePresence>
                    </Fold>
                  </div>
                </ListRow>
              )}
            </AnimatePresence>
          </main>
        </div>
      </div>
      <AddBar store={store} />
      <ItemSheet item={opened} view={view} isOnline={isOnline} onClose={closeItem} />
    </Screen>
  )
}

/** Where each list was left, so coming back from a dinner opens the same department. */
const lastDepartment = new Map<string, string>()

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
function useSteadyRows(store: ShoppingStore, { items, stores }: ShoppingSnapshot, mine: ReadonlySet<string>, touchedAt: RefObject<number>) {
  // Stores wait together with the rows, because a new order moves whole groups.
  const steady = useSteady(useMemo(() => ({ items, stores }), [items, stores]), touchedAt)
  const shown = steady.items
  const acted = useRef({ since: shown, marks: new Map<string, ListItem['marks'] | 'live'>() })
  if (acted.current.since !== shown) acted.current = { since: shown, marks: new Map() }
  const live = new Map(items.map((i) => [i.id, i]))
  const known = new Set(shown.map((i) => i.id))
  const inPlace = (i: ListItem) => {
    const marks = acted.current.marks.get(i.id)
    return marks ? { ...i, marks: marks === 'live' ? (live.get(i.id)?.marks ?? i.marks) : marks } : i
  }
  return {
    stores: steady.stores,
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

/** The recipes to make from this trip. One that is made stays, so the trip says what it was for. */
function TripRecipes({ view }: { view: ShoppingSnapshot }) {
  const takeOff = useChange('takeOffTrip')
  return (
    <section aria-label="Recipes" className="flex flex-col rounded-[14px] border bg-card px-4 py-2">
      <h2 className="py-1.5 font-semibold">Recipes</h2>
      {view.bakes!.map((b) => (
        <div key={b.id} className="flex min-h-11 items-center gap-2 border-t">
          <Link href={`/recipe?id=${b.dinnerId}`} className="flex-1 py-2 text-inherit no-underline">{b.name}</Link>
          {b.bakedAt !== null ? <span className="text-sm text-muted-foreground">Made</span>
            : view.trip.doneAt === null && <IconButton icon={X} label={`Take ${b.name} off this trip`} className="-mr-2.5 text-muted-foreground" disabled={takeOff.isBusy} onClick={async () => {
              if (await takeOff.run({ bakeId: b.id })) await shoppingStore(view.trip.id).sync()
            }} />}
        </div>
      ))}
    </section>
  )
}

function Money({ view }: { view: ShoppingSnapshot }) {
  const { listCents, cartCents } = tripTotals(view.items)
  const { budgetCents } = view.trip
  const whole = Math.max(budgetCents ?? 0, listCents) || 1
  const isOver = budgetCents !== null && listCents > budgetCents
  return (
    <div className="flex flex-col gap-2.5 rounded-[14px] bg-primary-soft px-4 pt-3.5 pb-4">
      <div className="flex items-baseline gap-x-[7px] wide:flex-wrap">
        <span className="money text-[26px] font-semibold tracking-[-0.02em]">{formatMoney(listCents)}</span>
        <span className="flex-1 text-primary-on-soft">{budgetCents !== null && `of ${formatMoney(budgetCents).replace('.00', '')}`}</span>
        <span className="money text-[15px] font-medium wide:w-full">{formatMoney(cartCents)} in cart</span>
      </div>
      <Bar parts={[{ share: cartCents / whole, tone: isOver ? 'over' : 'fill' }, { share: (listCents - cartCents) / whole, tone: 'light' }]} />
    </div>
  )
}

function Fold({ title, count, icon, isWarning, children }: { title: string; count?: ReactNode; icon?: ReactNode; isWarning?: boolean; children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(true)
  return (
    <section aria-label={title} className={cn('overflow-hidden rounded-[14px] border bg-card', isWarning && 'order-2 border-warning-border')}>
      <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className={cn('flex h-12 w-full items-center gap-2 px-4 text-left', isWarning ? 'bg-warning text-warning-foreground' : 'bg-muted')}>
        {isWarning && icon}
        <span className="flex-1 font-semibold">{title}</span>
        {!isWarning && icon}
        <span className={cn('text-[15px]', isWarning ? 'font-semibold' : 'font-medium text-muted-foreground')}>{count}</span>
        <FoldArrow isOpen={isOpen} className={cn(!isWarning && 'text-muted-foreground')} />
      </button>
      <Folding isOpen={isOpen}><div className={cn('divide-y', isWarning && 'px-4')}>{children}</div></Folding>
    </section>
  )
}

function StoreGroup({ name, items, children }: { name: string; items: ListItem[]; children: ReactNode }) {
  const left = items.filter((i) => statusOf(i.marks) === 'todo').length
  return <Fold title={name} count={left || undefined} icon={left === 0 ? <CheckIcon aria-label="All done" size={16} strokeWidth={3} className="text-link" /> : undefined}>{children}</Fold>
}

export function ForDinners({ names }: { names: string[] }) {
  if (names.length === 0) return null
  return (
    <span className="flex gap-[5px] text-sm text-muted-foreground">
      <Utensils aria-hidden size={14} className="mt-[3px] shrink-0" />
      {names.length <= 2 ? names.join(', ') : `${names[0]} + ${names.length - 1} more`}
    </span>
  )
}

/** "×3" for things you count, "454 g" for the rest, and nothing for a single one. */
export function shortAmount(item: ListItem): string {
  const text = measureText(item, 'exact')
  if (text === '1') return ''
  return /^\d+$/.test(text) ? `×${text}` : text
}

interface RowProps {
  item: ListItem
  view: ShoppingSnapshot
  isWaiting: boolean
}

/** Who bought or skipped it, and whether this phone still has to send that. */
function RowMarks({ item, view, isWaiting }: RowProps) {
  const mark = statusMark(item.marks)
  const person = mark && view.people.find((p) => p.userId === mark.userId)
  return (
    <>
      {person && <Avatar name={person.userId === view.me.userId ? 'You' : person.name} letter={person.name} position={person.position} isSmall />}
      {isWaiting && <CloudOff role="img" aria-label="Waiting to sync" size={17} className="shrink-0 text-star-line" />}
    </>
  )
}

const dinnersOf = (item: ListItem) => [...new Set(item.dinners.map((d) => d.name))]

function SkippedRow({ onPutBack, ...row }: RowProps & { onPutBack: () => void }) {
  return (
    <div className="flex min-h-[58px] items-center gap-3 px-4 py-[5px]">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-[7px] text-muted-foreground">{row.item.name}<RowMarks {...row} /></span>
        <ForDinners names={dinnersOf(row.item)} />
      </span>
      <Button look="outline" size="small" onClick={onPutBack} aria-label={`Put back ${row.item.name}`}>Put back</Button>
    </div>
  )
}

function ItemRow({ onAct, ...row }: RowProps & { onAct: (item: ListItem, kind: 'tick' | 'skip' | 'clear') => void }) {
  const { item, view } = row
  const isPurchased = statusOf(item.marks) === 'purchased'
  const amount = shortAmount(item)
  return (
    <SwipeRow
      right={{ label: isPurchased ? 'Put back' : 'Purchased', icon: isPurchased ? Undo2 : CheckIcon, className: 'bg-primary text-white', run: () => onAct(item, isPurchased ? 'clear' : 'tick') }}
      left={{ label: 'Skip', icon: Ban, className: 'bg-foreground text-background', run: () => onAct(item, 'skip') }}
    >
      <div className="flex min-h-[58px] items-center gap-2 py-[5px]">
        <CheckBox label={item.name} isOn={isPurchased} onChange={() => onAct(item, isPurchased ? 'clear' : 'tick')} />
        <Link href={`/trip?id=${view.trip.id}&item=${item.id}`} draggable={false} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-inherit no-underline">
          <span className="flex min-w-0 flex-1 flex-col gap-px">
            <span className="flex flex-wrap items-center gap-x-[7px]">
              <span className={cn(isPurchased ? 'text-muted-foreground line-through' : 'font-medium')}>{item.name}</span>
              {amount && <span className={cn('font-semibold', isPurchased ? 'text-muted-foreground' : 'text-link')}>{amount}</span>}
              {item.isOptional && <span className="text-sm text-muted-foreground">optional</span>}
              <RowMarks {...row} />
            </span>
            <ForDinners names={dinnersOf(item)} />
            {item.cheaper && !isPurchased && <span className="mt-0.5 self-start rounded-md bg-warning px-1.5 py-px text-sm font-medium text-warning-foreground">{cheaperText(item.cheaper)}</span>}
          </span>
          <span className={cn('money text-[15px] font-medium', isPurchased && 'text-muted-foreground')}>{item.quotedCents === null ? <span aria-label="No price">–</span> : formatMoney(item.quotedCents)}</span>
          <ChevronRight aria-hidden size={20} className="shrink-0 text-muted-foreground" />
        </Link>
        {/* A mouse cannot swipe. */}
        <IconButton icon={Ban} label={`Skip ${item.name}`} className="-mr-3 hidden text-muted-foreground pointer-fine:flex" onClick={() => onAct(item, 'skip')} />
      </div>
    </SwipeRow>
  )
}

const cheaperText = ({ cents, quantity, store, boughtOn }: NonNullable<ListItem['cheaper']>) => `${formatMoney(cents)}${quantity && ` for ${quantity}`} at ${store}, ${monthDay(boughtOn)}`

const listed = (names: string[]) => names.map((n) => n.toLowerCase()).join(', ')

/** Nothing on the list changes by itself, because someone may be in the store with it. */
function ListChanges({ changes, tripId }: { changes: NonNullable<ReturnType<typeof listChangesOf>>; tripId: string }) {
  const remake = useChange('remakeList')
  const answer = useChange('answerCheck')
  const isBusy = remake.isBusy || answer.isBusy
  const lines = ([['Add', changes.add], ['Change', changes.change], ['Remove', changes.remove]] as const).filter(([, names]) => names.length > 0)
  return (
    <section aria-label="Dinners changed" className="order-2 flex flex-col gap-3 rounded-[14px] border border-warning-border bg-card p-4">
      <div>
        <h2 className="font-semibold">Dinners changed</h2>
        {lines.map(([what, names]) => <p key={what} className="text-[15px] text-muted-foreground">{what} {listed(names)}</p>)}
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <Button look="outline" size="small" disabled={isBusy} onClick={async () => {
          for (const key of changes.keys) if (!(await answer.run({ tripId, key, answer: 'ignore' }))) break
          await shoppingStore(tripId).sync()
        }}>Not now</Button>
        <Button size="small" disabled={isBusy} onClick={async () => {
          await remake.run({ tripId, keys: changes.keys })
          await shoppingStore(tripId).sync()
        }}>Update list</Button>
      </div>
    </section>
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
  const isBusy = answer.isBusy || merge.isBusy
  const reply = (value: 'ignore' | 'yes' | 'no') => void answer.run({ tripId, key: check.key, answer: value }).then(() => shoppingStore(tripId).sync())
  const then = (done: Promise<unknown>) => void done.then(() => shoppingStore(tripId).sync())
  const button = (label: string, run: () => void) => <Button look="outline" size="small" disabled={isBusy} onClick={run} aria-label={`${label}: ${check.title}`}>{label}</Button>

  const actions: Partial<Record<Check['kind'], () => ReactNode>> = {
    duplicate: () => check.kind === 'duplicate' && button('Merge', () => then(merge.run({ itemId: check.itemId, otherId: check.otherId }))),
    ask: () => <>{button('Yes', () => reply('yes'))}{button('No', () => reply('no'))}</>,
    'not-on-receipt': () => <>{button('Bought', () => reply('yes'))}{button('Not bought', () => reply('no'))}</>,
    'no-price': () => check.kind === 'no-price' && button('Add price', () => go(`/trip?id=${tripId}&item=${check.itemId}`)),
  }
  const isQuestion = check.kind === 'ask' || check.kind === 'not-on-receipt'
  return (
    <div className="flex min-h-15 flex-wrap items-center justify-end gap-2 py-2">
      <span className="flex min-w-[45%] flex-1 flex-col">
        <span className="font-medium">{check.title}</span>
        {'dinner' in check && check.dinner && <ForDinners names={[check.dinner]} />}
      </span>
      {actions[check.kind]?.()}
      {!isQuestion && <IconButton icon={X} label={`Ignore: ${check.title}`} disabled={isBusy} className="-mr-3 -ml-2 text-muted-foreground" onClick={() => reply('ignore')} />}
    </div>
  )
}

const AddBar = ({ store }: { store: ShoppingStore }) => (
  <div className="bottom-bar pt-3 pb-[max(14px,calc(env(safe-area-inset-bottom)-10px))]">
    <AddItem store={store} className={cn(PAGE, 'px-5')} />
  </div>
)

