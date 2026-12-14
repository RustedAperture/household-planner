'use client'

import type { MutationInputs, QueryResult } from '@planner/core'
import { formatMoney } from '@planner/core/domain'
import { ChevronDown, ChevronLeft, ChevronRight, Copy, ReceiptText } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useChange, useRead, type Refusal } from '@/client/api'
import { go, Link, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Empty, Nav, Screen, Waiting } from '@/components/parts'
import { Bar, Button, Card, IconButton, Row, Rows, Sheet } from '@/components/ui'
import { DatePick } from './trips'

type BudgetData = QueryResult<'budget'>

export function Budget() {
  const period = useRoute().get('period')
  const { data, error, refetch } = useRead('budget', { period })
  const [isChangingDates, setIsChangingDates] = useState(false)
  useEffect(() => void (document.title = 'Budget'), [])
  const open = (next: string) => go(next === data?.current ? '/budget' : `/budget?period=${next}`, { isReplacing: true })
  return (
    <Screen>
      <h1 className="sr-only">Budget</h1>
      {data ? (
        <Body className="gap-4 pt-4">
          <div className="flex items-center gap-3">
            <IconButton icon={ChevronLeft} label="Previous pay period" className="border" onClick={() => open(data.previous)} />
            <button type="button" aria-label={`${data.period.label}, ${data.period.range}. Change the start dates`} onClick={() => setIsChangingDates(true)} className="flex min-h-11 flex-1 flex-col items-center justify-center">
              <span className="flex items-center gap-[5px] text-[17px] font-semibold">{data.period.label}<ChevronDown aria-hidden size={16} className="text-muted-foreground" /></span>
              <span className="text-sm text-muted-foreground">{data.period.range}</span>
            </button>
            <IconButton icon={ChevronRight} label="Next pay period" className="border" onClick={() => open(data.next)} />
          </div>
          {data.toReview.count > 0 && (
            <Link href="/receipts" className="flex min-h-13 items-center gap-2.5 rounded-[14px] border border-warning-border bg-warning px-4 text-warning-foreground no-underline">
              <ReceiptText aria-hidden size={18} />
              <span className="flex-1 font-semibold">{data.toReview.count} receipt{data.toReview.count === 1 ? '' : 's'} to review</span>
              <span className="money text-[15px] font-medium">{formatMoney(data.toReview.totalCents)}</span>
              <ChevronRight aria-hidden size={18} />
            </Link>
          )}
          <div className="contents wide:-mb-4 wide:block wide:gap-6 wide:has-[>:nth-child(2)]:columns-2">
            {data.categories.map((c) => <div key={c.id} className="contents wide:block wide:break-inside-avoid wide:pb-4"><Category category={c} isSecondHalf={data.period.key.endsWith('-2')} /></div>)}
          </div>
          {data.categories.length === 0 && <Empty>No budgets yet. <Link href="/settings/budgets" className="font-medium text-link">Add one</Link></Empty>}
          {data.categories.length > 0 && <Button icon={Copy} onClick={() => void copyTotals(data)}>Copy for Google Sheets</Button>}
        </Body>
      ) : <Waiting error={error} onRetry={refetch} />}
      <Nav at="Budget" />
      {isChangingDates && data && <StartDates data={data} onClose={() => setIsChangingDates(false)} />}
    </Screen>
  )
}

function Category({ category: c, isSecondHalf }: { category: BudgetData['categories'][number]; isSecondHalf: boolean }) {
  const limit = c.limitCents
  const isOver = limit !== null && c.spentCents > limit
  return (
    <Card className="gap-2.5 p-4">
      <div className="flex items-center gap-3">
        <h2 className="flex-1 text-[17px] font-semibold">{c.name}</h2>
        <span className="money text-[15px] font-medium">{formatMoney(c.spentCents)}{limit !== null && ` of ${formatMoney(Math.max(0, limit))}`}</span>
      </div>
      {limit !== null && <Bar parts={[{ share: limit > 0 ? c.spentCents / limit : c.spentCents > 0 ? 1 : 0, tone: isOver ? 'over' : 'fill' }]} />}
      {limit !== null && (
        <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
          <span className={isOver ? 'font-medium text-warning-foreground' : 'font-medium'}>{formatMoney(Math.abs(limit - c.spentCents))} {isOver ? 'over' : 'left'}{isSecondHalf && ' this month'}</span>
          {!isSecondHalf && c.monthLeftCents !== null && <span className="text-muted-foreground">{formatMoney(Math.abs(c.monthLeftCents))} {c.monthLeftCents < 0 ? 'over' : 'left'} this month</span>}
          {c.carriedCents !== 0 && <span className="text-muted-foreground">{formatMoney(Math.abs(c.carriedCents))} {c.carriedCents < 0 ? 'over in' : 'from'} the first half</span>}
        </div>
      )}
      {c.stores.length > 0 && (
        <div className="mt-1">
          {c.stores.map((s) => (
            <Link key={s.name} href={s.receiptIds.length === 1 ? `/receipt?id=${s.receiptIds[0]}` : '/receipts'} className="flex min-h-11 items-center gap-2 border-t py-1 text-[15px] text-inherit no-underline">
              <span className="flex min-w-0 flex-1 flex-col">{s.name}{s.splits.map((p, i) => <span key={i} className="text-sm text-muted-foreground">{p.name}, {p.share} of {p.of}</span>)}</span>
              <span className="money font-medium">{formatMoney(s.cents)}</span>
              <ChevronRight aria-hidden size={16} className="text-muted-foreground" />
            </Link>
          ))}
        </div>
      )}
    </Card>
  )
}

/** Tabs and line breaks, which a spreadsheet turns into cells. A leading = would become a formula there. */
async function copyTotals(data: BudgetData) {
  const cell = (text: string) => (/^[=+\-@\t]/.test(text) ? `'${text}` : text).replace(/[\t\n]/g, ' ')
  const text = data.categories.map((c) => `${cell(c.name)}\t${(c.spentCents / 100).toFixed(2)}`).join('\n')
  try {
    await navigator.clipboard.writeText(text)
    toast(`${data.period.label} copied`)
  } catch {
    toast('This browser would not copy. Try again.')
  }
}

interface MovingReceipt {
  id: string
  title: string
  total: string
  from: string
  to: string
}

/** Shows which receipts a date change would move. Saying yes counts only for these. */
export function useMovingReceipts() {
  const [moving, setMoving] = useState<{ receipts: MovingReceipt[]; agree: (ids: string[]) => void } | null>(null)
  return {
    ask: (agree: (ids: string[]) => void) => (refusal: Refusal) => {
      if (refusal.code !== 'receipts-move') return false
      setMoving({ receipts: (refusal.details as { receipts: MovingReceipt[] }).receipts, agree })
      return true
    },
    dialog: moving && (
      <Sheet title="Move these receipts?" isOpen onClose={() => setMoving(null)}>
        <Rows className="max-h-[50dvh] overflow-y-auto">
          {moving.receipts.map((r) => (
            <Row key={r.id}><span className="flex flex-1 flex-col py-2"><span className="font-medium">{r.title}</span><span className="text-sm text-muted-foreground">{r.from} to {r.to}</span></span><span className="money font-medium">{r.total}</span></Row>
          ))}
        </Rows>
        <div className="grid grid-cols-2 gap-2.5">
          <Button look="outline" onClick={() => setMoving(null)}>Cancel</Button>
          <Button onClick={() => { moving.agree(moving.receipts.map((r) => r.id)); setMoving(null) }}>Move</Button>
        </div>
      </Sheet>
    ),
  }
}

function StartDates({ data, onClose }: { data: BudgetData; onClose: () => void }) {
  const [starts, setStarts] = useState(() => new Map(data.starts.map((p) => [p.key, p.startsOn])))
  const save = useChange('setPeriodStarts')
  const moving = useMovingReceipts()
  const submit = async (ids: string[] = []) => {
    const changed: MutationInputs['setPeriodStarts']['starts'] = data.starts.filter((p) => starts.get(p.key) !== p.startsOn).map((p) => ({ period: p.key, startsOn: starts.get(p.key)! }))
    if (changed.length === 0 || (await save.run({ starts: changed, moving: ids }, { onRefused: moving.ask(submit) }))) onClose()
  }
  return (
    <>
      <Sheet title="Start dates" isOpen onClose={onClose}>
        <Rows>
          {data.starts.map((p) => (
            <Row key={p.key} className="min-h-[58px]"><span className="flex-1 font-medium">{p.label}</span><DatePick label={`${p.label} starts`} value={starts.get(p.key)!} onChange={(day) => setStarts(new Map(starts).set(p.key, day))} /></Row>
          ))}
        </Rows>
        <Button disabled={save.isBusy} onClick={() => void submit()}>Save</Button>
      </Sheet>
      {moving.dialog}
    </>
  )
}
