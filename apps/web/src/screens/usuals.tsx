'use client'

import type { QueryResult } from '@planner/core'
import { shortDate } from '@planner/core/domain'
import { Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import { undo, useChange, useRead } from '@/client/api'
import { go } from '@/client/router'
import { toast } from '@/client/toast'
import { Empty, Photo, PhotoButton, Waiting } from '@/components/parts'
import { Badge, Button, CheckBox, Field, Forward, Input, Row, Rows, Section, Sheet, WordList, Words } from '@/components/ui'

type Usuals = QueryResult<'usuals'>
type Usual = Usuals['items'][number]
type Food = Usual['own']
export type UsualArea = Usual['area']

const lower = (names: string[]) => names.join(', ').toLowerCase()
const needs = (kind: Usual['kinds'][number]) => (kind.missing.length === 0 ? 'Ready to make' : `Needs ${lower(kind.missing)}`)
const stockText = ({ stock }: Food) => (!stock ? '' : stock.level === 'low' && stock.trackBy === 'level' ? 'Low' : 'At home')

/** The breakfasts or snacks to pick from by mood. */
export function UsualList({ area }: { area: UsualArea }) {
  const { data, error, refetch } = useRead('usuals')
  const [open, setOpen] = useState<{ id: string; show: 'item' | 'add' | 'edit' }>()
  if (!data) return <Waiting error={error} onRetry={refetch} />
  const items = data.items.filter((u) => u.area === area)
  const opened = items.find((u) => u.id === open?.id)
  const close = () => setOpen(undefined)
  return (
    <>
      <ul className="divide-y">
        {items.map((u) => (
          <li key={u.id} className="flex min-h-19 items-center gap-3 py-2">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setOpen({ id: u.id, show: 'item' })}>
              <Photo id={u.photoId} alt="" className="size-15" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium">{u.name}</span>
                {u.kinds.length === 0 && <span className="text-sm text-muted-foreground">{stockText(u.own) || 'Not at home'}</span>}
                {u.kinds.map((k) => <span key={k.name} className="text-sm text-muted-foreground">{k.name}: {needs(k).toLowerCase()}</span>)}
              </span>
            </button>
            {u.kinds.length === 0 && u.own.isOnList ? <Badge>On the list</Badge> : <AddButton usual={u} trip={data.trip} onAsk={() => setOpen({ id: u.id, show: 'add' })} />}
          </li>
        ))}
      </ul>
      {items.length === 0 && <Empty>{area === 'Breakfast' ? 'No breakfasts yet.' : 'No snacks yet.'}</Empty>}
      <Button look="outline" icon={Plus} onClick={() => setOpen({ id: 'new', show: 'edit' })}>{area === 'Breakfast' ? 'Add a breakfast' : 'Add a snack'}</Button>
      {open?.show === 'item' && opened && <UsualSheet usual={opened} onEdit={() => setOpen({ id: opened.id, show: 'edit' })} onClose={close} />}
      {open?.show === 'add' && opened && <AddSheet usual={opened} trip={data.trip} onClose={close} />}
      {open?.show === 'edit' && <EditSheet area={area} usual={opened} onClose={close} />}
    </>
  )
}

function useAdd(trip: Usuals['trip']) {
  const { run, isBusy } = useChange('addFoods')
  const add = async (foods: string[]) => {
    if (!trip) {
      go(`/trips/new?foods=${encodeURIComponent(JSON.stringify(foods))}`)
      return true
    }
    const done = await run({ tripId: trip.id, foods })
    if (done) toast(`Added to the list for ${shortDate(trip.shopOn)}`, { label: 'Undo', run: () => void undo(done.id) })
    return done !== null
  }
  return { add, isBusy }
}

/** With no kinds to choose from, one tap is enough. */
function AddButton({ usual: u, trip, onAsk }: { usual: Usual; trip: Usuals['trip']; onAsk: () => void }) {
  const { add, isBusy } = useAdd(trip)
  return <Button look="outline" size="small" disabled={isBusy} aria-label={`Add ${u.name} to list`} onClick={() => (u.kinds.length > 0 ? onAsk() : void add([u.name]))}>Add to list</Button>
}

function AddSheet({ usual: u, trip, onClose }: { usual: Usual; trip: Usuals['trip']; onClose: () => void }) {
  const [foods, setFoods] = useState<Food[]>()
  const [picked, setPicked] = useState<string[]>([])
  const { add, isBusy } = useAdd(trip)
  const choose = (chosen: Food[]) => {
    setFoods(chosen)
    setPicked(chosen.filter((f) => !f.isAtHome && !f.isOnList).map((f) => f.name))
  }
  return (
    <Sheet title={u.name} sub={!trip ? 'No open trip' : `For ${shortDate(trip.shopOn)}`} isOpen onClose={onClose}>
      {!foods ? (
        <Rows>
          <Row onClick={() => choose([u.own])}><Words title={`Just ${u.name.toLowerCase()}`} /><Forward /></Row>
          {u.kinds.map((k) => <Row key={k.name} onClick={() => choose(k.foods)}><Words title={k.name} sub={needs(k)} /><Forward /></Row>)}
        </Rows>
      ) : (
        <>
          <Rows>
            {foods.map((f) => (
              <Row key={f.name} className="gap-2">
                {!f.isOnList && <CheckBox label={f.name} isOn={picked.includes(f.name)} onChange={() => setPicked(picked.includes(f.name) ? picked.filter((p) => p !== f.name) : [...picked, f.name])} />}
                <Words title={f.name} sub={stockText(f)} />
                {f.isOnList && <Badge>On the list</Badge>}
              </Row>
            ))}
          </Rows>
          <Button disabled={isBusy || picked.length === 0} onClick={async () => { if (await add(picked)) onClose() }}>{trip ? 'Add to list' : 'Start a trip with these'}</Button>
        </>
      )}
    </Sheet>
  )
}

function UsualSheet({ usual: u, onEdit, onClose }: { usual: Usual; onEdit: () => void; onClose: () => void }) {
  const setStock = useChange('setPantryStock')
  const atHome = [...new Map([u.own, ...u.kinds.flatMap((k) => k.foods)].flatMap((f) => (f.stock ? [[f.stock.pantryItemId, f] as const] : []))).values()]
  const useUp = async ({ name, stock }: Food) => {
    const { pantryItemId, trackBy, dinnersLeft, level } = stock!
    const isCounted = trackBy === 'dinners'
    if (!(await setStock.run({ pantryItemId, ...(isCounted ? { dinnersLeft: 0 } : { level: 'out' }) }))) return
    toast(`${name} used up`, { label: 'Undo', run: () => void setStock.run({ pantryItemId, ...(isCounted ? { dinnersLeft: dinnersLeft! } : { level: level! }) }) })
  }
  return (
    <Sheet title={u.name} isOpen onClose={onClose}>
      {u.photoId && <Photo id={u.photoId} alt="" className="h-40 w-full" />}
      {u.kinds.length > 0 && <Rows>{u.kinds.map((k) => <Row key={k.name}><Words title={k.name} sub={needs(k)} /></Row>)}</Rows>}
      <Section title="At home">
        {atHome.length === 0 ? <p className="text-muted-foreground">Nothing at home.</p> : (
          <Rows>
            {atHome.map((f) => (
              <Row key={f.name}>
                <Words title={f.name} sub={stockText(f)} />
                <Button look="outline" size="small" disabled={setStock.isBusy} aria-label={`${f.name} used up`} onClick={() => void useUp(f)}>Used up</Button>
              </Row>
            ))}
          </Rows>
        )}
      </Section>
      <Button look="outline" icon={Pencil} onClick={onEdit}>Edit</Button>
    </Sheet>
  )
}

function EditSheet({ area, usual, onClose }: { area: UsualArea; usual?: Usual; onClose: () => void }) {
  const [usualId] = useState(() => usual?.id ?? crypto.randomUUID())
  const [name, setName] = useState(usual?.name ?? '')
  const [photoId, setPhotoId] = useState(usual?.photoId ?? null)
  const [kinds, setKinds] = useState(() => (usual?.kinds ?? []).map((k) => ({ name: k.name, foods: k.foods.map((f) => f.name) })))
  const save = useChange('saveUsual')
  const remove = useChange('removeUsual')
  const setKind = (index: number, patch: Partial<(typeof kinds)[number]>) => setKinds((all) => all.map((k, i) => (i === index ? { ...k, ...patch } : k)))
  const isComplete = name.trim() !== '' && kinds.every((k) => k.name.trim() && k.foods.length > 0)
  return (
    <Sheet title={usual?.name ?? (area === 'Breakfast' ? 'Add a breakfast' : 'Add a snack')} isOpen onClose={onClose}>
      <Field label="Name"><Input maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      {photoId && <Photo id={photoId} alt="" className="h-40 w-full" />}
      <PhotoButton kind="dinner" label={photoId ? 'Change photo' : 'Add a photo'} onPhoto={setPhotoId} />
      {kinds.map((k, i) => (
        <Section key={i} title={k.name || `Kind ${i + 1}`} className="rounded-[14px] border bg-card p-4">
          <Field label="Name of this kind"><Input maxLength={120} value={k.name} onChange={(e) => setKind(i, { name: e.target.value })} /></Field>
          <WordList label="Things to buy" values={k.foods} onChange={(foods) => setKind(i, { foods })} />
          <Button look="danger" size="small" onClick={() => setKinds(kinds.filter((_, at) => at !== i))}>Remove this kind</Button>
        </Section>
      ))}
      <Button look="outline" icon={Plus} onClick={() => setKinds([...kinds, { name: '', foods: name.trim() ? [name.trim()] : [] }])}>Add a kind</Button>
      <Button disabled={save.isBusy || !isComplete} onClick={async () => { if (await save.run({ usualId, area, name, kinds, photoId })) onClose() }}>Save</Button>
      {usual && <Button look="danger" disabled={remove.isBusy} onClick={async () => {
        const done = await remove.run({ usualId })
        if (!done) return
        onClose()
        toast(`${usual.name} removed`, { label: 'Undo', run: () => void undo(done.id) })
      }}>{area === 'Breakfast' ? 'Remove breakfast' : 'Remove snack'}</Button>}
    </Sheet>
  )
}
