'use client'

import type { QueryResult } from '@planner/core'
import { budgetShares, formatAmount, formatMoney, monthDay, monthName, periodLabel, type LineKind } from '@planner/core/domain'
import { ChevronRight, Plus, ReceiptText } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useState, type ReactNode } from 'react'
import { undo, useChange, useRead, useReader } from '@/client/api'
import { addPhotos } from '@/client/receipt-photos'
import { back, go, Link, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Column, Columns, Empty, Footer, Head, Nav, Photo, PhotoButton, PickButton, Screen, Top, Waiting } from '@/components/parts'
import { Button, Card, Choose, ChooseRow, cn, Confirm, Field, Forward, Input, Row, Rows, Section, Sheet, StepperRow, Words } from '@/components/ui'
import { NameLines } from './name-lines'
import { Problem, ReadingRows, useReadingRows } from './reading-rows'

type ReceiptCard = QueryResult<'receipts'>['drafts'][number]
export type ReceiptData = QueryResult<'receipt'>
type Line = ReceiptData['lines'][number]

const RECENT = 12

const problemOf = ({ differenceCents, isTaxToCheck }: ReceiptCard) =>
  differenceCents !== 0 ? `${formatMoney(Math.abs(differenceCents))} ${differenceCents > 0 ? 'still to add' : 'too much'}` : isTaxToCheck ? 'Check the tax and items' : null

export function Receipts() {
  const { data, error, refetch } = useRead('receipts')
  const [isAllShown, setIsAllShown] = useState(false)
  const reader = useReader()
  const rows = useReadingRows(data?.readings ?? [], reader.isReady)
  const adding = reader.isSetUp && <PickButton isMany onFiles={(files) => void addPhotos(files)}>Add receipt photos</PickButton>
  const isOffNoted = reader.isSetUp && !reader.isReady
  // With no signal the photos can still be taken, and they are the reason to open this page in a car park.
  if (!data) {
    return (
      <Screen>
        <Head group="Trip" at="Receipts" />
        {(adding || rows.length > 0) && <Body>{adding}{rows.length > 0 && <Section title="To review"><ReadingRows rows={rows} /></Section>}</Body>}
        <Waiting error={error} onRetry={refetch} />
        <Nav at="Trip" />
      </Screen>
    )
  }
  const isReviewing = rows.length + data.drafts.length > 0
  const [latest, ...older] = data.summaries
  return (
    <Screen>
      <Head group="Trip" at="Receipts" />
      <Body>
        <Columns>
          <Column>
            {adding}
            {isOffNoted && <p role="status" className="rounded-xl bg-warning px-4 py-3 text-[15px] text-warning-foreground">The receipt reader isn’t running. Photos will be read once it’s back.</p>}
            {isReviewing && (
              <Section title="To review">
                <ReadingRows rows={rows} />
                {data.drafts.length > 0 && <ReceiptRows isDraft receipts={data.drafts} sub={(r) => <>{monthDay(r.boughtOn)}, {problemOf(r) ? <Problem>{problemOf(r)}</Problem> : `${r.itemCount} item${r.itemCount === 1 ? '' : 's'}`}</>} />}
              </Section>
            )}
          </Column>
          <Column>
            {data.confirmed.length > 0 && (
              <Section title="Confirmed" side={latest && <Link href={`/summary?trip=${latest.tripId}`} className="-my-3 flex h-11 items-center gap-0.5 text-[15px] font-medium text-link no-underline">Trip summary<ChevronRight aria-hidden size={16} /></Link>}>
                <ReceiptRows isAlone={!isReviewing && !adding} receipts={isAllShown ? data.confirmed : data.confirmed.slice(0, RECENT)} sub={(r) => <>{monthDay(r.boughtOn)}, {r.categories.join(', ').toLowerCase()}{r.toNameCount > 0 && <>, <Problem>{r.toNameCount} to name</Problem></>}</>} />
                {!isAllShown && data.confirmed.length > RECENT && <Button look="outline" onClick={() => setIsAllShown(true)}>Show all {data.confirmed.length}</Button>}
              </Section>
            )}
            {!isReviewing && data.confirmed.length === 0 && <Empty>{adding ? 'No receipts yet. Add a photo, or type one in.' : 'No receipts yet. Send photos to your agent, or type one in.'}</Empty>}
            <Button look="outline" size={adding ? 'small' : 'big'} icon={Plus} href="/receipt/edit">Type in a receipt</Button>
            {older.length > 0 && <Section title="Earlier summaries"><Rows>{older.map((s) => <Row key={s.tripId} href={`/summary?trip=${s.tripId}`}><span className="flex-1 font-medium">{monthDay(s.shopOn)} trip</span><Forward /></Row>)}</Rows></Section>}
          </Column>
        </Columns>
      </Body>
      <Nav at="Trip" />
    </Screen>
  )
}

function ReceiptRows({ receipts, sub, isDraft, isAlone }: { receipts: ReceiptCard[]; isDraft?: boolean; isAlone?: boolean; sub: (receipt: ReceiptCard) => ReactNode }) {
  const update = useChange('updateReceipt')
  return (
    <Rows className={cn(isAlone && 'two-up')}>
      {receipts.map((r) => (
        <div key={r.id} className="py-1">
          <Row href={`/receipt?id=${r.id}`} className="min-h-15">
            <Words title={r.store} sub={sub(r)} className="py-0" />
            <span className="money font-medium">{formatMoney(r.totalCents)}</span>
            <Forward />
          </Row>
          {isDraft && r.isPhotoMissing && <PhotoButton kind="receipt" size="small" label="Add missing photo" className="mb-3 w-full" onPhoto={(photoId) => void update.run({ receiptId: r.id, photoId })} />}
        </div>
      ))}
    </Rows>
  )
}

export function ReviewReceipt() {
  const receiptId = useRoute().get('id') ?? ''
  const { data, error, refetch } = useRead('receipt', { receiptId })
  if (!data) return <Screen><Top title="Receipt" parent="/receipts" /><Waiting error={error} onRetry={refetch} /></Screen>
  return <Review data={data} />
}

// The padding keeps focus outlines inside what the column clips.
const SCROLLS = 'wide:-m-1 wide:overflow-y-auto wide:overscroll-y-contain wide:p-1 wide:pb-6'

function Review({ data }: { data: ReceiptData }) {
  const [openLine, setOpenLine] = useState<string>()
  const [isPhotoOpen, setIsPhotoOpen] = useState(false)
  const [isRemoving, setIsRemoving] = useState(false)
  const update = useChange('updateReceipt')
  const categorize = useChange('setReceiptCategory')
  const setNote = useChange('setBudgetNote')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const setLineNames = useChange('nameLines')
  const [names, setNames] = useState<Record<string, string>>({})
  const confirm = useChange('confirmReceipt')
  const [isConfirming, setIsConfirming] = useState(false)
  const [classifying, setClassifying] = useState<{ cardId: string | null }>()
  const [checking, setChecking] = useState<string>()
  const checkMethod = useChange('checkReceiptMethod')
  const remove = useChange('removeReceipt')
  const acceptTax = useChange('acceptTax')
  const isConfirmed = data.status === 'confirmed'
  const isOnStoreList = (l: Line) => l.item !== null && (l.item.storeId === null || l.item.storeId === data.storeId)
  const settled = data.lines.filter((l) => l.ask === null)
  const unnamed = data.lines.filter((l) => l.ask === 'name')
  const unsure = data.lines.filter((l) => l.ask === 'check')
  const onList = settled.filter(isOnStoreList)
  const others = settled.filter((l) => !isOnStoreList(l))
  const open = data.lines.find((l) => l.id === openLine)
  const set = (patch: Partial<Parameters<typeof update.run>[0]>) => void update.run({ receiptId: data.id, ...patch })
  const used = [...new Set(data.lines.map((l) => l.categoryId ?? data.categoryId))]
  const isMixed = used.length > 1
  const notesIn = (categoryId: string) => [...new Set(data.lines.filter((l) => (l.categoryId ?? data.categoryId) === categoryId).map((l) => l.budgetNote))]
  const savedNote = (categoryId: string) => (notesIn(categoryId).length === 1 ? notesIn(categoryId)[0]! : '')
  const saveNotes = async () => {
    for (const categoryId of used) {
      const note = notes[categoryId]?.trim()
      if (note === undefined) continue
      if (note !== savedNote(categoryId) && !(await setNote.run({ receiptId: data.id, categoryId, note }))) return false
      // Kept, it would replace a note that one item gets after this.
      setNotes(({ [categoryId]: typed, ...rest }) => (typed === undefined || typed.trim() === note ? rest : { ...rest, [categoryId]: typed }))
    }
    return true
  }
  const given = unnamed.flatMap((l) => (names[l.id]?.trim() ? [{ lineId: l.id, name: names[l.id]!.trim() }] : []))
  /** Answers the version the receipt has after that. */
  const saveNames = async (): Promise<number | null> => {
    if (given.length === 0) return data.version
    const done = await setLineNames.run({ receiptId: data.id, version: data.version, names: given })
    return done && done.value.version
  }
  const setCategory = async (categoryId: string) => {
    const done = await categorize.run({ receiptId: data.id, categoryId })
    if (done && isMixed) toast(`All items are ${data.categories.find((c) => c.id === categoryId)!.name} now`, { label: 'Undo', run: () => void undo(done.id) })
  }

  return (
    <Screen isSplit>
      <Top title={`${data.store}, ${monthDay(data.boughtOn)}`} parent="/receipts" />
      <Body className="wide:min-h-0 wide:flex-1 wide:pb-0">
        <Columns className="wide:min-h-0 wide:flex-1 wide:grid-cols-[9fr_11fr] wide:grid-rows-[minmax(0,1fr)] wide:items-stretch">
          <Column className={SCROLLS}>
            <div className="flex items-center gap-4">
              {data.photoId ? (
                <button type="button" aria-label="View receipt photo" onClick={() => setIsPhotoOpen(true)}><Photo id={data.photoId} alt="" className="h-29 w-22" /></button>
              ) : (
                <span aria-hidden className="flex h-29 w-22 shrink-0 items-center justify-center rounded-[10px] border border-dashed border-control text-muted-foreground"><ReceiptText size={24} /></span>
              )}
              <div className="flex flex-1 flex-col items-start gap-1">
                <p className="money text-[32px] leading-tight font-semibold tracking-[-0.02em]">{formatMoney(data.totalCents)}</p>
                <p className="text-[15px] text-muted-foreground">{formatMoney(data.taxCents)} tax{data.discountCents > 0 && `, ${formatMoney(data.discountCents)} off`}{isConfirmed && ', confirmed'}</p>
                {!data.photoId && <PhotoButton kind="receipt" size="small" label="Add missing photo" onPhoto={(photoId) => set({ photoId })} />}
              </div>
            </div>
            {!data.photoId && data.photoProblem && <p className="rounded-xl bg-warning px-4 py-3 text-[15px] text-warning-foreground">{data.photoProblem}</p>}
            {data.note && <p className="text-muted-foreground">{data.note}</p>}

            {data.differenceCents !== 0 && (
              <div role="status" className="flex items-center gap-3 rounded-[14px] border border-warning-border bg-warning px-4 py-3 text-warning-foreground">
                <span className="flex-1 font-medium">The items are {formatMoney(Math.abs(data.differenceCents))} {data.differenceCents > 0 ? 'less' : 'more'} than the total.</span>
                <Button look="outline" size="small" href={`/receipt/edit?id=${data.id}`}>Fix</Button>
              </div>
            )}
            {data.isTaxToCheck && (
              <div role="status" className="flex flex-col gap-3 rounded-[14px] border border-warning-border bg-warning px-4 py-3 text-warning-foreground">
                <span className="font-medium">Check the tax and items. They don’t fit the subtotal on the receipt.</span>
                <div className="grid grid-cols-2 gap-2.5">
                  <Button look="outline" size="small" href={`/receipt/edit?id=${data.id}`}>Fix</Button>
                  <Button look="outline" size="small" disabled={acceptTax.isBusy} onClick={() => void acceptTax.run({ receiptId: data.id })}>It’s right</Button>
                </div>
              </div>
            )}
            {data.duplicates.map((d) => <Duplicate key={d.id} receiptId={data.id} copy={d} />)}

            {data.periodsToAsk && (
              <Section title="Which pay period is it for?">
                <div className="flex flex-col gap-2.5">
                  {data.periodsToAsk.map((p) => <Button key={p.key} look="outline" disabled={update.isBusy} onClick={() => set({ period: p.key })}>{p.label}</Button>)}
                </div>
              </Section>
            )}

            {unsure.length > 0 && <Section title="Is this correct?">{unsure.map((l) => <NameCheck key={l.id} line={l} items={data.items} />)}</Section>}
            {/* A name typed after Confirm was tapped would be lost. */}
            {unnamed.length > 0 && <fieldset disabled={isConfirming} className="contents"><NameLines lines={unnamed} foods={data.foods} names={names} isBusy={setLineNames.isBusy} canSave={given.length > 0} onChange={setNames} onSave={() => void saveNames()} onOpen={setOpenLine} /></fieldset>}
          </Column>
          <Column className={SCROLLS}>
            {onList.length > 0 && <Section title="On your list"><LineRows lines={onList} receipt={data} isMixed={isMixed} onOpen={setOpenLine} /></Section>}
            {others.length > 0 && <Section title={data.tripId ? `Not on ${data.store}’s list` : 'Items'}><LineRows lines={others} receipt={data} isMixed={isMixed} onOpen={setOpenLine} /></Section>}

            <Section title="Where it counts">
              <Rows>
                <ChooseRow label="Category for all items" value={isMixed ? '' : (used[0] ?? data.categoryId)} options={[...(isMixed ? [{ value: '', label: 'Mixed' }] : []), ...data.categories.map((c) => ({ value: c.id, label: c.name }))]} onChange={(categoryId) => void setCategory(categoryId)} />
                <ChooseRow label="Pay period" value={data.period.key} options={data.periodChoices.map((p) => ({ value: p.key, label: p.label }))} onChange={(period) => set({ period })} />
                {data.cards.length > 0 && <ChooseRow label="Paid with" value={data.cardId ?? ''} options={[{ value: '', label: 'Not set' }, ...data.cards.map((c) => ({ value: c.id, label: c.kind ? `${c.name}, ${c.kind}` : c.name }))]} onChange={(cardId) => set({ cardId: cardId || null })} />}
              </Rows>
              {(data.unpaidAfterMonthCents ?? 0) > 0 && <p className="text-sm text-muted-foreground">{formatMoney(data.unpaidAfterMonthCents!)} stays unpaid after {monthName(`${data.period.key.slice(0, 7)}-01`)}, for the later pay periods it is split over.</p>}
              {used.map((categoryId, i) => (
                <Field key={categoryId} label={isMixed ? `Note for ${data.categories.find((c) => c.id === categoryId)!.name}` : 'Note'} hint={i === used.length - 1 ? 'Shows under the store in your budget.' : undefined}>
                  <Input maxLength={120} placeholder={notesIn(categoryId).length > 1 ? 'Mixed' : 'Such as Christmas'} value={notes[categoryId] ?? savedNote(categoryId)} onChange={(e) => setNotes({ ...notes, [categoryId]: e.target.value })} onBlur={() => void saveNotes()} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
                </Field>
              ))}
            </Section>
            <Button look="danger" onClick={() => setIsRemoving(true)}>Remove receipt</Button>
          </Column>
        </Columns>
      </Body>
      <Footer>
        <div className="flex gap-2.5">
          <Button look="outline" href={`/receipt/edit?id=${data.id}`} className={isConfirmed ? 'flex-1' : ''}>Edit</Button>
          {!isConfirmed && <Button className="flex-1" disabled={isConfirming || setLineNames.isBusy || data.differenceCents !== 0 || data.isTaxToCheck || data.duplicates.length > 0} onClick={async () => {
            setIsConfirming(true)
            const version = (await saveNotes()) ? await saveNames() : null
            if (version !== null && (await confirm.run({ receiptId: data.id, version }, { onRefused: (r) => (r.code === 'classify-method' && (setClassifying(r.details as { cardId: string | null }), true)) || (r.code === 'check-method' && (setChecking(r.message), true)) }))) back('/receipts')
            setIsConfirming(false)
          }}>Confirm</Button>}
        </div>
      </Footer>
      <AnimatePresence>
      {open && <LineSheet key={open.id} line={open} receipt={data} onClose={() => setOpenLine(undefined)} />}
      {checking && <Confirm key="check" title={checking} text="If not, change Paid with first." action="Yes, it was" isOpen isBusy={checkMethod.isBusy} onClose={() => setChecking(undefined)} onConfirm={async () => { if (await checkMethod.run({ receiptId: data.id })) { toast('Tap Confirm again.'); setChecking(undefined) } }} />}
      {classifying && <ClassifyMethod key="classify" receipt={data} cardId={classifying.cardId} onClose={() => setClassifying(undefined)} />}
      {isPhotoOpen && <Sheet key="photo" title="Receipt photo" isOpen onClose={() => setIsPhotoOpen(false)}><img src={`/api/photos/${data.photoId}`} alt={`Receipt from ${data.store}`} className="w-full rounded-[10px]" /></Sheet>}
      {isRemoving && <Confirm key="remove" title="Remove this receipt?" text={isConfirmed ? 'Its costs leave your budget.' : undefined} action="Remove" isOpen isBusy={remove.isBusy} onClose={() => setIsRemoving(false)} onConfirm={async () => { if (await remove.run({ receiptId: data.id })) back('/receipts') }} />}
      </AnimatePresence>
    </Screen>
  )
}

function LineRows({ lines, receipt, isMixed, onOpen }: { lines: Line[]; receipt: ReceiptData; /** Whether each item says its category. */ isMixed: boolean; onOpen: (lineId: string) => void }) {
  return (
    <Rows>
      {lines.map((l) => {
        const planned = l.item && l.item.storeId !== null && l.item.storeId !== receipt.storeId && `Planned at ${l.item.store}`
        const sub = [
          isMixed && receipt.categories.find((c) => c.id === (l.categoryId ?? receipt.categoryId))?.name,
          l.count > 1 && `${l.count}`,
          formatAmount(l),
          l.kind === 'substitution' && l.item ? `instead of ${l.item.name.toLowerCase()}` : l.item?.quotedCents && l.item.quotedCents !== l.cents ? `Quoted ${formatMoney(l.item.quotedCents)}` : null,
          planned,
          l.splitPeriods > 1 && `Split over ${l.splitPeriods} pay periods`,
          l.budgetNote,
        ].filter(Boolean).join(', ')
        return (
          <Row key={l.id} onClick={() => onOpen(l.id)} className="gap-2">
            <Words title={l.name} sub={sub} />
            <span className="money font-medium">{formatMoney(l.cents)}</span>
            <Forward />
          </Row>
        )
      })}
    </Rows>
  )
}

/** A yes is remembered, so the same receipt text is known next time. A no offers what was on the list. */
function NameCheck({ line, items }: { line: Line; items: ReceiptData['items'] }) {
  const [isWrong, setIsWrong] = useState(false)
  const [name, setName] = useState('')
  const confirm = useChange('confirmName')
  const call = (right: string) => void confirm.run({ lineId: line.id, name: right })
  return (
    <Card className="gap-3.5 p-4">
      <div className="flex flex-col gap-1">
        {line.rawText && <span className="font-mono text-[15px] font-medium text-muted-foreground">{line.rawText}</span>}
        <span className="flex items-center gap-3"><span className="flex-1 text-[17px] font-semibold">{line.name}</span><span className="money font-medium">{formatMoney(line.cents)}</span></span>
      </div>
      {isWrong ? (
        <form className="flex flex-col gap-2.5" onSubmit={(event) => { event.preventDefault(); call(name) }}>
          {items.length > 0 && <Choose label="Pick it from the list" value="" options={[{ value: '', label: 'Pick it from the list' }, ...items.map((i) => ({ value: i.name, label: i.name }))]} onChange={(picked) => picked && call(picked)} />}
          <div className="flex gap-2.5">
          <Input required maxLength={120} aria-label="What is it?" placeholder={items.length > 0 ? 'Or write what it is' : 'What is it?'} value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1" />
          <Button type="submit" disabled={confirm.isBusy}>Save</Button>
          </div>
        </form>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          <Button look="outline" size="small" onClick={() => setIsWrong(true)}>No</Button>
          <Button size="small" disabled={confirm.isBusy} onClick={() => call(line.name)}>Yes</Button>
        </div>
      )}
    </Card>
  )
}

function Duplicate({ receiptId, copy }: { receiptId: string; copy: ReceiptData['duplicates'][number] }) {
  const keep = useChange('notDuplicate')
  const remove = useChange('removeReceipt')
  return (
    <Section title="Do you already have this one?">
      <Card className="gap-3.5 p-4">
        <Link href={`/receipt?id=${copy.id}`} className="flex gap-3.5 text-inherit no-underline">
          <Photo id={copy.photoId} alt="" className="h-20 w-15" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-medium">{copy.store}, {monthDay(copy.boughtOn)}</span>
            <span className="money text-[15px]">{formatMoney(copy.totalCents)}</span>
            <span className="line-clamp-2 text-sm text-muted-foreground">{copy.lines.map((l) => l.name).join(', ')}</span>
          </span>
          <span className="self-center"><Forward /></span>
        </Link>
        <div className="grid grid-cols-2 gap-2.5">
          <Button look="outline" size="small" disabled={keep.isBusy} onClick={() => void keep.run({ receiptId, otherId: copy.id })}>No, keep both</Button>
          <Button size="small" disabled={remove.isBusy} onClick={async () => {
            const done = await remove.run({ receiptId })
            if (!done) return
            back('/receipts')
            toast('Receipt removed', { label: 'Undo', run: () => void undo(done.id) })
          }}>Yes, remove this</Button>
        </div>
      </Card>
    </Section>
  )
}

const KINDS: { value: LineKind; label: string }[] = [
  { value: 'planned', label: 'As planned' },
  { value: 'substitution', label: 'Bought instead' },
  { value: 'stock-up', label: 'Stock-up' },
]

function LineSheet({ line, receipt, onClose }: { line: Line; receipt: ReceiptData; onClose: () => void }) {
  const update = useChange('updateReceiptLine')
  const [name, setName] = useState(line.name)
  const [note, setNote] = useState<string>()
  const [isSplitting, setIsSplitting] = useState(false)
  const set = (patch: Partial<Parameters<typeof update.run>[0]>) => update.run({ lineId: line.id, ...patch })
  if (isSplitting) return <SplitSheet line={{ lineId: line.id, name: line.name, totalCents: line.totalCents, periods: line.splitPeriods }} firstPeriod={receipt.period.key} onClose={onClose} />
  return (
    <Sheet title={line.name} sub={<>{formatMoney(line.cents)}{line.totalCents !== line.cents && `, ${formatMoney(line.totalCents)} after tax and discounts`}{line.rawText && <span className="block font-mono text-sm">{line.rawText}</span>}</>} isOpen onClose={onClose}>
      <Field label="Name"><Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name.trim() !== line.name && void set({ name })} /></Field>
      <Rows>
        {/* The receipt's own category is kept as "none", so the line follows it if the receipt moves. */}
        <ChooseRow label="Category" value={line.categoryId ?? receipt.categoryId} options={receipt.categories.map((c) => ({ value: c.id, label: c.name }))} onChange={(categoryId) => void set({ categoryId: categoryId === receipt.categoryId ? null : categoryId })} />
        {receipt.tripId && <ChooseRow label="On your list" value={line.item?.id ?? ''} options={[{ value: '', label: 'Not on the list' }, ...receipt.items.map((i) => ({ value: i.id, label: i.store ? `${i.name}, ${i.store}` : i.name }))]} onChange={(tripItemId) => void set({ tripItemId: tripItemId || null })} />}
        {line.item && <ChooseRow label="Bought" value={line.kind === 'unplanned' ? 'planned' : line.kind} options={KINDS} onChange={(kind) => void set({ kind })} />}
      </Rows>
      <Field label="Note" hint="Shows under the store in your budget."><Input value={note ?? line.budgetNote} maxLength={120} placeholder="Such as Christmas" onChange={(e) => setNote(e.target.value)} onBlur={() => note !== undefined && note.trim() !== line.budgetNote && void set({ budgetNote: note })} /></Field>
      <StepperRow label="Dinners it makes" value={line.covers} onChange={(covers) => set({ covers })} />
      {line.totalCents > 0 && <Button look="outline" onClick={() => setIsSplitting(true)}>{line.splitPeriods > 1 ? `Split over ${line.splitPeriods} pay periods` : 'Split over pay periods'}</Button>}
    </Sheet>
  )
}

/** Spreads one big cost over several pay periods. The receipt itself keeps its full cost. */
export function SplitSheet({ line, firstPeriod, onClose }: { line: { lineId: string; name: string; totalCents: number; periods: number }; firstPeriod: string; onClose: () => void }) {
  const [periods, setPeriods] = useState(line.periods > 1 ? line.periods : 2)
  const update = useChange('updateReceiptLine')
  const save = async (splitPeriods: number) => {
    if (await update.run({ lineId: line.lineId, splitPeriods })) onClose()
  }
  return (
    <Sheet title={line.name} sub={<span className="money font-medium">{formatMoney(line.totalCents)}</span>} isOpen onClose={onClose}>
      <StepperRow label="Pay periods" value={periods} min={2} max={24} onChange={setPeriods} />
      <Rows className="max-h-[45dvh] overflow-y-auto">
        {budgetShares(line.totalCents, firstPeriod, periods).map((s) => (
          <Row key={s.period} className="min-h-[50px]"><span className="flex-1">{periodLabel(s.period)}</span><span className="money font-medium">{formatMoney(s.cents)}</span></Row>
        ))}
      </Rows>
      <Button disabled={update.isBusy} onClick={() => void save(periods)}>Split cost</Button>
      {line.periods > 1 && <Button look="outline" disabled={update.isBusy} onClick={() => void save(1)}>Don’t split</Button>}
    </Sheet>
  )
}

export const openReceipt = (receiptId: string) => go(`/receipt?id=${receiptId}`, { isReplacing: true })

/** New spending needs to know debit or credit. The person says which, or picks a method that is already known. */
function ClassifyMethod({ receipt, cardId, onClose }: { receipt: ReceiptData; cardId: string | null; onClose: () => void }) {
  const settings = useRead('settings')
  const method = receipt.cards.find((c) => c.id === cardId)
  const known = receipt.cards.filter((c) => c.kind !== null)
  const [lenderId, setLenderId] = useState('')
  const save = useChange('saveCard')
  const update = useChange('updateReceipt')
  const lenders = settings.data?.lenders ?? []
  const classify = async (kind: 'debit' | 'credit') => {
    const card = settings.data?.cards.find((c) => c.id === cardId)
    if (!card) return
    if (await save.run({ cardId: card.id, name: card.name, isUsual: card.isUsual, kind, lenderId: kind === 'credit' ? lenderId || lenders[0]?.id || null : null })) {
      toast(`${card.name} is ${kind}. Tap Confirm again.`)
      onClose()
    }
  }
  return (
    <Sheet title={method ? `Is ${method.name} debit or credit?` : 'How was this paid?'} isOpen onClose={onClose}>
      {method && (
        <div className="flex flex-col gap-2.5">
          <Button look="outline" disabled={save.isBusy} onClick={() => void classify('debit')}>Debit, from chequing</Button>
          {lenders.length > 1 && <Rows><ChooseRow label="Credit, paid back to" value={lenderId || lenders[0]!.id} options={lenders.map((l) => ({ value: l.id, label: l.name }))} onChange={setLenderId} /></Rows>}
          {lenders.length > 0 ? <Button look="outline" disabled={save.isBusy} onClick={() => void classify('credit')}>Credit{lenders.length === 1 && `, paid back to ${lenders[0]!.name}`}</Button> : <p className="text-sm text-muted-foreground">For credit, add who it is paid back to in Settings, Paid with.</p>}
        </div>
      )}
      {known.length > 0 && (
        <Section title={method ? 'Or choose another' : 'Paid with'}>
          <Rows>{known.map((c) => <Row key={c.id} onClick={async () => { if (await update.run({ receiptId: receipt.id, cardId: c.id })) { toast('Tap Confirm again.'); onClose() } }}><Words title={c.name} sub={c.kind === 'debit' ? 'Debit' : 'Credit'} /><Forward /></Row>)}</Rows>
        </Section>
      )}
    </Sheet>
  )
}
