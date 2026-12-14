'use client'

import type { MutationInputs, QueryResult } from '@planner/core'
import { foodKey, WEEK } from '@planner/core/domain'
import { GripVertical, Plus, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useChange } from '@/client/api'
import { back } from '@/client/router'
import { Body, Column, Columns, DinnerTag, Empty, Footer } from '@/components/parts'
import { Badge, Button, Chips, cn, Field, Forward, IconButton, Input, Row, Rows, SearchField, Section, Sheet, Stepper, StepperRow, SwitchRow, WordList, Words } from '@/components/ui'
import { SettingsScreen } from './settings'

type SettingsData = QueryResult<'settings'>
const FILTERS = ['All', 'Keep on hand'] as const

export const PreferredItems = () => <SettingsScreen title="Preferred items">{(data) => <ItemList items={data.items} />}</SettingsScreen>

function ItemList({ items }: { items: SettingsData['items'] }) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('All')
  const [openId, setOpenId] = useState<string>()
  const shown = items.filter((i) => foodKey([i.name, ...i.prefer].join(' ')).includes(foodKey(search)) && (filter === 'All' || i.keepOnHand > 0))
  return (
    <Body className="gap-3.5">
      <SearchField label="Search items" value={search} onChange={setSearch} />
      <Chips label="Show" options={FILTERS} value={filter} onChange={setFilter} />
      {shown.length > 0 ? (
        <Rows className="two-up">
          {shown.map((i) => (
            <Row key={i.id} onClick={() => setOpenId(i.id)}>
              <Words title={i.name} sub={[i.prefer.join(', '), i.avoid.length > 0 && `not ${i.avoid.join(', ')}`].filter(Boolean).join(', ')} />
              {i.keepOnHand > 0 ? <Badge look="primary">Keep {i.keepOnHand}</Badge> : i.isOnlyPreferred && <Badge>Only</Badge>}
              <Forward />
            </Row>
          ))}
        </Rows>
      ) : <Empty>{items.length === 0 ? 'No preferred items yet.' : 'Nothing matches.'}</Empty>}
      <Button look="outline" icon={Plus} onClick={() => setOpenId('new')}>Add an item</Button>
      {openId && <ItemSheet key={openId} item={items.find((i) => i.id === openId)} onClose={() => setOpenId(undefined)} />}
    </Body>
  )
}

function ItemSheet({ item, onClose }: { item?: SettingsData['items'][number]; onClose: () => void }) {
  const [draft, setDraft] = useState(() => item ?? { id: crypto.randomUUID() as string, name: '', prefer: [], avoid: [], isOnlyPreferred: false, keepOnHand: 0 })
  const save = useChange('savePreferredItem')
  const remove = useChange('removePreferredItem')
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }))
  return (
    <Sheet title={item?.name ?? 'Add an item'} isOpen onClose={onClose}>
      <Field label="Name"><Input maxLength={120} value={draft.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <WordList label="Prefer" values={draft.prefer} onChange={(prefer) => set({ prefer })} />
      <WordList label="Avoid" values={draft.avoid} onChange={(avoid) => set({ avoid })} isPlain />
      <SwitchRow label="Never buy other brands" isOn={draft.isOnlyPreferred} onChange={(isOnlyPreferred) => set({ isOnlyPreferred })} />
      <StepperRow label="Keep on hand" value={draft.keepOnHand} max={50} onChange={(keepOnHand) => set({ keepOnHand })} />
      <Button disabled={save.isBusy || !draft.name.trim()} onClick={async () => {
        const { id: preferredItemId, ...input } = draft
        if (await save.run({ preferredItemId, ...input })) onClose()
      }}>Save</Button>
      {item && <Button look="danger" disabled={remove.isBusy} onClick={async () => { if (await remove.run({ preferredItemId: item.id })) onClose() }}>Remove item</Button>}
    </Sheet>
  )
}

export function PreferredStores() {
  const [openId, setOpenId] = useState<string>()
  return (
    <SettingsScreen title="Preferred stores">
      {({ stores }) => (
        <Body className="gap-3.5">
          {stores.length > 0 && (
            <Rows className="two-up">
              {stores.map((s) => <Row key={s.id} onClick={() => setOpenId(s.id)}><Words title={s.name} sub={s.bestFor} />{s.loyalty && <Badge>{s.loyalty}</Badge>}<Forward /></Row>)}
            </Rows>
          )}
          <Button look="outline" icon={Plus} onClick={() => setOpenId('new')}>Add a store</Button>
          {openId && <StoreSheet key={openId} store={stores.find((s) => s.id === openId)} onClose={() => setOpenId(undefined)} />}
        </Body>
      )}
    </SettingsScreen>
  )
}

function StoreSheet({ store, onClose }: { store?: SettingsData['stores'][number]; onClose: () => void }) {
  const [draft, setDraft] = useState(() => store ?? { id: crypto.randomUUID() as string, name: '', bestFor: '', loyalty: '' })
  const save = useChange('saveStore')
  const remove = useChange('removeStore')
  const set = (patch: Partial<typeof draft>) => setDraft({ ...draft, ...patch })
  return (
    <Sheet title={store?.name ?? 'Add a store'} isOpen onClose={onClose}>
      <form className="flex flex-col gap-[18px]" onSubmit={async (event) => {
        event.preventDefault()
        const { id: storeId, ...input } = draft
        if (await save.run({ storeId, ...input })) onClose()
      }}>
        <Field label="Name"><Input required maxLength={120} value={draft.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Best for"><Input maxLength={200} value={draft.bestFor} onChange={(e) => set({ bestFor: e.target.value })} /></Field>
        <Field label="Points program"><Input maxLength={60} value={draft.loyalty} onChange={(e) => set({ loyalty: e.target.value })} /></Field>
        <Button type="submit" disabled={save.isBusy}>Save</Button>
        {store && <Button look="danger" disabled={remove.isBusy} onClick={async () => { if (await remove.run({ storeId: store.id })) onClose() }}>Remove store</Button>}
      </form>
    </Sheet>
  )
}

export const Departments = () => <SettingsScreen title="Departments">{(data) => <DepartmentForm saved={data.departments} hidden={data.hiddenDepartments} nonFood={data.nonFoodDepartments} />}</SettingsScreen>

function DepartmentForm({ saved, hidden, nonFood }: { saved: string[]; hidden: string[]; nonFood: string[] }) {
  const [order, setOrder] = useState(saved)
  const [added, setAdded] = useState<Record<string, boolean>>({})
  const [isAdding, setIsAdding] = useState(false)
  const [drag, setDrag] = useState<{ from: number; startY: number; by: number; rowHeight: number } | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const save = useChange('setDepartments')
  const within = (place: number) => Math.min(order.length - 1, Math.max(0, place))
  const to = drag && within(drag.from + Math.round(drag.by / drag.rowHeight))
  const move = (from: number, place: number) => {
    const rest = order.filter((_, i) => i !== from)
    setOrder([...rest.slice(0, place), order[from]!, ...rest.slice(place)])
  }
  // The rows only look moved until the finger lifts. Moving the one under a finger in the page itself would end the drag.
  const shift = (i: number) => {
    if (!drag || to === null) return 0
    if (i === drag.from) return Math.min((order.length - 1 - i) * drag.rowHeight, Math.max(-i * drag.rowHeight, drag.by))
    if (i > drag.from && i <= to) return -drag.rowHeight
    return i < drag.from && i >= to ? drag.rowHeight : 0
  }
  return (
    <>
      <Body className="gap-3.5">
        <p className="text-muted-foreground">Drag them into the order you walk the store. Items in one you remove go under Other.</p>
        <ol ref={list} className="rounded-[14px] border bg-card select-none">
          {order.map((name, i) => (
            <li key={name} style={{ transform: `translateY(${shift(i)}px)` }} className={cn('flex h-13 items-center border-b bg-card pl-4 first:rounded-t-[14px] last:rounded-b-[14px] last:border-b-0', drag && (i === drag.from ? 'relative z-10 rounded-[14px] shadow-lg ring-2 ring-link' : 'transition-transform'))}>
              <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
              {name !== 'Other' && <IconButton icon={X} label={`Remove ${name}`} className="text-muted-foreground" onClick={() => setOrder(order.filter((o) => o !== name))} />}
              <button
                type="button"
                aria-label={`Move ${name}, ${i + 1} of ${order.length}`}
                className="flex h-full w-14 cursor-grab touch-none items-center justify-center text-muted-foreground"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId)
                  setDrag({ from: i, startY: e.clientY, by: 0, rowHeight: e.currentTarget.parentElement!.offsetHeight })
                }}
                onPointerMove={(e) => drag && setDrag({ ...drag, by: e.clientY - drag.startY })}
                onPointerUp={() => { if (drag && to !== null) move(drag.from, to); setDrag(null) }}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                  e.preventDefault()
                  const place = within(i + (e.key === 'ArrowUp' ? -1 : 1))
                  flushSync(() => move(i, place))
                  list.current!.children[place]!.querySelector('button')!.focus()
                }}
              ><GripVertical aria-hidden size={20} /></button>
            </li>
          ))}
        </ol>
        <Button look="outline" icon={Plus} onClick={() => setIsAdding(true)}>Add a department</Button>
      </Body>
      <Footer><Button disabled={save.isBusy} onClick={async () => { if (await save.run({ departments: order.map((name) => ({ name, isFood: added[name] })) })) back('/settings') }}>Save</Button></Footer>
      {isAdding && (
        <AddDepartment
          shown={order}
          removed={[...new Set([...saved, ...hidden])].filter((d) => !order.includes(d))}
          holdsFood={(name) => added[name] ?? !nonFood.includes(name)}
          onClose={() => setIsAdding(false)}
          onAdd={(name, isFood) => {
            setOrder(order.toSpliced(order.indexOf('Other'), 0, name))
            if (isFood !== undefined) setAdded({ ...added, [name]: isFood })
            setIsAdding(false)
          }}
        />
      )}
    </>
  )
}

function AddDepartment({ shown, removed, holdsFood, onAdd, onClose }: { shown: string[]; removed: string[]; holdsFood: (name: string) => boolean; onAdd: (name: string, isFood?: boolean) => void; onClose: () => void }) {
  const [typed, setTyped] = useState('')
  const isSame = (other: string) => other.toLowerCase() === typed.trim().toLowerCase()
  const name = removed.find(isSame) ?? typed.trim()
  // One that was removed starts out as it was.
  const [chosen, setChosen] = useState<boolean>()
  const isFood = chosen ?? holdsFood(name)
  const isShown = shown.some(isSame)
  return (
    <Sheet title="Add a department" isOpen onClose={onClose}>
      {removed.length > 0 && (
        <Section title="Put one back">
          <div className="flex flex-wrap gap-2">{removed.map((d) => <Button key={d} look="outline" size="small" icon={Plus} onClick={() => onAdd(d)}>{d}</Button>)}</div>
        </Section>
      )}
      <form className="flex flex-col gap-[18px]" onSubmit={(event) => {
        event.preventDefault()
        onAdd(name, isFood)
      }}>
        <Field label="Name" hint={isShown ? 'It is already in the list.' : undefined}><Input required maxLength={40} value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
        <div>
          <SwitchRow label="It holds food" isOn={isFood} onChange={setChosen} />
          <p className="text-sm text-muted-foreground">Food goes into the pantry once you buy it.</p>
        </div>
        <Button type="submit" disabled={!name || isShown}>Add</Button>
      </form>
    </Sheet>
  )
}

export const WeeklyPlan = () => <SettingsScreen title="Weekly plan">{(data) => <WeeklyForm data={data} />}</SettingsScreen>

function WeeklyForm({ data }: { data: SettingsData }) {
  const [counts, setCounts] = useState(data.dinnersPerWeek)
  const [gymDays, setGymDays] = useState<string[]>(data.gymDays)
  const [sources, setSources] = useState(data.favouriteSources)
  const [source, setSource] = useState('')
  const save = useChange('setWeeklyPlan')
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  const withTyped = () => (source.trim() && !sources.includes(source.trim()) ? [...sources, source.trim()] : sources)
  return (
    <>
      <Body>
        <Columns>
          <Column>
            <Section title="Dinners each week" side={<span className="text-sm text-muted-foreground">{total} of 7 days</span>}>
              <Rows>
                {(Object.keys(counts) as (keyof typeof counts)[]).map((type) => (
                  <Row key={type} className="min-h-[58px]"><DinnerTag type={type} /><span className="flex-1 font-medium">{type}</span><Stepper isSmall label={type} value={counts[type]} max={counts[type] + 7 - total} onChange={(count) => setCounts({ ...counts, [type]: count })} /></Row>
                ))}
              </Rows>
            </Section>
          </Column>
          <Column>
            <Section title="Gym days">
              <div role="group" aria-label="Gym days" className="grid grid-cols-7 gap-[5px]">
                {WEEK.map((day) => {
                  const isOn = gymDays.includes(day)
                  return <button key={day} type="button" aria-label={day} aria-pressed={isOn} onClick={() => setGymDays(isOn ? gymDays.filter((d) => d !== day) : [...gymDays, day])} className={cn('h-[46px] rounded-[10px] text-[15px] font-medium', isOn ? 'border-[1.5px] border-link bg-primary-soft text-link' : 'border bg-card')}>{day.slice(0, 3)}</button>
                })}
              </div>
            </Section>
            <Section title="Favourite sources">
              {sources.length > 0 && <Rows>{sources.map((s) => <Row key={s} className="min-h-[54px]"><span className="flex-1 font-medium">{s}</span><IconButton icon={X} label={`Remove ${s}`} className="-mr-2.5 text-muted-foreground" onClick={() => setSources(sources.filter((o) => o !== s))} /></Row>)}</Rows>}
              <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); setSources(withTyped()); setSource('') }}>
                <Input aria-label="Add a source" placeholder="Add a source" maxLength={120} value={source} onChange={(e) => setSource(e.target.value)} className="min-w-0 flex-1" />
                <Button type="submit" look="outline" size="icon" icon={Plus} aria-label="Add source" />
              </form>
            </Section>
          </Column>
        </Columns>
      </Body>
      <Footer><Button disabled={save.isBusy} onClick={async () => {
        if (await save.run({ dinnersPerWeek: counts, gymDays: WEEK.filter((d) => gymDays.includes(d)) as MutationInputs['setWeeklyPlan']['gymDays'], favouriteSources: withTyped() })) back('/settings')
      }}>Save</Button></Footer>
    </>
  )
}
