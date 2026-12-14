'use client'

import type { QueryResult } from '@planner/core'
import { formatAmount, formatMoney, parseAmount, parseMoney, receiptDifference } from '@planner/core/domain'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { useChange, useRead } from '@/client/api'
import { back, useRoute } from '@/client/router'
import { Body, Column, Columns, Footer, PhotoButton, Screen, Top, Waiting } from '@/components/parts'
import { Button, CheckBox, cn, Field, IconButton, Input, Section } from '@/components/ui'
import { openReceipt, type ReceiptData } from './receipts'
import { DatePick } from './trips'

interface LineRow {
  key: string
  before?: ReceiptData['lines'][number]
  name: string
  price: string
  count: string
  size: string
  isTaxed: boolean
}

const emptyLine = (): LineRow => ({ key: crypto.randomUUID(), name: '', price: '', count: '1', size: '', isTaxed: false })
const asText = (cents: number) => formatMoney(cents).replace('$', '')
const isFilled = (l: LineRow) => l.name.trim() !== '' || l.price.trim() !== ''

export function EditReceipt() {
  const route = useRoute()
  const receiptId = route.get('id')
  const readingId = route.get('reading')
  const reading = useRead('reading', { readingId }, { isOn: readingId !== undefined })
  const receipt = useRead('receipt', { receiptId }, { isOn: receiptId !== undefined })
  const receipts = useRead('receipts')
  const home = useRead('trips')
  // The form keeps what it opened with, so a change from the other phone cannot wipe out typing.
  const [opened, setOpened] = useState<ReceiptData>()
  if (receipt.data && !opened) setOpened(receipt.data)
  const isReady = home.data && (receiptId === undefined || opened) && (readingId === undefined || reading.data)
  return (
    <Screen>
      <Top title={receiptId ? 'Edit receipt' : 'New receipt'} parent={receiptId ? `/receipt?id=${receiptId}` : '/receipts'} />
      {isReady ? <ReceiptForm before={opened} reading={reading.data} today={home.data!.today} stores={[...new Set([...(receipts.data?.drafts ?? []), ...(receipts.data?.confirmed ?? [])].map((r) => r.store))]} /> : <Waiting error={receipt.error ?? reading.error ?? home.error} onRetry={() => void Promise.all([receiptId && receipt.refetch(), readingId && reading.refetch(), home.refetch()])} />}
    </Screen>
  )
}

function ReceiptForm({ before, reading, today, stores }: { before?: ReceiptData; /** What a photo became when it could not be made into a receipt. */ reading?: QueryResult<'reading'>; today: string; stores: string[] }) {
  const [receiptId] = useState(() => before?.id ?? reading?.id ?? crypto.randomUUID())
  const [store, setStore] = useState(before?.store ?? '')
  const [boughtOn, setBoughtOn] = useState(before?.boughtOn ?? today)
  const [total, setTotal] = useState(before ? asText(before.totalCents) : '')
  const [tax, setTax] = useState(before?.taxCents ? asText(before.taxCents) : '')
  const [discount, setDiscount] = useState(before?.discountCents ? asText(before.discountCents) : '')
  const [photoId, setPhotoId] = useState(before?.photoId ?? reading?.photoId ?? null)
  const [lines, setLines] = useState<LineRow[]>(() => before?.lines.map((l) => ({ key: l.id, before: l, name: l.name, price: asText(l.cents), count: String(l.count), size: formatAmount(l), isTaxed: l.isTaxed })) ?? [emptyLine()])
  const save = useChange('saveReceipt')
  const settings = useRead('settings')
  const edit = (key: string, patch: Partial<LineRow>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  const filled = lines.filter(isFilled)
  const money = { totalCents: parseMoney(total), taxCents: tax.trim() ? parseMoney(tax) : 0, discountCents: discount.trim() ? parseMoney(discount) : 0 }
  const prices = filled.map((l) => parseMoney(l.price))
  const isReadable = Object.values(money).every((v) => v !== null && v >= 0) && prices.every((p) => p !== null) && filled.every((l) => l.name.trim() && Number(l.count) > 0)
  const difference = isReadable ? receiptDifference(prices.map((cents) => ({ cents: cents!, isTaxed: false })), money as Record<keyof typeof money, number>) : null

  return (
    <form className="flex flex-1 flex-col" onSubmit={async (event) => {
      event.preventDefault()
      if (!isReadable) return
      const done = await save.run({
        receiptId,
        ...(before && { version: before.version }),
        // Someone can have made the receipt on another phone since this was opened.
        ...(reading && { version: 0 }),
        store,
        boughtOn,
        totalCents: money.totalCents!,
        taxCents: money.taxCents!,
        discountCents: money.discountCents!,
        ...(photoId !== before?.photoId && { photoId }),
        lines: filled.map((l) => {
          const isSizeSame = l.before && formatAmount(l.before) === l.size
          return {
            ...(l.before && { id: l.before.id, rawText: l.before.rawText, isNameUnsure: l.before.isNameUnsure && l.name === l.before.name, weightGrams: isSizeSame ? l.before.weightGrams : null, unitPriceCents: isSizeSame && parseMoney(l.price) === l.before.cents ? l.before.unitPriceCents : null }),
            name: l.name,
            count: Number(l.count),
            ...(isSizeSame ? { amount: l.before!.amount, unit: l.before!.unit } : parseAmount(l.size)),
            cents: parseMoney(l.price)!,
            isTaxed: l.isTaxed,
          }
        }),
      })
      if (!done) return
      if (before) back(`/receipt?id=${receiptId}`)
      else openReceipt(receiptId)
    }}>
      <Body>
        <Columns className="wide:grid-cols-[9fr_11fr]">
          <Column>
            <div className="flex gap-2.5">
              <div className="min-w-0 flex-1"><Field label="Store"><Input required maxLength={120} list="stores" autoComplete="off" value={store} onChange={(e) => setStore(e.target.value)} /></Field></div>
              <datalist id="stores">{[...new Set([...(settings.data?.stores.map((s) => s.name) ?? []), ...stores])].map((s) => <option key={s} value={s} />)}</datalist>
              <div className="flex flex-col gap-1.5"><span className="text-[15px] font-medium">Date</span><DatePick label="Date" className="h-12 w-34" value={boughtOn} onChange={setBoughtOn} /></div>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              {([['Total', total, setTotal, true], ['Tax', tax, setTax, false], ['Discount', discount, setDiscount, false]] as const).map(([label, value, setValue, isNeeded]) => (
                <Field key={label} label={label}><Input inputMode="decimal" required={isNeeded} placeholder="0.00" value={value} isMissing={value.trim() !== '' && (parseMoney(value) ?? -1) < 0} onChange={(e) => setValue(e.target.value)} className="money" /></Field>
              ))}
            </div>
          </Column>
          <Column>
            <Section title="Items">
              <div className="flex flex-col gap-4">
                {lines.map((l, i) => (
                  <div key={l.key} role="group" aria-label={l.name || `Item ${i + 1}`} className="flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <Input aria-label="Item" placeholder="Item" maxLength={120} value={l.name} isMissing={l.price.trim() !== '' && !l.name.trim()} onChange={(e) => edit(l.key, { name: e.target.value })} className="min-w-0 flex-1" />
                      <Input aria-label="Price" placeholder="0.00" inputMode="decimal" value={l.price} isMissing={isFilled(l) && parseMoney(l.price) === null} onChange={(e) => edit(l.key, { price: e.target.value })} className="money w-24 shrink-0 text-right" />
                      <IconButton icon={X} label={`Remove ${l.name || 'item'}`} className="-mr-2.5 -ml-1.5 text-muted-foreground" onClick={() => setLines(lines.filter((o) => o.key !== l.key))} />
                    </div>
                    <div className="flex items-center gap-2 pr-9.5 text-[15px]">
                      <Input aria-label="How many" type="number" inputMode="decimal" min={0.01} step="any" value={l.count} onChange={(e) => edit(l.key, { count: e.target.value })} className="h-11 w-16 shrink-0" />
                      <Input aria-label="Size" placeholder="Size, like 3 L" value={l.size} onChange={(e) => edit(l.key, { size: e.target.value })} className="h-11 min-w-0 flex-1" />
                      <span className="flex items-center pl-2"><CheckBox label="Taxed" isOn={l.isTaxed} onChange={() => edit(l.key, { isTaxed: !l.isTaxed })} /><span aria-hidden>Taxed</span></span>
                    </div>
                  </div>
                ))}
              </div>
              <Button look="outline" icon={Plus} onClick={() => setLines([...lines, emptyLine()])}>Add an item</Button>
            </Section>
            <PhotoButton kind="receipt" label={photoId ? 'Change photo' : 'Add a photo'} onPhoto={setPhotoId} />
          </Column>
        </Columns>
      </Body>
      <Footer>
        <p aria-live="polite" className={cn('text-center text-[15px]', difference ? 'font-medium text-warning-foreground' : 'text-muted-foreground')}>
          {difference === null ? 'Fill in the store, total and prices.' : difference === 0 ? 'Adds up' : `${formatMoney(Math.abs(difference))} ${difference > 0 ? 'still to add' : 'too much'}`}
        </p>
        <Button type="submit" disabled={save.isBusy || !isReadable}>Save</Button>
      </Footer>
    </form>
  )
}
