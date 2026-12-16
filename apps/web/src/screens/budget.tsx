'use client'

import type { MutationInputs, QueryResult } from '@planner/core'
import { formatMoney } from '@planner/core/domain'
import { ChevronDown, ChevronLeft, ChevronRight, Copy, ReceiptText } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useChange, useRead, type Refusal } from '@/client/api'
import { go, Link, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Empty, Nav, Screen, TabLinks, Waiting } from '@/components/parts'
import { Bar, Button, Card, cn, FoldArrow, Folding, IconButton, Row, Rows, Sheet } from '@/components/ui'
import { Alerts, CashFlow, Totals } from './budget-plan'
import { DatePick } from './trips'

type BudgetData = QueryResult<'budget'>

/** The month or pay period is in the address, so Back from a receipt returns to the same view. With neither, it is this month. */
export function Budget() {
  const route = useRoute()
  const period = route.get('period')
  useEffect(() => void (document.title = 'Budget'), [])
  return (
    <Screen>
      <h1 className="sr-only">Budget</h1>
      {period !== undefined ? <PeriodView period={period} /> : route.get('view') === 'cash' ? <CashView month={route.get('month')} /> : <MonthView month={route.get('month')} />}
      <Nav at="Budget" />
    </Screen>
  )
}

const open = (href: string) => go(href, { isReplacing: true })

function PeriodView({ period }: { period: string }) {
  const { data, error, refetch } = useRead('budget', { period })
  const [isChangingDates, setIsChangingDates] = useState(false)
  if (!data) return <Waiting error={error} onRetry={refetch} />
  const isSecondHalf = data.period.key.endsWith('-2')
  return (
    <Body className="gap-4 pt-4">
      <TabLinks id="budget-views" tabs={VIEWS} at="Pay period" onPick={(name) => pickView(name, data.period.key)} />
      <div className="flex items-center gap-3">
        <IconButton icon={ChevronLeft} label="Previous pay period" className="border" onClick={() => open(`/budget?period=${data.previous}`)} />
        <button type="button" aria-label={`${data.period.label}, ${data.period.range}. Change the start dates`} onClick={() => setIsChangingDates(true)} className="flex min-h-11 flex-1 flex-col items-center justify-center">
          <span className="flex items-center gap-[5px] text-[17px] font-semibold">{data.period.label}<ChevronDown aria-hidden size={16} className="text-muted-foreground" /></span>
          <span className="text-sm text-muted-foreground">{data.period.range}</span>
        </button>
        <IconButton icon={ChevronRight} label="Next pay period" className="border" onClick={() => open(`/budget?period=${data.next}`)} />
      </div>
      <ToReview toReview={data.toReview} />
      <Categories>
        {data.categories.map((c) => (
          <Category key={c.id} category={c}>
            {c.limitCents !== null && (
              <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
                <Left cents={c.limitCents - c.spentCents} isWholeMonth={isSecondHalf && c.monthLeftCents !== null} />
                {!isSecondHalf && c.monthLeftCents !== null && <span className="text-muted-foreground">{leftText(c.monthLeftCents)} this month</span>}
                {c.carriedCents !== 0 && <span className="text-muted-foreground">{formatMoney(Math.abs(c.carriedCents))} {c.carriedCents < 0 ? 'over in' : 'from'} the first half</span>}
              </div>
            )}
          </Category>
        ))}
      </Categories>
      {data.categories.length > 0 && <Button icon={Copy} onClick={() => void copyTotals(data)}>Copy for Google Sheets</Button>}
      <AnimatePresence>
      {isChangingDates && <StartDates key="dates" data={data} onClose={() => setIsChangingDates(false)} />}
      </AnimatePresence>
    </Body>
  )
}

function MonthView({ month }: { month: string | undefined }) {
  const { data, error, refetch } = useRead('budgetMonth', { month })
  const plan = useRead('budgetPlan', { month })
  if (!data || !plan.data) return <Waiting error={error ?? plan.error} onRetry={() => { void refetch(); void plan.refetch() }} />
  const hrefOf = (period: string) => `/budget?period=${period}`
  return (
    <Body className="gap-4 pt-4">
      <TabLinks id="budget-views" tabs={VIEWS} at="Month" onPick={(name) => pickView(name, data.halves.find((h) => h === data.currentPeriod) ?? data.halves[0]!)} />
      <div className="flex items-center gap-3">
        <IconButton icon={ChevronLeft} label="Previous month" className="border" onClick={() => open(`/budget?month=${data.previous}`)} />
        <div className="flex min-h-11 flex-1 flex-col items-center justify-center">
          <h2 className="text-[17px] font-semibold">{data.label}</h2>
          <span className="text-sm text-muted-foreground">{data.range}</span>
        </div>
        <IconButton icon={ChevronRight} label="Next month" className="border" onClick={() => open(`/budget?month=${data.next}`)} />
      </div>
      <Alerts data={plan.data} />
      <Totals data={plan.data} />
      <Categories>
        {data.categories.map((c) => (
          <Category key={c.id} category={c} isFolded>
            {c.leftCents !== null && <span className="text-sm"><Left cents={c.leftCents} isWholeMonth /></span>}
            <div className="grid grid-cols-2 gap-2.5">
              {data.halves.map((period, i) => (
                <Link key={period} href={hrefOf(period)} className="flex min-h-14 flex-col justify-center rounded-[10px] bg-muted px-3 text-inherit no-underline">
                  <span className="text-sm text-muted-foreground">{i === 0 ? 'First half' : 'Second half'}</span>
                  <span className="money text-[15px] font-medium">{formatMoney(c.halfCents[i]!)}</span>
                </Link>
              ))}
            </div>
          </Category>
        ))}
      </Categories>
    </Body>
  )
}

const VIEWS = [['Month', ''], ['Pay period', ''], ['Cash flow', '']] as const

/** `period` is the pay period to show, which also says the month. */
function pickView(name: string, period: string) {
  const month = period.slice(0, 7)
  if (name === 'Month') open(`/budget?month=${month}`)
  if (name === 'Pay period') open(`/budget?period=${period}`)
  if (name === 'Cash flow') open(`/budget?month=${month}&view=cash`)
}

const leftText = (cents: number) => `${formatMoney(Math.abs(cents))} ${cents < 0 ? 'over' : 'left'}`

const Left = ({ cents, isWholeMonth }: { cents: number; isWholeMonth: boolean }) => <span className={cn('font-medium', cents < 0 && 'text-warning-foreground')}>{leftText(cents)}{isWholeMonth && ' this month'}</span>

function ToReview({ toReview }: { toReview: BudgetData['toReview'] }) {
  if (toReview.count === 0) return null
  return (
    <Link href="/receipts" className="flex min-h-13 items-center gap-2.5 rounded-[14px] border border-warning-border bg-warning px-4 text-warning-foreground no-underline">
      <ReceiptText aria-hidden size={18} />
      <span className="flex-1 font-semibold">{toReview.count} receipt{toReview.count === 1 ? '' : 's'} to review</span>
      <span className="money text-[15px] font-medium">{formatMoney(toReview.totalCents)}</span>
      <ChevronRight aria-hidden size={18} />
    </Link>
  )
}

function Categories({ children }: { children: ReactNode[] }) {
  if (children.length === 0) return <Empty>No budgets yet. <Link href="/settings/budgets" className="font-medium text-link">Add one</Link></Empty>
  return <div className="contents wide:-mb-4 wide:block wide:gap-6 wide:has-[>:nth-child(2)]:columns-2">{children}</div>
}

const WIDE = '(min-width: 800px)'
const watchWide = (onChange: () => void) => {
  const query = matchMedia(WIDE)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/** `children` go under the bar. */
/** Folded, the stores open on a tap. A wide screen always shows them. */
function Category({ category: c, isFolded, children }: { category: Pick<BudgetData['categories'][number], 'name' | 'spentCents' | 'limitCents' | 'stores'>; isFolded?: boolean; children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(!isFolded)
  const isWide = useSyncExternalStore(watchWide, () => matchMedia(WIDE).matches)
  const limit = c.limitCents
  return (
    <div className="contents wide:block wide:break-inside-avoid wide:pb-4">
      <Card className="gap-2.5 p-4">
        <div className="flex items-center gap-3">
          <h2 className="flex-1 text-[17px] font-semibold">{isFolded && c.stores.length > 0 ? <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className="-my-2.5 flex min-h-11 items-center gap-1.5 text-left">{c.name}<FoldArrow isOpen={isOpen} size={16} className="text-muted-foreground wide:hidden" /></button> : c.name}</h2>
          <span className="money text-[15px] font-medium">{formatMoney(c.spentCents)}{limit !== null && ` of ${formatMoney(Math.max(0, limit))}`}</span>
        </div>
        {limit !== null && <Bar parts={[{ share: limit > 0 ? c.spentCents / limit : c.spentCents > 0 ? 1 : 0, tone: c.spentCents > limit ? 'over' : 'fill' }]} />}
        {children}
        {c.stores.length > 0 && (
          // The card's gap moves inside the fold, so it opens and closes with the stores.
          <div className="-mt-2.5">
            <Folding isOpen={isOpen || isWide}>
              <div className="pt-3.5">
                {c.stores.map((s) => (
                  <Link key={`${s.name}|${s.note}`} href={s.receiptIds.length === 1 ? `/receipt?id=${s.receiptIds[0]}` : '/receipts'} className="flex min-h-11 items-center gap-2 border-t py-1 text-[15px] text-inherit no-underline">
                    <span className="flex min-w-0 flex-1 flex-col">{s.name}{s.note && <span className="text-sm wrap-anywhere text-muted-foreground">{s.note}</span>}{s.splits.map((p, i) => <span key={i} className="text-sm text-muted-foreground">{p.name}, {p.share} of {p.of}</span>)}</span>
                    <span className="money font-medium">{formatMoney(s.cents)}</span>
                    <ChevronRight aria-hidden size={16} className="text-muted-foreground" />
                  </Link>
                ))}
              </div>
            </Folding>
          </div>
        )}
      </Card>
    </div>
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
      <Sheet key="move" title="Move these receipts?" isOpen onClose={() => setMoving(null)}>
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
      <AnimatePresence>
      {moving.dialog}
      </AnimatePresence>
    </>
  )
}

function CashView({ month }: { month: string | undefined }) {
  const { data } = useRead('budgetPlan', { month })
  const shown = month ?? data?.month
  return (
    <Body className="gap-4 pt-4">
      <TabLinks id="budget-views" tabs={VIEWS} at="Cash flow" onPick={(name) => shown && pickView(name, `${shown}-1`)} />
      {data && (
        <div className="flex items-center gap-3">
          <IconButton icon={ChevronLeft} label="Previous month" className="border" onClick={() => open(`/budget?month=${data.previous}&view=cash`)} />
          <h2 className="flex min-h-11 flex-1 items-center justify-center text-[17px] font-semibold">{data.label}</h2>
          <IconButton icon={ChevronRight} label="Next month" className="border" onClick={() => open(`/budget?month=${data.next}&view=cash`)} />
        </div>
      )}
      {shown ? <CashFlow month={shown} /> : <Waiting error={null} />}
    </Body>
  )
}
