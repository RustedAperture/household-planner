'use client'

import { DEPARTMENTS, formatAmount, formatMoney, isCountable, parseAmount, parseMoney, statusOf, weekdayNumber, type ListItem, type ShoppingSnapshot } from '@planner/core/domain'
import { ArrowLeftRight, Pencil } from 'lucide-react'
import { useState } from 'react'
import { undo, useChange } from '@/client/api'
import { shoppingStore } from '@/client/shopping-store'
import { toast } from '@/client/toast'
import { Button, Choose, Field, Forward, Input, Row, Rows, Sheet, StepperRow } from '@/components/ui'

interface Props {
  item: ListItem | undefined
  view: ShoppingSnapshot
  isOnline: boolean
  onClose: () => void
  onAct: (item: ListItem, kind: 'tick' | 'skip' | 'clear') => void
}

export function ItemSheet({ item, ...props }: Props) {
  return (
    <Sheet title={item?.name ?? ''} sub={item && priceLine(item)} isOpen={item !== undefined} onClose={props.onClose}>
      {item && <Details key={item.id} item={item} {...props} />}
    </Sheet>
  )
}

function priceLine(item: ListItem): string {
  if (item.quotedCents === null) return 'No price yet'
  const each = item.amount && item.amount > 1 && isCountable(item.unit) ? `${formatMoney(Math.round(item.quotedCents / item.amount))} each` : formatMoney(item.quotedCents)
  return [each, item.priceSource].filter(Boolean).join(', ')
}

function Details({ item, view, isOnline, onClose, onAct }: Props & { item: ListItem }) {
  const [mode, setMode] = useState<'view' | 'edit' | 'swap'>(item.quotedCents === null && isOnline && statusOf(item.marks) === 'todo' ? 'edit' : 'view')
  const update = useChange('updateItem')
  const status = statusOf(item.marks)
  const isCounted = item.amount === null ? item.unit === '' : isCountable(item.unit) && Number.isInteger(item.amount)

  const change = async (input: Omit<Parameters<typeof update.run>[0], 'itemId'>) => {
    const done = await update.run({ itemId: item.id, ...input })
    await shoppingStore(view.trip.id).sync()
    return done
  }
  const act = (kind: 'tick' | 'skip' | 'clear') => {
    onAct(item, kind)
    onClose()
  }

  if (mode === 'swap') return <Swap item={item} tripId={view.trip.id} onClose={onClose} />
  return (
    <>
      {item.dinners.length > 0 && (
        <Rows>
          {item.dinners.map((d) => (
            <Row key={d.plannedId} href={`/dinner?planned=${d.plannedId}`} className="min-h-12 gap-2">
              <span className="w-14 shrink-0 text-sm font-medium text-muted-foreground">{weekdayNumber(d.day)}</span>
              <span className="flex-1 font-medium">{d.name}</span>
              <span className="text-sm text-muted-foreground">{formatAmount(d)}</span>
              <Forward />
            </Row>
          ))}
        </Rows>
      )}
      {isOnline && mode === 'view' && (
        <div className="flex flex-col gap-2.5">
          {isCounted && <StepperRow label={countLabel(item.unit)} value={item.amount ?? 1} min={1} onChange={(amount) => void change({ amount, ...(item.quotedCents !== null && { quotedCents: Math.round((item.quotedCents * amount) / (item.amount ?? 1)), priceSource: item.priceSource }) })} />}
          <StepperRow label="Dinners it covers" value={item.covers} onChange={(covers) => void change({ covers })} />
        </div>
      )}
      {mode === 'edit' ? (
        <EditForm item={item} view={view} isBusy={update.isBusy} onSave={async (input) => (await change(input)) && onClose()} />
      ) : (
        <>
          {status === 'todo' ? <Button onClick={() => act('tick')}>Mark purchased</Button> : <Button look="outline" onClick={() => act('clear')}>Put back</Button>}
          <div className="grid grid-cols-2 gap-2.5">
            <Button look="outline" icon={ArrowLeftRight} disabled={!isOnline} onClick={() => setMode('swap')}>Swap item</Button>
            <Button look="outline" onClick={() => act('skip')} disabled={status === 'skipped'}>Skip</Button>
          </div>
          <Button look="outline" icon={Pencil} disabled={!isOnline} onClick={() => setMode('edit')}>Edit details</Button>
          {!isOnline && <p className="text-center text-sm text-muted-foreground">Editing needs a signal. Ticking and adding work without one.</p>}
        </>
      )}
    </>
  )
}

const COUNT_LABELS: Record<string, string> = { '': 'How many', bunch: 'Bunches', pack: 'Packs', bag: 'Bags', can: 'Cans', bottle: 'Bottles', box: 'Boxes', jar: 'Jars' }
const countLabel = (unit: string) => COUNT_LABELS[unit] ?? `How many (${unit})`

function EditForm({ item, view, isBusy, onSave }: { item: ListItem; view: ShoppingSnapshot; isBusy: boolean; onSave: (input: { name: string; amount: number | null; unit: string; quotedCents: number | null; storeId: string | null; department: (typeof DEPARTMENTS)[number] }) => void }) {
  const [name, setName] = useState(item.name)
  const [amount, setAmount] = useState(formatAmount(item))
  const [price, setPrice] = useState(item.quotedCents === null ? '' : formatMoney(item.quotedCents))
  const [storeId, setStoreId] = useState(item.storeId ?? '')
  const [department, setDepartment] = useState(item.department)
  const remove = useChange('removeItem')
  const quotedCents = price.trim() === '' ? null : parseMoney(price)
  const isPriceWrong = price.trim() !== '' && (quotedCents === null || quotedCents < 0)
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (isPriceWrong) return toast('Write the price like 4.99')
        onSave({ name, ...(amount === formatAmount(item) ? { amount: item.amount, unit: item.unit } : parseAmount(amount)), quotedCents, storeId: storeId || null, department: department as (typeof DEPARTMENTS)[number] })
      }}
    >
      <Field label="Price"><Input inputMode="decimal" placeholder="$0.00" value={price} isMissing={isPriceWrong} onChange={(e) => setPrice(e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-2.5">
        <Field label="Name"><Input value={name} required onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Amount"><Input value={amount} placeholder="2 packs" onChange={(e) => setAmount(e.target.value)} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <Field label="Store"><Choose label="Store" value={storeId} onChange={setStoreId} options={[{ value: '', label: 'Any store' }, ...view.stores.map((s) => ({ value: s.id, label: s.name }))]} /></Field>
        <Field label="Department"><Choose label="Department" value={department} onChange={setDepartment} options={DEPARTMENTS.map((d) => ({ value: d, label: d }))} /></Field>
      </div>
      <Button type="submit" disabled={isBusy}>Save</Button>
      <Button look="danger" disabled={remove.isBusy} onClick={async () => {
        const done = await remove.run({ itemId: item.id })
        if (!done) return
        await shoppingStore(view.trip.id).sync()
        history.back()
        toast(`${item.name} removed`, { label: 'Undo', run: () => void undo(done.id).then(() => shoppingStore(view.trip.id).sync()) })
      }}>Remove from list</Button>
    </form>
  )
}

function Swap({ item, tripId, onClose }: { item: ListItem; tripId: string; onClose: () => void }) {
  const swap = useChange('swapItem')
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  const cents = price.trim() === '' ? null : parseMoney(price)
  return (
    <form className="flex flex-col gap-4" onSubmit={async (event) => {
      event.preventDefault()
      if (price.trim() !== '' && cents === null) return toast('Write the price like 4.99')
      const done = await swap.run({ itemId: item.id, name, quotedCents: cents })
      if (!done) return
      await shoppingStore(tripId).sync()
      onClose()
      toast(`Swapped for ${name}`, { label: 'Undo', run: () => void undo(done.id).then(() => shoppingStore(tripId).sync()) })
    }}>
      <Field label={`Instead of ${item.name.toLowerCase()}`}><Input autoFocus required value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Price"><Input inputMode="decimal" placeholder="$0.00" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
      <Button type="submit" disabled={swap.isBusy}>Swap item</Button>
    </form>
  )
}
