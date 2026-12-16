'use client'

import { dayOfMonth, formatAmount, formatMoney, longDate, shortDate, statusOf, weekday } from '@planner/core/domain'
import type { QueryResult } from '@planner/core'
import { AlertTriangle, ArrowLeftRight, Check, ChevronLeft, ChevronRight, Plus, ShoppingCart, Star, Undo2, Utensils } from 'lucide-react'
import { AnimatePresence, useIsPresent } from 'motion/react'
import * as m from 'motion/react-m'
import { useState, type ReactNode, type Ref } from 'react'
import { useChange, useRead } from '@/client/api'
import { useList } from '@/client/live'
import { FAST } from '@/client/motion'
import { go, Link, useRoute } from '@/client/router'
import { shoppingStore } from '@/client/shopping-store'
import { AddItem } from '@/components/add-item'
import { DINNER_TYPES, DinnerTag, Head, Nav, PAGE, Screen, Stars, Waiting, type DinnerType } from '@/components/parts'
import { Badge, Bar, Button, Card, cn, Forward, IconButton } from '@/components/ui'
import { cashHref, plural, SETUP_ALERTS, settleHref, setupHref, toneColour } from './budget-plan'

type HomeData = QueryResult<'home'>
type PlanDay = HomeData['days'][number]

export function Home() {
  const { get } = useRoute()
  const page = get('page')
  const day = get('day')
  // A link from elsewhere names only the day, and the server finds the 14 days that hold it.
  const { data, error, refetch } = useRead('home', page === undefined && day ? { day } : { page: Number(page ?? 0) || 0 })
  return (
    <Screen>
      <Head group="Home" at="Plan" />
      {data ? <Plan data={data} page={data.page} pickedDay={day} /> : <Waiting error={error} onRetry={refetch} />}
      <Nav at="Home" />
    </Screen>
  )
}

function Plan({ data, page, pickedDay }: { data: HomeData; page: number; pickedDay?: string }) {
  const find = (day?: string) => data.days.find((d) => d.day === day)
  const picked = find(pickedDay) ?? find(data.today) ?? data.days.find((d) => d.planned) ?? data.days[0]!
  const [shown, setShown] = useState({ page, direction: 0 })
  if (shown.page !== page) setShown({ page, direction: Math.sign(page - shown.page) })
  // Quick taps come before the screen has caught up. The address already knows how far they went.
  const turn = (by: number) => go(`/?page=${Number(new URLSearchParams(location.search).get('page') ?? page) + by}`, { isReplacing: true })
  return (
    <main className={cn(PAGE, 'flex flex-1 flex-col gap-3.5 px-5 pb-3 wide:grid wide:grid-cols-2 wide:grid-rows-[auto_auto_1fr] wide:gap-x-6')}>
      <div className="flex items-center gap-3">
        <IconButton icon={ChevronLeft} label="Previous 14 days" className="border" onClick={() => turn(-1)} />
        <h2 className="flex-1 text-center text-[17px] font-semibold">{data.range}</h2>
        <IconButton icon={ChevronRight} label="Next 14 days" className="border" onClick={() => turn(1)} />
      </div>
      <div className="relative flex flex-col gap-3.5 wide:col-start-1">
        {data.askCooked && page === 0 && <AskCooked {...data.askCooked} />}
        <AnimatePresence initial={false} mode="popLayout" custom={shown.direction}>
          <DaysPage key={page} direction={shown.direction}>
            {data.days.map(({ day, planned, isShoppingDay }) => (
              <DayCell
                key={day}
                day={day}
                isToday={day === data.today}
                dinner={planned && { name: planned.dinner?.name ?? 'Eating out', type: planned.dinner?.type ?? null }}
                isCooked={planned?.isCooked ?? false}
                isShoppingDay={isShoppingDay}
                isPicked={day === picked.day}
                ringId={`picked-day-${page}`}
                onClick={() => (!planned && !isShoppingDay && day >= data.today ? go(`/pick?day=${day}`) : go(`/?page=${page}&day=${day}`, { isReplacing: true }))}
              />
            ))}
          </DaysPage>
        </AnimatePresence>
      </div>
      <div className="flex flex-1 flex-col wide:col-start-1">
        {/* Only fades in, so the card never leaves a gap or overlaps while it changes height. */}
        <AnimatePresence initial={false}>
          <m.div key={picked.day} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: FAST }} className="flex flex-1 flex-col">
            <DayCard day={picked} today={data.today} />
          </m.div>
        </AnimatePresence>
      </div>
      <div className="flex flex-col gap-3.5 wide:col-start-2 wide:row-span-3 wide:row-start-1">
        <BudgetCard data={data} />
        {data.trip ? <ListCard key={data.trip.id} trip={data.trip} /> : (
          <Card className="gap-3.5 p-4">
            <p className="font-semibold">No shopping trip is planned</p>
            <Button look="outline" icon={Plus} href="/trips/new">Start a new trip</Button>
          </Card>
        )}
      </div>
    </main>
  )
}

const DAYS_SLIDE = {
  enter: (direction: number) => ({ x: direction * 40, opacity: 0 }),
  shown: { x: 0, opacity: 1 },
  leave: (direction: number) => ({ x: direction * -40, opacity: 0 }),
}

/** One page of 14 days. While a page slides away it can't be tapped or read. */
function DaysPage({ direction, ref, children }: { direction: number; ref?: Ref<HTMLDivElement>; children: ReactNode }) {
  const isPresent = useIsPresent()
  return (
    <m.div ref={ref} custom={direction} variants={DAYS_SLIDE} initial="enter" animate="shown" exit="leave" inert={!isPresent} aria-hidden={!isPresent || undefined} className="grid grid-cols-7 gap-x-[5px] gap-y-3">
      {children}
    </m.div>
  )
}

export function DayCell({ day, isToday, dinner, isCooked, isShoppingDay, isPicked, ringId, onClick }: { day: string; isToday: boolean; dinner: { name: string; type: string | null } | null; isCooked: boolean; isShoppingDay?: boolean; isPicked: boolean; /** Names the ring around the picked day, so it slides between days that share it. */ ringId: string; onClick: () => void }) {
  const type = dinner?.type && DINNER_TYPES[dinner.type as DinnerType]
  const Icon = type ? type.icon : isShoppingDay ? ShoppingCart : dinner ? Utensils : Plus
  const isEmpty = !dinner && !isShoppingDay
  const what = dinner ? dinner.name : isShoppingDay ? 'Shopping day' : 'nothing planned'
  return (
    <button
      type="button"
      aria-label={`${longDate(day)}: ${what}`}
      aria-current={isPicked ? 'date' : undefined}
      onClick={onClick}
      className={cn('relative flex h-[66px] min-w-0 flex-col items-center justify-center gap-1 rounded-xl border wide:h-[84px]', type ? type.className : 'text-muted-foreground', isEmpty ? 'border-dashed border-control' : 'border-transparent', !isEmpty && !type && 'bg-track')}
    >
      {isPicked && <m.span layoutId={ringId} aria-hidden className="pointer-events-none absolute -inset-[5px] rounded-[16px] border-2 border-foreground" />}
      <span className={cn('text-[13px] leading-none', isToday && 'font-semibold')}>{isToday ? 'Today' : weekday(day).slice(0, 3)}</span>
      <span className="text-lg leading-none font-semibold text-foreground">{dayOfMonth(day)}</span>
      {isCooked ? <Check aria-label="Cooked" size={17} strokeWidth={3} /> : <Icon aria-hidden size={17} />}
    </button>
  )
}

function AskCooked({ plannedId, name }: { plannedId: string; name: string }) {
  const cooked = useChange('markCooked')
  const not = useChange('answerNotCooked')
  return (
    <Card className="flex-row items-center gap-3 py-2 pr-2.5 pl-4">
      <p className="min-w-0 flex-1 leading-snug font-medium">Did you cook {name} yesterday?</p>
      <div className="flex shrink-0 gap-2">
        <Button look="outline" size="small" disabled={not.isBusy} onClick={() => void not.run({ plannedId })}>No</Button>
        <Button size="small" disabled={cooked.isBusy} onClick={async () => { if (await cooked.run({ plannedId })) go(`/rate?planned=${plannedId}`) }}>Yes</Button>
      </div>
    </Card>
  )
}

function DayCard({ day, today }: { day: PlanDay; today: string }) {
  const cooked = useChange('markCooked')
  const undoCooked = useChange('undoCooked')
  const { planned } = day
  const isToday = day.day === today
  const label = isToday ? 'Tonight' : longDate(day.day)
  if (!planned?.dinner) {
    return (
      <Card className="min-h-40 flex-1 justify-between gap-3.5 p-4 wide:max-h-64">
        <div>
          <p className="text-[15px] text-muted-foreground">{label}</p>
          <p className="text-[22px] font-semibold tracking-[-0.01em]">{planned ? 'Eating out' : day.isShoppingDay ? 'Shopping day' : 'Nothing planned'}</p>
        </div>
        <div className="flex gap-2.5">
          <Button look={planned ? 'outline' : 'primary'} className="flex-1" icon={planned ? ArrowLeftRight : Utensils} href={`/pick?day=${day.day}`}>{planned ? 'Change' : 'Pick a dinner'}</Button>
          {!planned && <Button look="outline" className="flex-1" icon={Plus} href={`/dinners/new?day=${day.day}`}>New dinner</Button>}
        </div>
      </Card>
    )
  }

  const { dinner } = planned
  const isEasy = dinner.type === 'Easy'
  const dinnerHref = `/dinner?planned=${planned.id}`
  const main = 'flex-1 border-white'
  const side = 'border-white/60 bg-black/45 text-white'
  const markCooked = async () => {
    if (await cooked.run({ plannedId: planned.id })) go(`/rate?planned=${planned.id}`)
  }
  return (
    <section aria-label={label} className="relative flex min-h-[max(14rem,33dvh)] flex-1 flex-col justify-end wide:min-h-40 overflow-hidden rounded-[18px] wide:max-h-[420px] bg-[linear-gradient(135deg,#d8b98f,#a8754a)]">
      {dinner.photoId && <img src={`/api/photos/${dinner.photoId}`} alt="" className="absolute inset-0 size-full object-cover" />}
      <Link href={dinnerHref} aria-label={`Open ${dinner.name}`} className="absolute inset-0" />
      {/* Dark behind the whole text block and fading out above it, so white text is readable over any photo. */}
      <div className="pointer-events-none relative flex flex-col gap-3.5 bg-[linear-gradient(to_top,rgba(0,0,0,.86),rgba(0,0,0,.7))] p-4 before:absolute before:inset-x-0 before:bottom-full before:h-20 before:bg-[linear-gradient(to_top,rgba(0,0,0,.7),rgba(0,0,0,0))]">
        <div className="flex flex-col gap-1 text-white">
          <span className="pr-12 text-[15px] font-medium text-[#ededed]">{planned.isCooked && isToday ? 'Cooked tonight' : label}</span>
          <h3 className="text-2xl leading-tight font-semibold tracking-[-0.015em]">{dinner.name}</h3>
          {dinner.rating > 0 && !isToday && <Stars count={dinner.rating} />}
          {dinner.atHome && <span className="text-sm text-[#ededed]">{dinner.atHome.count} at home</span>}
        </div>
        <div className="pointer-events-auto flex gap-2.5">
          {planned.isCooked ? (
            <>
              <Button look="outline" className={main} href={`/rate?planned=${planned.id}`}>{planned.rating ? 'Change rating' : 'Rate dinner'}</Button>
              <Button look="outline" className={side} icon={Undo2} disabled={undoCooked.isBusy} onClick={() => void undoCooked.run({ plannedId: planned.id })}>Undo</Button>
            </>
          ) : (
            <>
              {isEasy && day.day <= today ? (
                <Button look="outline" className={main} icon={Star} disabled={cooked.isBusy} onClick={markCooked}>Rate dinner</Button>
              ) : (
                <Button look="outline" className={main} href={isToday ? `${dinnerHref}&tab=steps` : dinnerHref}>{isToday ? 'Start cooking' : 'Open dinner'}</Button>
              )}
              <Button look="outline" className={side} icon={ArrowLeftRight} href={`/pick?day=${day.day}`}>Change</Button>
            </>
          )}
        </div>
      </div>
      <div className="pointer-events-none absolute top-3.5 right-3.5"><DinnerTag type={dinner.type} /></div>
    </section>
  )
}

const NEWEST = 4

/** Adds to the next list without opening it, with what was added last so a new item is seen to arrive. */
function ListCard({ trip }: { trip: NonNullable<HomeData['trip']> }) {
  const store = shoppingStore(trip.id)
  const { view } = useList(store)
  const left = (view?.items ?? []).filter((i) => statusOf(i.marks) === 'todo').sort((a, b) => b.position - a.position)
  const href = `/trip?id=${trip.id}`
  return (
    <section aria-label="Shopping list" className="flex flex-col rounded-[14px] border bg-card px-4 pt-3 pb-1">
      <Link href={href} className="mb-3 flex items-center gap-2 text-inherit no-underline">
        <span className="flex-1 font-semibold">Shopping on {shortDate(trip.shopOn)}</span>
        {view && <span className="text-sm text-muted-foreground">{left.length} to buy</span>}
        <Forward />
      </Link>
      <AddItem isForNextList store={store} className="mb-2" />
      <ul className="divide-y">
        {left.slice(0, NEWEST).map((i) => (
          <li key={i.id}>
            <Link href={`${href}&item=${i.id}`} className="flex min-h-11 items-center gap-3 text-inherit no-underline">
              <span className="min-w-0 flex-1 truncate font-medium">{i.name}</span>
              <span className="text-[15px] text-muted-foreground">{formatAmount(i)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** In a second half the pay period already holds what the first half left, so it is the same as the month and shows once. */
function BudgetCard({ data }: { data: HomeData }) {
  const shown = data.left.slice(0, 3)
  const period = { href: `/budget?period=${data.period}`, amounts: shown.map((c) => ({ left: c.limitCents - c.spentCents, limit: c.limitCents })) }
  const rows = data.period.endsWith('-2')
    ? [{ label: `${data.month}, second half`, ...period }]
    : [{ label: 'Pay period', ...period }, { label: data.month, href: '/budget', amounts: shown.map((c) => ({ left: c.monthLeftCents, limit: c.monthLimitCents })) }]
  return (
    <section className="flex flex-col gap-1 rounded-[14px] border bg-card px-4 py-3">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">Money</h2>
        {data.toReview.count > 0 && <Badge look="warning">{data.toReview.count} to review</Badge>}
      </div>
      {shown.length === 0 ? <Link href="/settings/budgets" className="text-sm text-muted-foreground no-underline">Set your budgets in Settings.</Link> : (
        <>
          <span aria-hidden className="flex gap-4">
            {shown.map((c) => <span key={c.id} className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{c.name}</span>)}
          </span>
          {rows.map((row) => (
            <Link key={row.label} href={row.href} className="-mx-2 flex flex-col gap-1 rounded-[10px] px-2 py-1.5 text-inherit no-underline">
              <span className="flex items-center gap-1 text-sm font-medium">{row.label}<Forward /></span>
              <span className="flex gap-4">
                {row.amounts.map(({ left, limit }, i) => (
                  <span key={shown[i]!.id} className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="sr-only">{shown[i]!.name}</span>
                    <span className={cn('money text-lg font-semibold', left !== null && left < 0 && 'text-danger')}>{left === null ? '—' : formatMoney(left)}</span>
                    {left !== null && <Bar isThin parts={[left < 0 ? { share: 1, tone: 'over' } : { share: limit ? left / limit : 0, tone: 'fill' }]} />}
                    {left !== null && limit !== null && <span className="money truncate text-xs text-muted-foreground">{left < 0 ? 'over' : 'of'} {formatMoney(limit)}</span>}
                  </span>
                ))}
              </span>
            </Link>
          ))}
        </>
      )}
      {data.money && <MoneyRow money={data.money} />}
    </section>
  )
}

const MOST_ALERTS = 2

/** Savings against the goal, what goes to the cards, and only what needs someone. */
function MoneyRow({ money }: { money: NonNullable<HomeData['money']> }) {
  const { plan, month } = money
  if (!plan) return <Link href={setupHref(month)} className="-mx-2 mt-1 flex items-center gap-1 rounded-[10px] border-t px-2 pt-2.5 pb-1.5 font-medium text-inherit no-underline">Plan {money.label}<Forward /></Link>
  const isShort = plan.gapCents > 0
  const alerts = [
    ...(plan.rowsToReview > 0 ? [{ href: cashHref(month), text: `${plural(plan.rowsToReview, 'bill')} to check` }] : []),
    ...(isShort ? [{ href: settleHref(month), text: `Short ${formatMoney(plan.gapCents)} this month` }] : []),
    ...plan.setupIssues.map((issue) => ({ href: issue === 'debt-split' ? settleHref(month) : setupHref(month), text: SETUP_ALERTS[issue] })),
    ...plan.incomplete.map((r) => ({ href: `/receipt?id=${r.receiptId}`, text: `Say how ${r.title} was paid` })),
  ]
  const goal = plan.goalCents
  const tile = '-mx-2 flex min-w-0 flex-1 flex-col gap-1 rounded-[10px] px-2 py-1.5 text-inherit no-underline'
  return (
    <>
      <div className="mt-1 flex gap-4 border-t pt-1.5">
        <Link href={settleHref(month)} className={tile}>
          <span className="flex items-center gap-1 text-sm font-medium">Savings{plan.isFinal ? '' : ', not final'}<Forward /></span>
          <span className="flex items-center gap-2"><span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: plan.tone === null ? 'transparent' : toneColour(plan.tone) }} /><span className="money text-lg font-semibold">{formatMoney(plan.netCents)}</span></span>
          {goal !== null && goal > 0 && <Bar isThin parts={[{ share: Math.max(0, plan.netCents) / goal, tone: 'fill' }]} />}
          {goal !== null && goal > 0 && !isShort && <span className="text-xs text-muted-foreground tabular-nums">{plan.netCents < goal ? `${formatMoney(goal - plan.netCents)} to the ${formatMoney(goal)} goal` : `${formatMoney(plan.netCents - goal)} over the goal`}</span>}
        </Link>
        <Link href={settleHref(month)} className={tile}>
          <span className="flex items-center gap-1 text-sm font-medium">Extra to cards{plan.isFinal ? '' : ', not final'}<Forward /></span>
          <span className="money text-lg font-semibold">{formatMoney(plan.extraCents)}</span>
          {plan.lenders.length > 0 && <span className="text-xs text-muted-foreground tabular-nums">{plan.lenders.map((l) => `${l.name} ${formatMoney(l.totalCents)}`).join(' · ')}</span>}
        </Link>
      </div>
      {alerts.length > 0 && (
        <div className="mt-1 flex flex-col gap-1.5">
          {alerts.slice(0, MOST_ALERTS).map((a, i) => (
            <Link key={`${a.href}-${i}`} href={a.href} className="flex min-h-11 items-center gap-2 rounded-[10px] border border-warning-border bg-warning px-3 text-sm font-medium text-warning-foreground no-underline">
              <AlertTriangle aria-hidden size={16} /><span className="flex-1">{a.text}</span><ChevronRight aria-hidden size={16} />
            </Link>
          ))}
          {alerts.length > MOST_ALERTS && <Link href="/budget" className="text-sm font-medium text-link">and {alerts.length - MOST_ALERTS} more</Link>}
        </div>
      )}
    </>
  )
}
