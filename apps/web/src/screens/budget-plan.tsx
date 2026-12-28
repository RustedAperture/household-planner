'use client'

import type { QueryResult } from '@planner/core'
import { formatMoney, formatSigned, minimumGoalPercent, monthName, parseMoney, settleUp, type Split } from '@planner/core/domain'
import { AlertTriangle, ChevronRight, Plus, ReceiptText } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'
import { useChange, useRead, type Refusal } from '@/client/api'
import { Link, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Column, Columns, Empty, Footer, Screen, Top, Waiting } from '@/components/parts'
import { Badge, Button, Card, ChooseRow, cn, Confirm, Field, Forward, Input, Row, Rows, Section, Sheet, SwitchRow, Words } from '@/components/ui'

export type PlanData = QueryResult<'budgetPlan'>
type PlanRow = NonNullable<PlanData['plan']>['rows'][number]

const monthLabel = (month: string) => monthName(`${month}-01`)
export const settleHref = (month: string) => `/budget/settle?month=${month}`
export const setupHref = (month: string) => `/budget/setup?month=${month}`
export const cashHref = (month: string) => `/budget?month=${month}&view=cash`

/** Red at the household's low amount, through yellow, to green at its goal. */
export const toneColour = (tone: number) => `hsl(${Math.round(tone * 120)} 70% 42%)`

function Alert({ href, icon: Icon = AlertTriangle, children, side }: { href: string; icon?: typeof AlertTriangle; children: ReactNode; side?: ReactNode }) {
  return (
    <Link href={href} className="flex min-h-13 items-center gap-2.5 rounded-[14px] border border-warning-border bg-warning px-4 text-warning-foreground no-underline">
      <Icon aria-hidden size={18} />
      <span className="flex-1 py-2 font-semibold">{children}</span>
      {side}
      <ChevronRight aria-hidden size={18} />
    </Link>
  )
}

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

export const SETUP_ALERTS: Record<PlanData['setupIssues'][number], string> = {
  'no-advance-card': 'Choose the card for advances',
  'advance-card-unusable': 'Choose another card for advances',
  'charging-card-unusable': 'Choose another card for away charging',
  'debt-split': 'Fix the lenders’ shares of extra debt payments',
}

/** Only what needs someone, and only when there is any. */
export function Alerts({ data }: { data: PlanData }) {
  const { plan, forecast, toReview, incomplete, month } = data
  return (
    <>
      {!plan && <Alert href={setupHref(month)}>Plan {data.label}{data.copiesFrom ? `, from ${monthLabel(data.copiesFrom)}` : ''}</Alert>}
      {plan && plan.rowsToReview > 0 && <Alert href={cashHref(month)}>{plural(plan.rowsToReview, 'bill')} to check</Alert>}
      {toReview.count > 0 && <Alert href="/receipts" icon={ReceiptText} side={<span className="money text-[15px] font-medium">{formatMoney(toReview.totalCents)}</span>}>{plural(toReview.count, 'receipt')} to review</Alert>}
      {forecast && forecast.gapCents > 0 && <Alert href={settleHref(month)}>{formatMoney(forecast.gapCents)} short this month</Alert>}
      {data.setupIssues.map((issue) => <Alert key={issue} href={issue === 'debt-split' ? settleHref(month) : setupHref(month)}>{SETUP_ALERTS[issue]}</Alert>)}
      {incomplete.length > 0 && (
        <div role="status" className="flex flex-col gap-1 rounded-[14px] border border-warning-border bg-warning px-4 py-3 text-warning-foreground">
          <span className="font-semibold">{plural(incomplete.length, 'receipt')} without how {incomplete.length === 1 ? 'it was' : 'they were'} paid. The payments below are not complete.</span>
          {incomplete.map((r) => <Link key={r.receiptId} href={`/receipt?id=${r.receiptId}`} className="flex min-h-11 items-center gap-2 text-inherit">{r.title}<Forward /></Link>)}
        </div>
      )}
    </>
  )
}

/** Side by side, as the first thing after alerts: what the month saves and what it pays off. */
export function Totals({ data }: { data: PlanData }) {
  const { forecast } = data
  if (!forecast) return null
  const tone = forecast.savings.tone
  const extra = forecast.lenders.reduce((sum, l) => sum + l.totalCents, 0)
  const tile = 'flex min-h-18 flex-col justify-center gap-0.5 rounded-[14px] border bg-card px-4 py-2.5 text-inherit no-underline'
  // Until the alerts above are dealt with, a figure may be counted twice or have no lender yet.
  const notFinal = data.isFinal ? '' : ', not final'
  return (
    <div className="grid grid-cols-2 gap-2.5 wide:gap-6">
      <Link href={settleHref(data.month)} className={tile}>
        <span className="text-sm text-muted-foreground">{forecast.allocation.travel > 0 ? 'Savings & travel' : 'Savings'}{notFinal}</span>
        <span className="flex items-center gap-2"><span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: tone === null ? 'transparent' : toneColour(tone) }} /><span className="money text-[19px] font-semibold">{formatMoney(forecast.savings.netCents)}</span></span>
      </Link>
      <Link href={settleHref(data.month)} className={tile}>
        <span className="text-sm text-muted-foreground">Extra payments{notFinal}</span>
        <span className="money text-[19px] font-semibold">{formatMoney(extra)}</span>
      </Link>
    </div>
  )
}

const KIND_NAMES = { income: 'Income', reimbursement: 'Reimbursement', bill: 'Bill', saving: 'Automatic saving', aside: 'Set aside', fromPool: 'From the pool', correction: 'Bank correction', return: 'Back from savings', advance: 'Advance', debit: 'Debit spending', charging: 'Away charging' } as const
type EditableKind = Exclude<PlanRow['kind'], 'return'>
const EDITABLE: EditableKind[] = ['income', 'reimbursement', 'bill', 'saving', 'aside', 'fromPool', 'correction']

/** Each half's dated money in and out, with what remains after each line. */
export function CashFlow({ month }: { month: string }) {
  const { data, error, refetch } = useRead('budgetPlan', { month })
  const [editing, setEditing] = useState<{ row?: PlanRow; half: 1 | 2 }>()
  if (!data) return <Waiting error={error} onRetry={refetch} />
  const { plan, forecast } = data
  if (!plan || !forecast) return <Empty>{data.label} has no plan yet. <Link href={setupHref(month)} className="font-medium text-link">Start it</Link></Empty>
  const cards = new Map(data.cards.map((c) => [c.id, c.name]))
  return (
    <>
      {plan.rowsToReview > 0 && <p role="status" className="rounded-xl bg-warning px-4 py-3 font-medium text-warning-foreground">{plural(plan.rowsToReview, 'bill')} to check. Tap one to change it or say it’s the same.</p>}
      <div className="contents wide:grid wide:grid-cols-2 wide:items-start wide:gap-6">
        {forecast.halves.map((h) => (
          <Section key={h.half} title={h.half === 1 ? 'First half' : 'Second half'} side={<span className="money text-[15px] font-medium">{formatMoney(h.endCents)} left</span>}>
            <Rows>
              {h.entries.map((e, i) => {
                const row = e.rowId ? plan.rows.find((r) => r.id === e.rowId) : undefined
                const content = (
                  <>
                    <span className="w-7 shrink-0 text-sm text-muted-foreground">{e.day}</span>
                    <Words title={<>{e.name}{row?.isToReview && <> <Badge look="warning">Check</Badge></>}</>} sub={[KIND_NAMES[e.kind], e.cardId && cards.get(e.cardId)].filter(Boolean).join(', ')} />
                    <span className="flex flex-col items-end"><span className="money font-medium">{formatSigned(e.cents)}</span><span className="money text-sm text-muted-foreground">{formatMoney(e.remainingCents)}</span></span>
                  </>
                )
                return row ? <Row key={i} onClick={() => setEditing({ row, half: h.half })} className="gap-2">{content}<Forward /></Row> : <Row key={i} className="gap-2">{content}</Row>
              })}
            </Rows>
            <Button look="outline" icon={Plus} onClick={() => setEditing({ half: h.half })}>Add to the {h.half === 1 ? 'first' : 'second'} half</Button>
          </Section>
        ))}
      </div>
      <AnimatePresence>
      {editing && <RowSheet key={editing.row?.id ?? 'new'} data={data} row={editing.row} half={editing.half} onClose={() => setEditing(undefined)} />}
      </AnimatePresence>
    </>
  )
}

function RowSheet({ data, row, half, onClose }: { data: PlanData; row?: PlanRow; half: 1 | 2; onClose: () => void }) {
  // Bound when the sheet opens: a save after the other adult changed the month is refused, never written over what they saved.
  const [base] = useState(() => ({ month: data.month, version: data.plan!.version, rowId: row?.id ?? crypto.randomUUID() }))
  const [kind, setKind] = useState<EditableKind>((row?.kind as EditableKind) ?? 'bill')
  const [name, setName] = useState(row?.name ?? '')
  const [day, setDay] = useState(String(row?.day ?? (half === 1 ? 1 : 15)))
  const [amount, setAmount] = useState(row ? formatMoney(Math.abs(row.cents)).replace('$', '') : '')
  // Phone number pads have no minus key, so a correction's direction is chosen instead of typed.
  const [isMoneyOut, setIsMoneyOut] = useState(row ? row.cents < 0 : true)
  const [increase, setIncrease] = useState(row?.increaseCents ? formatMoney(row.increaseCents).replace('$', '') : '')
  const [isReviewedMonthly, setIsReviewedMonthly] = useState(row?.isReviewedMonthly ?? false)
  const save = useChange('saveBudgetRow')
  const remove = useChange('removeBudgetRow')
  const confirm = useChange('confirmBudgetRow')
  // The month is loaded again behind the sheet, so opening the line again shows what is saved now.
  const closeIfStale = { onRefused: (refusal: Refusal) => void ((refusal.code === 'changed-since' || refusal.code === 'not-found') && onClose()) }
  const typedCents = parseMoney(amount)
  const cents = typedCents !== null && kind === 'correction' && isMoneyOut ? -typedCents : typedCents
  const increaseCents = increase.trim() ? parseMoney(increase) : 0
  const isValid = name.trim() !== '' && typedCents !== null && typedCents >= 0 && increaseCents !== null && increaseCents >= 0 && Number(day) >= 1 && Number(day) <= 31
  // Money back from savings is a record of a real transfer, so it is never edited, only removed when it was entered by mistake.
  if (row?.kind === 'return') return (
    <Sheet title={row.name} isOpen onClose={onClose}>
      <div className="flex flex-col gap-[18px]">
        <p className="text-muted-foreground">{formatMoney(row.cents)} moved back to chequing. Remove it only if the money wasn’t really moved.</p>
        <Button look="danger" disabled={remove.isBusy} onClick={async () => { if (await remove.run(base, closeIfStale)) onClose() }}>Remove</Button>
      </div>
    </Sheet>
  )
  return (
    <Sheet title={row ? row.name : 'Add a line'} isOpen onClose={onClose}>
      <form className="flex flex-col gap-[18px]" onSubmit={async (event) => {
        event.preventDefault()
        if (isValid && (await save.run({ ...base, half: row ? (row.half as 1 | 2) : half, kind, name, day: Number(day), cents: cents!, increaseCents: kind === 'income' ? increaseCents! : 0, isReviewedMonthly }, closeIfStale))) onClose()
      }}>
        <Rows><ChooseRow label="What it is" value={kind} options={EDITABLE.map((k) => ({ value: k, label: KIND_NAMES[k] }))} onChange={setKind} />
          {kind === 'correction' && <ChooseRow label="Money" value={isMoneyOut ? 'out' : 'in'} options={[{ value: 'out', label: 'Out of chequing' }, { value: 'in', label: 'Into chequing' }]} onChange={(value) => setIsMoneyOut(value === 'out')} />}
        </Rows>
        <Field label="Name"><Input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="grid grid-cols-[1fr_2fr] gap-2.5">
          <Field label="Day"><Input inputMode="numeric" value={day} isMissing={!(Number(day) >= 1 && Number(day) <= 31)} onChange={(e) => setDay(e.target.value)} /></Field>
          <Field label={kind === 'income' ? 'Usual take-home' : 'Amount'}><Input inputMode="decimal" className="money" value={amount} isMissing={amount !== '' && (typedCents === null || typedCents < 0)} onChange={(e) => setAmount(e.target.value)} /></Field>
        </div>
        {kind === 'income' && <Field label="Temporary increase" hint="Kept apart from usual pay. January starts without it."><Input inputMode="decimal" className="money" placeholder="None" value={increase} onChange={(e) => setIncrease(e.target.value)} /></Field>}
        {kind === 'bill' && <SwitchRow label="Check it each month" isOn={isReviewedMonthly} onChange={setIsReviewedMonthly} />}
        <Button type="submit" disabled={save.isBusy || !isValid}>Save</Button>
        {row?.isToReview && <Button look="outline" disabled={confirm.isBusy} onClick={async () => { if (await confirm.run(base, closeIfStale)) onClose() }}>Same as last month</Button>}
        {row && <Button look="danger" disabled={remove.isBusy} onClick={async () => { if (await remove.run(base, closeIfStale)) onClose() }}>Remove</Button>}
      </form>
    </Sheet>
  )
}

const percentText = (hundredths: number) => String(hundredths / 100)
const parsePercent = (text: string): number | null => (/^\s*\d{1,3}(\.\d{1,2})?\s*%?\s*$/.test(text) ? Math.round(Number(text.replace('%', '')) * 100) : null)

function useMonth() {
  const route = useRoute()
  const month = route.get('month')
  return useRead('budgetPlan', month ? { month } : {})
}

/** Savings, travel and each lender's month-end payment, previewed while percentages are typed and saved only once they add up. */
export function SettleUp() {
  const { data, error, refetch } = useMonth()
  useEffect(() => void (document.title = 'Settle up'), [])
  return (
    <Screen>
      <Top title="Settle up" parent={data ? `/budget?month=${data.month}` : '/budget'} sub={data?.label} />
      {data ? data.plan ? <SettleForm key={data.plan.version} data={data} /> : <Body><Empty>{data.label} has no plan yet. <Link href={setupHref(data.month)} className="font-medium text-link">Start it</Link></Empty></Body> : <Waiting error={error} onRetry={refetch} />}
    </Screen>
  )
}

function SettleForm({ data }: { data: PlanData }) {
  const plan = data.plan!
  const forecast = data.forecast!
  const otherSavingsCents = forecast.savings.netCents - forecast.allocation.savings - forecast.allocation.travel
  const goal = plan.goalCents ?? 0
  const minimum = minimumGoalPercent(otherSavingsCents, goal)
  const [target, setTarget] = useState(plan.split.targetPercent)
  const isAutomatic = target !== undefined && goal > 0
  const selected = Math.max(minimum, target ?? 100)
  const steps = Array.from({ length: (100 - minimum) / 10 + 1 }, (_, i) => minimum + i * 10)
  const [split, setSplit] = useState({ savings: percentText(plan.split.savings), travel: percentText(plan.split.travel), debt: percentText(plan.split.debt) })
  const lenderIds = [...new Set([...plan.debtSplit.map((d) => d.lenderId), ...data.lenders.map((l) => l.id)])]
  const [weights, setWeights] = useState(Object.fromEntries(lenderIds.map((id) => [id, percentText(plan.debtSplit.find((d) => d.lenderId === id)?.weight ?? 0)])))
  const [reduction, setReduction] = useState(plan.overageReductionCents ? formatMoney(plan.overageReductionCents).replace('$', '') : '')
  const savedRedemptions = lenderIds.flatMap((lenderId) => plan.redemptions.filter((r) => r.lenderId === lenderId))
  const [redeemed, setRedeemed] = useState<Record<string, string>>(Object.fromEntries(savedRedemptions.map((r) => [r.lenderId, formatMoney(r.cents).replace('$', '')])))
  const [isReturning, setIsReturning] = useState(false)
  const save = useChange('saveMonthPlan')
  const giveBack = useChange('returnFromSavings')

  const travel = parsePercent(split.travel)
  const parts = isAutomatic && travel !== null && travel <= 10000
    ? { savings: 10000 - travel, travel, debt: 0, targetPercent: target }
    : { savings: parsePercent(split.savings), travel, debt: parsePercent(split.debt) }
  const debtSplit = lenderIds.map((lenderId) => ({ lenderId, weight: parsePercent(weights[lenderId] ?? '') })).filter((d) => d.weight !== 0)
  const reductionCents = reduction.trim() ? parseMoney(reduction) : 0
  const redemptions = lenderIds.map((lenderId) => ({ lenderId, cents: redeemed[lenderId]?.trim() ? parseMoney(redeemed[lenderId]!) : 0 }))
  const isRedeemedValid = redemptions.every((r) => r.cents !== null && r.cents >= 0)
  const isSplitValid = (!isAutomatic || (travel !== null && travel <= 10000)) && Object.values(parts).every((p) => p !== null) && parts.savings! + parts.travel! + parts.debt! === 10000
  const isDebtValid = debtSplit.every((d) => d.weight !== null) && ((!isAutomatic && parts.debt === 0) || debtSplit.reduce((sum, d) => sum + d.weight!, 0) === 10000)
  const isReady = isSplitValid && reductionCents !== null && reductionCents >= 0 && isRedeemedValid
  const isValid = isReady && isDebtValid
  const chosen = isReady && (isAutomatic || isDebtValid) ? { split: parts as Split, debtSplit: !isDebtValid ? plan.debtSplit : debtSplit as { lenderId: string; weight: number }[], overageReductionCents: reductionCents!, redemptions: redemptions.filter((r) => r.cents! > 0) as { lenderId: string; cents: number }[] } : plan
  const advanceLenderId = data.cards.find((c) => c.id === plan.advanceCardId)?.lenderId ?? null
  const shown = settleUp({ cashCents: forecast.cashCents, reserves: new Map(forecast.reserves.map((r) => [r.lenderId, r.cents])), excessCents: forecast.excessCents, advanceLenderId, otherSavingsCents, goalCents: plan.goalCents }, chosen)
  const netCents = shown.goalSavingsCents + shown.allocation.travel
  const extraCents = shown.lenders.reduce((sum, l) => sum + l.totalCents, 0)
  const lenderName = (id: string) => data.lenders.find((l) => l.id === id)?.name ?? 'A removed lender'
  const isChanged = JSON.stringify(chosen) !== JSON.stringify({ split: plan.split, debtSplit: plan.debtSplit, overageReductionCents: plan.overageReductionCents, redemptions: savedRedemptions })
  const redeemedCents = shown.lenders.reduce((sum, l) => sum + l.redeemedCents, 0)
  const today = new Date()
  const isThisMonth = data.month === data.current
  const returnHalf: 1 | 2 = isThisMonth && today.getDate() < 15 ? 1 : 2

  return (
    <>
      <Body className="gap-4">
        {!data.isFinal && <p role="status" className="rounded-xl bg-warning px-4 py-3 font-medium text-warning-foreground">Not final yet: {[...data.setupIssues.map((issue) => SETUP_ALERTS[issue].toLowerCase()), ...(data.incomplete.length > 0 ? [`say how ${plural(data.incomplete.length, 'receipt')} ${data.incomplete.length === 1 ? 'was' : 'were'} paid`] : [])].join(', ')}.</p>}
        <div className="sticky top-0 z-10 -mx-1 grid grid-cols-2 gap-2.5 bg-background wide:gap-6 px-1 pb-1">
          <Card className="gap-0.5 px-4 py-2.5"><span className="text-sm text-muted-foreground">{shown.allocation.travel > 0 ? 'Savings & travel' : 'Savings'}</span><span className="money text-[19px] font-semibold">{formatMoney(netCents)}</span></Card>
          <Card className="gap-0.5 px-4 py-2.5"><span className="text-sm text-muted-foreground">Extra payments</span><span className="money text-[19px] font-semibold">{formatMoney(extraCents)}</span></Card>
        </div>
        <Columns>
          <Column>
            <Section title="What’s left">
              <Rows>
                <Row><span className="flex-1">After bills, advances, debit and charging</span><span className="money font-medium">{formatMoney(forecast.cashCents)}</span></Row>
                <Row><span className="flex-1">Card purchases due this month</span><span className="money font-medium">{formatSigned(-forecast.reserves.reduce((sum, r) => sum + r.cents, 0))}</span></Row>
                {redeemedCents > 0 && <Row><span className="flex-1">Cash back redeemed</span><span className="money font-medium">{formatSigned(redeemedCents)}</span></Row>}
                <Row><span className="flex-1">Overage on the advance card</span><span className="money font-medium">{formatSigned(-shown.overageCents)}</span></Row>
                <Row><span className="flex-1 font-semibold">{shown.gapCents > 0 ? 'Short' : 'To share'}</span><span className={cn('money font-semibold', shown.gapCents > 0 && 'text-warning-foreground')}>{formatMoney(shown.gapCents > 0 ? shown.gapCents : shown.availableCents)}</span></Row>
              </Rows>
              {/* Recording a return reloads the month and drops unsaved edits, so the amount must come from what is saved. */}
              {shown.gapCents > 0 && (isChanged ? <p className="text-sm text-muted-foreground">Save first to return the shortfall from savings.</p> : <Button look="outline" onClick={() => setIsReturning(true)}>Return {formatMoney(shown.gapCents)} from savings</Button>)}
            </Section>
            <Section title="Share it">
              <Rows>
                {(['savings', 'travel', 'debt'] as const).map((part) => (
                  <PercentRow key={part} label={{ savings: 'More savings', travel: 'Travel', debt: 'Extra debt payments' }[part]} isReadOnly={isAutomatic && part !== 'travel'} value={isAutomatic && part !== 'travel' ? percentText(shown.split[part]) : split[part]} cents={shown.allocation[part]} onChange={(value) => setSplit({ ...split, [part]: value })} />
                ))}
              </Rows>
              {!isSplitValid && <p className="text-sm text-warning-foreground">These have to add up to 100%.</p>}
              {goal > 0 && (
                <Card className="gap-2 p-4">
                  <label className="flex min-h-11 items-center gap-2 font-medium">
                    <input type="checkbox" className="size-5 accent-primary" checked={isAutomatic} onChange={(e) => {
                      if (!e.target.checked) setSplit({ savings: percentText(shown.split.savings), travel: split.travel, debt: percentText(shown.split.debt) })
                      setTarget(e.target.checked ? 100 : undefined)
                    }} />
                    Maintain savings goal
                  </label>
                  {isAutomatic && shown.targetCents !== null && (
                    <>
                      <div className="flex justify-between font-semibold"><span>{formatMoney(shown.targetCents)} of {formatMoney(goal)}</span>{selected}%</div>
                      {minimum < 100 && <>
                        <input aria-label="Savings goal percentage" className="h-8 w-full accent-primary" type="range" min={minimum} max={100} step={10} value={selected} onChange={(e) => setTarget(Number(e.target.value))} />
                        <div className="flex justify-between text-xs text-muted-foreground">
                          {steps.map((step) => <button type="button" key={step} aria-pressed={step === selected} className="min-h-8 aria-pressed:font-bold aria-pressed:text-foreground" onClick={() => setTarget(step)}>{step}%</button>)}
                        </div>
                      </>}
                      <div className="flex justify-between text-sm text-muted-foreground">Net automatic savings<span>{formatMoney(otherSavingsCents)}</span></div>
                      <div className="flex justify-between text-sm text-muted-foreground">More savings<span>{formatMoney(shown.allocation.savings)}</span></div>
                      <div className="flex justify-between border-t pt-2 font-semibold">Savings toward goal<span>{formatMoney(shown.goalSavingsCents)}</span></div>
                      {shown.goalSavingsCents < shown.targetCents && <p role="status" className="text-sm text-warning-foreground">{formatMoney(shown.targetCents - shown.goalSavingsCents)} short of the target with travel protected.</p>}
                    </>
                  )}
                </Card>
              )}
              <Field label="Overage reduction" hint="Taken off what goes to the advance card this month. Never below zero."><Input inputMode="decimal" className="money" placeholder="None" value={reduction} isMissing={reductionCents === null} onChange={(e) => setReduction(e.target.value)} /></Field>
            </Section>
          </Column>
          <Column>
            <Section title="Each lender">
              {lenderIds.length === 0 && <p className="text-sm text-muted-foreground">Add lenders in Settings, Paid with.</p>}
              {lenderIds.map((lenderId) => {
                const payment = shown.lenders.find((l) => l.lenderId === lenderId)
                return (
                  <Card key={lenderId} className="gap-2 p-4">
                    <details>
                      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3"><span className="flex-1 font-semibold">{lenderName(lenderId)}</span><span className="money font-semibold">{formatMoney(payment?.totalCents ?? 0)}</span></summary>
                      <div className="flex flex-col gap-1 pt-1 text-[15px]">
                        <span className="flex"><span className="flex-1 text-muted-foreground">Purchases</span><span className="money">{formatMoney((payment?.purchasesCents ?? 0) + (payment?.redeemedCents ?? 0))}</span></span>
                        {(payment?.redeemedCents ?? 0) > 0 && <span className="flex"><span className="flex-1 text-muted-foreground">Cash back redeemed</span><span className="money">{formatSigned(-payment!.redeemedCents)}</span></span>}
                        <span className="flex"><span className="flex-1 text-muted-foreground">Overage</span><span className="money">{formatMoney(payment?.overageCents ?? 0)}</span></span>
                        <span className="flex"><span className="flex-1 text-muted-foreground">Extra repayment</span><span className="money">{formatMoney(payment?.extraCents ?? 0)}</span></span>
                      </div>
                    </details>
                    <PercentRow label="Share of extra debt payments" value={weights[lenderId] ?? ''} cents={payment?.extraCents ?? 0} onChange={(value) => setWeights({ ...weights, [lenderId]: value })} />
                    <Field label="Cash back redeemed" hint="Taken off this month’s purchases on its cards."><Input inputMode="decimal" className="money" placeholder="None" value={redeemed[lenderId] ?? ''} isMissing={!isRedeemedValid && redemptions.find((r) => r.lenderId === lenderId)!.cents === null} onChange={(e) => setRedeemed({ ...redeemed, [lenderId]: e.target.value })} /></Field>
                  </Card>
                )
              })}
              {(isAutomatic || parts.debt !== 0) && !isDebtValid && <p className="text-sm text-warning-foreground">The lenders’ shares have to add up to 100%.</p>}
              <p className="text-sm text-muted-foreground">Statement bills, advances and charging are paid in their own pay periods, under Cash flow.</p>
            </Section>
            <Savings data={data} allocation={shown.allocation} />
          </Column>
        </Columns>
      </Body>
      <Footer><Button disabled={!isValid || !isChanged || save.isBusy} onClick={() => void save.run({ month: data.month, version: plan.version, split: chosen.split, debtSplit: [...chosen.debtSplit], overageReductionCents: chosen.overageReductionCents, redemptions: [...chosen.redemptions] })}>Save</Button></Footer>
      <AnimatePresence>
      {isReturning && (
        <Confirm key="return" title={`Return ${formatMoney(shown.gapCents)} from savings?`} text="Only once you have moved it. It goes back into chequing and out of general savings." action="I moved it" isOpen isBusy={giveBack.isBusy} onClose={() => setIsReturning(false)}
          onConfirm={async () => { if (await giveBack.run({ month: data.month, version: plan.version, rowId: crypto.randomUUID(), half: returnHalf, day: isThisMonth ? today.getDate() : 15, cents: shown.gapCents })) { setIsReturning(false); toast('Back in chequing') } }} />
      )}
      </AnimatePresence>
    </>
  )
}

function PercentRow({ label, value, cents, onChange, isReadOnly }: { isReadOnly?: boolean; label: string; value: string; cents: number; onChange: (value: string) => void }) {
  return (
    <div className="flex min-h-14 items-center gap-2">
      <span className="flex flex-1 flex-col"><span className="font-medium">{label}</span><span className="money text-sm text-muted-foreground">{formatMoney(cents)}</span></span>
      <Input readOnly={isReadOnly} inputMode="decimal" aria-label={`${label}, percent`} className="money h-11 w-20 text-right" value={value} isMissing={parsePercent(value) === null} onChange={(e) => onChange(e.target.value)} />
      <span className="text-muted-foreground">%</span>
    </div>
  )
}

function Savings({ data, allocation }: { data: PlanData; allocation: { savings: number; travel: number } }) {
  const { forecast, plan } = data
  const before = forecast!.allocation
  const closes = forecast!.savings.closes
  const shift = (value: number | null, by: number) => (value === null ? null : value + by)
  const shown = { general: shift(closes.general, allocation.savings - before.savings), investment: closes.investment, travel: shift(closes.travel, allocation.travel - before.travel) }
  const sum = shown.general === null || shown.investment === null || shown.travel === null ? null : shown.general + shown.investment + shown.travel
  const money = (cents: number | null) => (cents === null ? 'Opening not set' : formatMoney(cents))
  return (
    <Section title="Savings at month-end" side={<Link href={setupHref(data.month)} className="text-[15px] font-medium text-link">Openings</Link>}>
      <Rows>
        <Row><span className="flex-1">General savings</span><span className="money font-medium">{money(shown.general)}</span></Row>
        <Row><span className="flex-1">Investments</span><span className="money font-medium">{money(shown.investment)}</span></Row>
        <Row><span className="flex-1">Travel</span><span className="money font-medium">{money(shown.travel)}</span></Row>
        <Row><span className="flex-1 font-semibold">All together</span><span className="money font-semibold">{money(sum)}</span></Row>
        <Row><span className="flex-1">House pool, already spoken for</span><span className={cn('money font-medium', (closes.pool ?? 0) < 0 && 'text-warning-foreground')}>{money(closes.pool)}</span></Row>
      </Rows>
      {(closes.pool ?? 0) < 0 && <p className="text-sm text-warning-foreground">The house pool goes below $0 this month.</p>}
      {plan!.goalCents !== null && <p className="text-sm text-muted-foreground">Usual monthly goal {formatMoney(plan!.goalCents)}. A guide, never a limit.</p>}
    </Section>
  )
}

/** Starting a month, and the settings each month copies: cards, openings, investment and the savings goal. */
export function SetUpMonth() {
  const { data, error, refetch } = useMonth()
  useEffect(() => void (document.title = 'Set up the month'), [])
  return (
    <Screen>
      <Top title="Set up the month" parent={data ? `/budget?month=${data.month}` : '/budget'} sub={data?.label} />
      {data ? data.plan ? <SetUpForm key={data.plan.version} data={data} /> : <StartMonth data={data} /> : <Waiting error={error} onRetry={refetch} />}
    </Screen>
  )
}

function StartMonth({ data }: { data: PlanData }) {
  const start = useChange('startMonth')
  return (
    <Body className="gap-4">
      <p>{data.copiesFrom ? `Copies ${monthLabel(data.copiesFrom)}’s pay, bills, savings, cards and percentages. Bills you check each month start flagged.` : 'Starts empty. Add pay, bills and savings, then type each account’s opening balance.'}</p>
      <p className="text-sm text-muted-foreground">Receipts already in {data.label} count straight away. Until then, spending works as it does now.</p>
      <Button disabled={start.isBusy} onClick={() => void start.run({ month: data.month })}>Start {data.label}</Button>
    </Body>
  )
}

function SetUpForm({ data }: { data: PlanData }) {
  const plan = data.plan!
  // A card that can no longer be paid stays shown, so the choice is visible until a person picks another.
  const cardOptions = (saved: string | null) => [{ value: '', label: 'Not chosen' }, ...data.cards.filter((c) => c.isPayable || c.id === saved).map((c) => ({ value: c.id, label: c.isPayable ? c.name : `${c.name}, choose another` }))]
  const credit = data.cards.filter((c) => c.isPayable)
  const text = (cents: number | null) => (cents === null ? '' : formatMoney(cents).replace('$', ''))
  const [advanceCardId, setAdvanceCardId] = useState(plan.advanceCardId ?? '')
  const [chargingCardId, setChargingCardId] = useState(plan.chargingCardId ?? '')
  const [typed, setTyped] = useState({ general: text(plan.openings.general), investment: text(plan.openings.investment), travel: text(plan.openings.travel), pool: text(plan.openings.pool ?? null), invest: text(plan.investmentCents), goal: text(plan.goalCents), low: text(plan.lowCents) })
  const save = useChange('saveMonthPlan')
  const read = (value: string) => (value.trim() === '' ? null : parseMoney(value))
  const isReadable = Object.values(typed).every((v) => v.trim() === '' || (parseMoney(v) ?? -1) >= 0)
  const money = (key: keyof typeof typed, label: string, hint?: string) => <Field key={key} label={label} hint={hint}><Input inputMode="decimal" className="money" placeholder="Not set" value={typed[key]} isMissing={typed[key].trim() !== '' && (parseMoney(typed[key]) ?? -1) < 0} onChange={(e) => setTyped({ ...typed, [key]: e.target.value })} /></Field>
  return (
    <>
      <Body>
        <Columns>
          <Column>
            <Section title="Cards">
              <Rows>
                <ChooseRow label="Advances on the 1st and 15th" value={advanceCardId} options={cardOptions(plan.advanceCardId)} onChange={setAdvanceCardId} />
                <ChooseRow label="Away charging" value={chargingCardId} options={cardOptions(plan.chargingCardId)} onChange={setChargingCardId} />
              </Rows>
              {credit.length === 0 && <p className="text-sm text-muted-foreground">Say which cards are credit in Settings, Paid with.</p>}
            </Section>
            <Section title="Savings goal">
              {money('goal', 'Usual monthly goal', 'Green at or above it.')}
              {money('low', 'Red at or below', 'Yellow in between.')}
              {money('invest', 'Investment contribution', 'The part of automatic savings that goes to investments.')}
            </Section>
          </Column>
          <Column>
            <Section title="Opening balances">
              <p className="text-sm text-muted-foreground">Copied from last month’s projected close. Type the real balance to reconcile.</p>
              {money('general', 'General savings')}
              {money('investment', 'Investments')}
              {money('travel', 'Travel')}
              {money('pool', 'House pool', 'Money set aside for bills to come. Not counted as savings.')}
            </Section>
          </Column>
        </Columns>
      </Body>
      <Footer>
        <Button disabled={save.isBusy || !isReadable} onClick={async () => {
          const done = await save.run({ month: data.month, version: plan.version, advanceCardId: advanceCardId || null, chargingCardId: chargingCardId || null, openings: { general: read(typed.general), investment: read(typed.investment), travel: read(typed.travel), pool: read(typed.pool) }, investmentCents: read(typed.invest) ?? 0, goalCents: read(typed.goal), lowCents: read(typed.low) })
          if (done) toast('Saved')
        }}>Save</Button>
      </Footer>
    </>
  )
}
