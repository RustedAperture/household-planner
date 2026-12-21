'use client'

import type { QueryResult } from '@planner/core'
import { foodKey, PLACES, weekdayNumber, type Place } from '@planner/core/domain'
import { Plus } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useState } from 'react'
import { undo, useChange, useRead } from '@/client/api'
import { toast } from '@/client/toast'
import { Body, Empty, Head, Nav, Screen, Waiting } from '@/components/parts'
import { Button, Chips, Choose, cn, Field, FoldArrow, Folding, Forward, Input, Row, Rows, SearchField, Segments, Sheet, Stepper, StepperRow, Thumb } from '@/components/ui'
import { BatchEstimate } from './recipe-parts'

type Item = QueryResult<'pantry'>['items'][number]
const FILTERS = ['All', 'Low', 'Use soon'] as const
const placeOptions = PLACES.map((p) => ({ value: p, label: p }))

const LEVELS = [{ value: 'in', label: 'In' }, { value: 'low', label: 'Low' }, { value: 'out', label: 'Out' }] as const
const FRESH = ['Good', 'Use soon'] as const
const TRACK = ['Dinners', 'In or low'] as const
const TRACK_BATCH = ['Servings', 'In or low'] as const
const TRACK_MEALS = ['Meals', 'In or low'] as const

const stockUnit = (item: Item) => item.mealSize ? 'Meals' : item.isBatch ? 'Servings' : 'Dinners'
const stockScale = (item: Item) => item.isBatch ? item.mealSize ?? 1 : 1

export function Pantry() {
  const { data, error, refetch } = useRead('pantry')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('All')
  const [openId, setOpenId] = useState<string>()
  const [isAdding, setIsAdding] = useState(false)
  const items = data?.items ?? []
  const shown = items.filter((i) => foodKey(i.name).includes(foodKey(search)) && (filter === 'All' || (filter === 'Low' ? i.level === 'low' : i.isUseSoon)))
  const open = items.find((i) => i.id === openId)
  return (
    <Screen>
      <Head group="Home" at="Pantry" />
      {data ? (
        <Body className="gap-3">
          <div className="flex gap-2.5">
            <div className="min-w-0 flex-1"><SearchField label="Search pantry" value={search} onChange={setSearch} /></div>
            <Button look="outline" icon={Plus} aria-label="Add an item" onClick={() => setIsAdding(true)}>New</Button>
          </div>
          <Chips label="Show" options={FILTERS} value={filter} onChange={setFilter} />
          {data.usualServings === null && items.some((i) => i.isBatch) && <Button look="outline" href="/settings/weekly">Set household size for meal counts</Button>}
          <PantryGroup isWarning title="Use soon" items={shown.filter((i) => i.isUseSoon)} onOpen={setOpenId} />
          {PLACES.map((place) => <PantryGroup key={place} title={place} items={shown.filter((i) => i.place === place && !i.isUseSoon)} onOpen={setOpenId} />)}
          {shown.length === 0 && <Empty>{items.length === 0 ? 'Nothing in the pantry yet. What you buy shows up here.' : 'Nothing matches.'}</Empty>}
        </Body>
      ) : <Waiting error={error} onRetry={refetch} />}
      <Nav at="Home" />
      <AnimatePresence>
      {open && <StockSheet key={open.id} item={open} onClose={() => setOpenId(undefined)} />}
      {isAdding && <AddSheet key="add" items={items} onClose={() => setIsAdding(false)} onAdded={(id) => { setIsAdding(false); setOpenId(id) }} />}
      </AnimatePresence>
    </Screen>
  )
}

function PantryGroup({ title, items, isWarning, onOpen }: { title: string; items: Item[]; isWarning?: boolean; onOpen: (id: string) => void }) {
  const [isOpen, setIsOpen] = useState(true)
  if (items.length === 0) return null
  return (
    <section aria-label={title} className={cn('overflow-hidden rounded-[14px] border bg-card', isWarning && 'border-warning-border')}>
      <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className={cn('flex h-12 w-full items-center gap-2 px-4 text-left', isWarning ? 'bg-warning text-warning-foreground' : 'bg-muted')}>
        <span className="flex-1 font-semibold">{title}</span>
        <span className={cn('text-[15px] font-medium', !isWarning && 'text-muted-foreground')}>{items.length}</span>
        <FoldArrow isOpen={isOpen} />
      </button>
      <Folding isOpen={isOpen}><div className="two-up divide-y px-4">{items.map((i) => <PantryRow key={i.id} item={i} onOpen={() => onOpen(i.id)} />)}</div></Folding>
    </section>
  )
}

function useStock(item: Item) {
  const stock = useChange('setPantryStock')
  const set = async (next: { dinnersLeft: number } | { level: 'in' | 'low' | 'out' }) => {
    const done = await stock.run({ pantryItemId: item.id, ...next })
    const isGone = 'dinnersLeft' in next ? next.dinnersLeft === 0 : next.level === 'out'
    if (done && isGone) toast(`${item.name} used up`, { label: 'Undo', run: () => void undo(done.id) })
    return done !== null
  }
  return { set, isBusy: stock.isBusy }
}

function PantryRow({ item, onOpen }: { item: Item; onOpen: () => void }) {
  const { set } = useStock(item)
  return (
    <div className="flex min-h-15 items-center gap-3 py-1.5">
      <button type="button" onClick={onOpen} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center text-left font-medium">
        {item.name}
        {item.batchEstimate && <span className="text-sm text-link">Review meal count</span>}
      </button>
      {item.trackBy === 'dinners' ? (
        <Stepper isSmall isFractional={item.isBatch && item.mealSize === null} step={item.mealSize ? 0.5 : 1}
          label={`${stockUnit(item)} of ${item.name}`} value={item.dinnersLeft / stockScale(item)}
          onChange={(count) => set({ dinnersLeft: count * stockScale(item) })} />
      ) : (
        <span role="radiogroup" aria-label={`Stock of ${item.name}`} className="flex rounded-[10px] bg-track p-[3px]">
          {LEVELS.map(({ value, label }) => (
            <button key={value} type="button" role="radio" aria-checked={value === item.level} onClick={() => value !== item.level && void set({ level: value })} className={cn('relative h-10 min-w-11 rounded-lg px-2 text-[15px] font-medium', value !== item.level ? 'text-muted-foreground' : value === 'low' && 'text-warning-foreground')}>
              <Thumb isOn={value === item.level} className={cn('rounded-lg', value === 'low' && 'bg-warning shadow-none')} />
              <span className="relative">{label}</span>
            </button>
          ))}
        </span>
      )}
    </div>
  )
}

function StockSheet({ item, onClose }: { item: Item; onClose: () => void }) {
  const { set, isBusy } = useStock(item)
  const update = useChange('updatePantryItem')
  const isCounted = item.trackBy === 'dinners'
  // A batch can be down to part of a serving, so its last step lands on that part rather than stopping at one.
  const lowest = item.mealSize ? 0 : item.isBatch ? item.dinnersLeft % 1 || 1 : 1
  return (
    <Sheet title={item.name} isOpen onClose={onClose}>
      {item.usedBy.length > 0 && (
        <Rows>
          {item.usedBy.map((u) => (
            <Row key={u.plannedId} href={`/dinner?planned=${u.plannedId}`} className="min-h-12 gap-2">
              <span className="w-14 shrink-0 text-sm font-medium text-muted-foreground">{weekdayNumber(u.day)}</span>
              <span className="flex-1 font-medium">{u.name}</span>
              <Forward />
            </Row>
          ))}
        </Rows>
      )}
      {item.batchEstimate && <BatchEstimate key={item.batchEstimate.portions + ':' + item.batchEstimate.size} pantryItemId={item.id} estimate={item.batchEstimate} />}
      {isCounted ? (
        <StepperRow label={`${stockUnit(item)} left`} isFractional={item.isBatch && item.mealSize === null} step={item.mealSize ? 0.5 : 1}
          value={item.dinnersLeft / stockScale(item)} min={lowest} onChange={(count) => set({ dinnersLeft: count * stockScale(item) })} />
      ) : (
        <Segments label="Stock" options={['In stock', 'Low'] as const} value={item.level === 'low' ? 'Low' : 'In stock'} onChange={(level) => void set({ level: level === 'Low' ? 'low' : 'in' })} />
      )}
      <Segments label="Freshness" options={FRESH} value={item.isUseSoon ? 'Use soon' : 'Good'} onChange={(fresh) => void update.run({ pantryItemId: item.id, isUseSoon: fresh === 'Use soon' })} />
      <div className="flex items-center gap-3">
        <span className="flex-1 font-medium">Track by</span>
        <Segments isCompact label="Track by" options={item.mealSize ? TRACK_MEALS : item.isBatch ? TRACK_BATCH : TRACK} value={isCounted ? stockUnit(item) : 'In or low'} onChange={async (next) => {
          const trackBy = next === 'In or low' ? 'level' : 'dinners'
          if (trackBy === item.trackBy) return
          if (await update.run({ pantryItemId: item.id, trackBy })) await set(trackBy === 'dinners' ? { dinnersLeft: 1 } : { level: 'in' })
        }} />
      </div>
      <Field label="Where"><Choose label="Where" value={item.place as Place} options={placeOptions} onChange={(place) => void update.run({ pantryItemId: item.id, place })} /></Field>
      <div className="grid grid-cols-2 gap-2.5">
        <Button look="outline" disabled={isBusy} onClick={async () => { if (await set(isCounted ? { dinnersLeft: 0 } : { level: 'out' })) onClose() }}>Used up</Button>
        <Button onClick={onClose}>Done</Button>
      </div>
    </Sheet>
  )
}

/** Only the name is needed here. The rest is on the item itself, which opens next. */
function AddSheet({ items, onClose, onAdded }: { items: Item[]; onClose: () => void; onAdded: (pantryItemId: string) => void }) {
  const [name, setName] = useState('')
  const add = useChange('addPantryItem')
  return (
    <Sheet title="Add to the pantry" isOpen onClose={onClose}>
      <form className="flex flex-col gap-[18px]" onSubmit={async (event) => {
        event.preventDefault()
        const here = items.find((i) => foodKey(i.name) === foodKey(name))
        if (here) return onAdded(here.id)
        const done = await add.run({ name })
        if (done) onAdded(done.value.pantryItemId)
      }}>
        <Field label="Name"><Input autoFocus required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Button type="submit" disabled={add.isBusy}>Next</Button>
      </form>
    </Sheet>
  )
}
