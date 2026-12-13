'use client'

import type { QueryResult } from '@planner/core'
import { foodKey, PLACES, shortDate, weekdayNumber, type Place } from '@planner/core/domain'
import { ChevronDown, Plus } from 'lucide-react'
import { useState } from 'react'
import { useChange, useRead } from '@/client/api'
import { toast } from '@/client/toast'
import { Body, Empty, Head, Nav, Screen, Waiting } from '@/components/parts'
import { Badge, Button, Chips, Choose, cn, Field, Forward, Input, Row, Rows, SearchField, Segments, Sheet, StepperRow } from '@/components/ui'
import { DatePick } from './trips'

type Item = QueryResult<'pantry'>['items'][number]
const FILTERS = ['All', 'Low', 'Use soon'] as const
const placeOptions = PLACES.map((p) => ({ value: p, label: p }))

const LEVELS = ['In stock', 'Low', 'Out'] as const
const LEVEL = { 'In stock': 'in', Low: 'low', Out: 'out' } as const
const TRACK = ['Dinners', 'In or low'] as const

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
          <SearchField label="Search pantry" value={search} onChange={setSearch} />
          <Chips label="Show" options={FILTERS} value={filter} onChange={setFilter} />
          {PLACES.map((place) => {
            const list = shown.filter((i) => i.place === place)
            return list.length > 0 && <PlaceGroup key={place} place={place} items={list} onOpen={setOpenId} />
          })}
          {shown.length === 0 && <Empty>{items.length === 0 ? 'Nothing in the pantry yet. What you buy shows up here.' : 'Nothing matches.'}</Empty>}
          <Button look="outline" icon={Plus} onClick={() => setIsAdding(true)}>Add an item</Button>
        </Body>
      ) : <Waiting error={error} onRetry={refetch} />}
      <Nav at="Home" />
      {open && <StockSheet key={open.id} item={open} onClose={() => setOpenId(undefined)} />}
      {isAdding && <AddSheet onClose={() => setIsAdding(false)} />}
    </Screen>
  )
}

function PlaceGroup({ place, items, onOpen }: { place: Place; items: Item[]; onOpen: (id: string) => void }) {
  const [isOpen, setIsOpen] = useState(true)
  return (
    <section aria-label={place}>
      <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className="flex h-12 w-full items-center gap-2 rounded-[10px] bg-muted px-3 text-left">
        <span className="flex-1 font-semibold">{place}</span>
        {!isOpen && <span className="text-[15px] font-medium text-muted-foreground">{items.length}</span>}
        <ChevronDown aria-hidden size={18} className={cn('text-muted-foreground', isOpen && 'rotate-180')} />
      </button>
      {isOpen && (
        <div className="divide-y">
          {items.map((i) => (
            <Row key={i.id} onClick={() => onOpen(i.id)} className="min-h-13 gap-2">
              <span className="flex-1 font-medium">{i.name}</span>
              {i.isUseSoon && <Badge look="warning">Use by {shortDate(i.bestBefore!).split(', ')[1]}</Badge>}
              {i.trackBy === 'dinners' ? <span className="money text-[15px] font-medium">{i.dinnersLeft} dinner{i.dinnersLeft === 1 ? '' : 's'}</span> : i.level === 'low' ? <Badge look="warning">Low</Badge> : <span className="text-[15px] text-muted-foreground">In stock</span>}
              <Forward />
            </Row>
          ))}
        </div>
      )}
    </section>
  )
}

function StockSheet({ item, onClose }: { item: Item; onClose: () => void }) {
  const setStock = useChange('setPantryStock')
  const update = useChange('updatePantryItem')
  const isCounted = item.trackBy === 'dinners'
  return (
    <Sheet title={item.name} sub={item.bestBefore ? `Best before ${shortDate(item.bestBefore)}` : undefined} isOpen onClose={onClose}>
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
      {isCounted ? (
        <StepperRow label="Dinners left" value={item.dinnersLeft} min={1} onChange={(dinnersLeft) => void setStock.run({ pantryItemId: item.id, dinnersLeft })} />
      ) : (
        <Segments label="Stock" options={LEVELS.slice(0, 2)} value={item.level === 'low' ? 'Low' : 'In stock'} onChange={(level) => void setStock.run({ pantryItemId: item.id, level: LEVEL[level] })} />
      )}
      <div className="flex items-center gap-3">
        <span className="flex-1 font-medium">Track by</span>
        <Segments isCompact label="Track by" options={TRACK} value={isCounted ? 'Dinners' : 'In or low'} onChange={async (next) => {
          const trackBy = next === 'Dinners' ? 'dinners' : 'level'
          if (trackBy === item.trackBy) return
          if (await update.run({ pantryItemId: item.id, trackBy })) await setStock.run({ pantryItemId: item.id, ...(trackBy === 'dinners' ? { dinnersLeft: 1 } : { level: 'in' }) })
        }} />
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <Field label="Where"><Choose label="Where" value={item.place as Place} options={placeOptions} onChange={(place) => void update.run({ pantryItemId: item.id, place })} /></Field>
        <div className="flex flex-col gap-1.5"><span className="text-[15px] font-medium">Best before</span><DatePick label="Best before" className="h-12 w-full" value={item.bestBefore ?? ''} onChange={(bestBefore) => void update.run({ pantryItemId: item.id, bestBefore })} /></div>
      </div>
      <Button look="outline" disabled={setStock.isBusy} onClick={async () => {
        if (!(await setStock.run({ pantryItemId: item.id, ...(isCounted ? { dinnersLeft: 0 } : { level: 'out' }) }))) return
        onClose()
        toast(`${item.name} used up`, { label: 'Undo', run: () => void setStock.run({ pantryItemId: item.id, ...(isCounted ? { dinnersLeft: item.dinnersLeft } : { level: item.level }) }) })
      }}>Used up</Button>
    </Sheet>
  )
}

function AddSheet({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const [place, setPlace] = useState<Place>('Fridge')
  const [track, setTrack] = useState<(typeof TRACK)[number]>('Dinners')
  const [dinnersLeft, setDinnersLeft] = useState(1)
  const [bestBefore, setBestBefore] = useState('')
  const add = useChange('addPantryItem')
  return (
    <Sheet title="Add to the pantry" isOpen onClose={onClose}>
      <form className="flex flex-col gap-[18px]" onSubmit={async (event) => {
        event.preventDefault()
        if (await add.run({ name, place, bestBefore: bestBefore || null, ...(track === 'Dinners' ? { trackBy: 'dinners', dinnersLeft } : { trackBy: 'level', level: 'in' }) })) onClose()
      }}>
        <Field label="Name"><Input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="Where"><Choose label="Where" value={place} options={placeOptions} onChange={setPlace} /></Field>
          <div className="flex flex-col gap-1.5"><span className="text-[15px] font-medium">Best before</span><DatePick label="Best before" className="h-12 w-full" value={bestBefore} onChange={setBestBefore} /></div>
        </div>
        <div className="flex items-center gap-3"><span className="flex-1 font-medium">Track by</span><Segments isCompact label="Track by" options={TRACK} value={track} onChange={setTrack} /></div>
        {track === 'Dinners' && <StepperRow label="Dinners left" value={dinnersLeft} min={1} onChange={setDinnersLeft} />}
        <Button type="submit" disabled={add.isBusy}>Save</Button>
      </form>
    </Sheet>
  )
}
