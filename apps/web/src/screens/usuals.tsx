'use client'

import type { MutationInputs, QueryResult } from '@planner/core'
import { breakfastFoods, foodKey, measureText, shortDate } from '@planner/core/domain'
import { Pencil, Plus } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useState } from 'react'
import { undo, useChange, useRead } from '@/client/api'
import { go, Link } from '@/client/router'
import { toast } from '@/client/toast'
import { Empty, Photo, Waiting } from '@/components/parts'
import { PhotoField } from '@/components/photo-field'
import { Badge, Button, CheckBox, Field, Forward, Input, Row, Rows, Section, Sheet, StepperRow, WordList, Words } from '@/components/ui'

type Usuals = QueryResult<'usuals'>
type Usual = Usuals['items'][number]
export type BreakfastItem = Extract<Usual, { area: 'Breakfast' }>
type Snack = Extract<Usual, { area: 'Snacks' }>
type Food = Snack['own']
type Stock = NonNullable<Food['stock']>
export type UsualArea = Usual['area']
type Trip = Usuals['trip']
type FoodToAdd = MutationInputs['addFoods']['foods'][number]

const lower = (names: string[]) => names.join(', ').toLowerCase()
/** "Ready to make", or what is missing. */
export const needs = ({ missing }: { missing: string[] }) => (missing.length === 0 ? 'Ready to make' : `Needs ${lower(missing)}`)
/** Only food tracked by level can be low. */
export const isLow = ({ stock }: { stock: Stock | null }) => stock?.level === 'low' && stock.trackBy === 'level'
const stockText = (food: Food) => (!food.stock ? '' : isLow(food) ? 'Low' : 'At home')

/** The breakfasts or snacks to pick from by mood. */
export function UsualList({ area }: { area: UsualArea }) {
  const { data, error, refetch } = useRead('usuals')
  if (!data) return <Waiting error={error} onRetry={refetch} />
  return area === 'Breakfast' ? <BreakfastList data={data} /> : <SnackList data={data} />
}

function BreakfastList({ data }: { data: Usuals }) {
  const [adding, setAdding] = useState<string>()
  const items = data.items.filter((u): u is BreakfastItem => u.area === 'Breakfast')
  const opened = items.find((u) => u.id === adding)
  return (
    <>
      <ul className="two-up divide-y rounded-[14px] border bg-card px-3.5">
        {items.map((u) => (
          <li key={u.id} className="flex min-h-19 items-center gap-3 py-2">
            <Link href={`/breakfast?id=${u.id}`} className="flex min-w-0 flex-1 items-center gap-3 text-inherit no-underline">
              <Photo id={u.photoId} alt="" className="size-15" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium">{u.name}</span>
                <span className="text-sm text-muted-foreground">{needs(u)}</span>
              </span>
            </Link>
            <Button look="outline" size="small" aria-label={`Add ${u.name} to list`} onClick={() => setAdding(u.id)}>Add to list</Button>
          </li>
        ))}
      </ul>
      {items.length === 0 && <Empty>No breakfasts yet.</Empty>}
      <Button look="outline" icon={Plus} href="/breakfast/edit">Add a breakfast</Button>
      <AnimatePresence>
      {opened && <AddBreakfast key="add" breakfast={opened} trip={data.trip} onClose={() => setAdding(undefined)} />}
      </AnimatePresence>
    </>
  )
}

function SnackList({ data }: { data: Usuals }) {
  const [open, setOpen] = useState<{ id: string; show: 'item' | 'add' | 'edit' }>()
  const items = data.items.filter((u): u is Snack => u.area === 'Snacks')
  const opened = items.find((u) => u.id === open?.id)
  const close = () => setOpen(undefined)
  return (
    <>
      <ul className="two-up divide-y rounded-[14px] border bg-card px-3.5">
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
      {items.length === 0 && <Empty>No snacks yet.</Empty>}
      <Button look="outline" icon={Plus} onClick={() => setOpen({ id: 'new', show: 'edit' })}>Add a snack</Button>
      <AnimatePresence>
      {open?.show === 'item' && opened && <UsualSheet key="item" usual={opened} onEdit={() => setOpen({ id: opened.id, show: 'edit' })} onClose={close} />}
      {open?.show === 'add' && opened && <AddSheet key="add" usual={opened} trip={data.trip} onClose={close} />}
      {open?.show === 'edit' && <EditSheet key="edit" usual={opened} onClose={close} />}
      </AnimatePresence>
    </>
  )
}

function useAdd(trip: Trip) {
  const { run, isBusy } = useChange('addFoods')
  const add = async (foods: FoodToAdd[]) => {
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

/** Marks food at home as used up, with an undo. */
export function useUsedUp() {
  const setStock = useChange('setPantryStock')
  const markUsedUp = async (name: string, stock: Stock) => {
    const done = await setStock.run({ pantryItemId: stock.pantryItemId, ...(stock.trackBy === 'dinners' ? { dinnersLeft: 0 } : { level: 'out' }) })
    if (done) toast(`${name} used up`, { label: 'Undo', run: () => void undo(done.id) })
  }
  return { markUsedUp, isBusy: setStock.isBusy }
}

/** Asks how many servings, then which of the foods that many need go on the list. */
export function AddBreakfast({ breakfast: b, trip, onClose }: { breakfast: BreakfastItem; trip: Trip; onClose: () => void }) {
  const [servings, setServings] = useState(2)
  const statuses = new Map(b.foods.map((f) => [foodKey(f.name), f]))
  const foods = breakfastFoods(b.recipes, servings).map((f) => ({ isAtHome: false, isOnList: false, stock: null, ...statuses.get(foodKey(f.name)), ...f }))
  const [picked, setPicked] = useState(() => foods.filter((f) => !f.isAtHome && !f.isOnList && !f.isOptional).map((f) => f.name))
  const { add, isBusy } = useAdd(trip)
  const chosen = foods.filter((f) => !f.isOnList && picked.includes(f.name))
  return (
    <Sheet title={b.name} sub={!trip ? 'No open trip' : `For ${shortDate(trip.shopOn)}`} isOpen onClose={onClose}>
      <StepperRow label="Servings" value={servings} min={1} max={24} onChange={setServings} />
      {foods.length === 0 ? <p className="text-muted-foreground">No ingredients yet.</p> : (
        <Rows>
          {foods.map((f) => (
            <Row key={f.name} className="gap-2">
              {!f.isOnList && <CheckBox label={f.name} isOn={picked.includes(f.name)} onChange={() => setPicked(picked.includes(f.name) ? picked.filter((p) => p !== f.name) : [...picked, f.name])} />}
              <Words title={f.name} sub={[measureText(f, 'exact'), stockText(f), f.isOptional && 'optional'].filter(Boolean).join(', ')} />
              {f.isOnList && <Badge>On the list</Badge>}
            </Row>
          ))}
        </Rows>
      )}
      <Button disabled={isBusy || chosen.length === 0} onClick={async () => { if (await add(chosen.map(({ name, amount, unit }) => ({ name, amount, unit })))) onClose() }}>{trip ? 'Add to list' : 'Start a trip with these'}</Button>
    </Sheet>
  )
}

/** With no kinds to choose from, one tap is enough. */
function AddButton({ usual: u, trip, onAsk }: { usual: Snack; trip: Trip; onAsk: () => void }) {
  const { add, isBusy } = useAdd(trip)
  return <Button look="outline" size="small" disabled={isBusy} aria-label={`Add ${u.name} to list`} onClick={() => (u.kinds.length > 0 ? onAsk() : void add([u.name]))}>Add to list</Button>
}

function AddSheet({ usual: u, trip, onClose }: { usual: Snack; trip: Trip; onClose: () => void }) {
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

function UsualSheet({ usual: u, onEdit, onClose }: { usual: Snack; onEdit: () => void; onClose: () => void }) {
  const { markUsedUp, isBusy } = useUsedUp()
  const atHome = [...new Map([u.own, ...u.kinds.flatMap((k) => k.foods)].flatMap((f) => (f.stock ? [[f.stock.pantryItemId, { ...f, stock: f.stock }] as const] : []))).values()]
  return (
    <Sheet title={u.name} isOpen onClose={onClose}>
      {u.photoId && <Photo id={u.photoId} alt="" className="size-40 self-center" />}
      {u.kinds.length > 0 && <Rows>{u.kinds.map((k) => <Row key={k.name}><Words title={k.name} sub={needs(k)} /></Row>)}</Rows>}
      <Section title="At home">
        {atHome.length === 0 ? <p className="text-muted-foreground">Nothing at home.</p> : (
          <Rows>
            {atHome.map((f) => (
              <Row key={f.name}>
                <Words title={f.name} sub={stockText(f)} />
                <Button look="outline" size="small" disabled={isBusy} aria-label={`${f.name} used up`} onClick={() => void markUsedUp(f.name, f.stock)}>Used up</Button>
              </Row>
            ))}
          </Rows>
        )}
      </Section>
      <Button look="outline" icon={Pencil} onClick={onEdit}>Edit</Button>
    </Sheet>
  )
}

function EditSheet({ usual, onClose }: { usual?: Snack; onClose: () => void }) {
  const [usualId] = useState(() => usual?.id ?? crypto.randomUUID())
  const [name, setName] = useState(usual?.name ?? '')
  const [photoId, setPhotoId] = useState(usual?.photoId ?? null)
  const [kinds, setKinds] = useState(() => (usual?.kinds ?? []).map((k) => ({ name: k.name, foods: k.foods.map((f) => f.name) })))
  const save = useChange('saveUsual')
  const remove = useChange('removeUsual')
  const setKind = (index: number, patch: Partial<(typeof kinds)[number]>) => setKinds((all) => all.map((k, i) => (i === index ? { ...k, ...patch } : k)))
  const isComplete = name.trim() !== '' && kinds.every((k) => k.name.trim() && k.foods.length > 0)
  return (
    <Sheet title={usual?.name ?? 'Add a snack'} isOpen onClose={onClose}>
      <Field label="Name"><Input maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <PhotoField photoId={photoId} onPhoto={setPhotoId} />
      {kinds.map((k, i) => (
        <Section key={i} title={k.name || `Kind ${i + 1}`} className="rounded-[14px] border bg-card p-4">
          <Field label="Name of this kind"><Input maxLength={120} value={k.name} onChange={(e) => setKind(i, { name: e.target.value })} /></Field>
          <WordList label="Things to buy" values={k.foods} onChange={(foods) => setKind(i, { foods })} />
          <Button look="danger" size="small" onClick={() => setKinds(kinds.filter((_, at) => at !== i))}>Remove this kind</Button>
        </Section>
      ))}
      <Button look="outline" icon={Plus} onClick={() => setKinds([...kinds, { name: '', foods: name.trim() ? [name.trim()] : [] }])}>Add a kind</Button>
      <Button disabled={save.isBusy || !isComplete} onClick={async () => { if (await save.run({ usualId, area: 'Snacks', name, kinds, photoId })) onClose() }}>Save</Button>
      {usual && <Button look="danger" disabled={remove.isBusy} onClick={async () => {
        const done = await remove.run({ usualId })
        if (!done) return
        onClose()
        toast(`${usual.name} removed`, { label: 'Undo', run: () => void undo(done.id) })
      }}>Remove snack</Button>}
    </Sheet>
  )
}
