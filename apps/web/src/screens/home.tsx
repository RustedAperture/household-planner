'use client'

import { dayOfMonth, formatMoney, longDate, weekday } from '@planner/core/domain'
import type { QueryResult } from '@planner/core'
import { ArrowLeftRight, Check, ChevronLeft, ChevronRight, Plus, ShoppingCart, Undo2, Utensils } from 'lucide-react'
import { useChange, useRead } from '@/client/api'
import { go, Link, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { DINNER_TYPES, DinnerTag, Head, Nav, Screen, Stars, Waiting, type DinnerType } from '@/components/parts'
import { Badge, Bar, Button, Card, cn, Forward, IconButton } from '@/components/ui'

type HomeData = QueryResult<'home'>
type PlanDay = HomeData['days'][number]

export function Home() {
  const { get } = useRoute()
  const page = Number(get('page') ?? 0) || 0
  const { data, error, refetch } = useRead('home', { page })
  return (
    <Screen>
      <Head group="Home" at="Plan" />
      {data ? <Plan data={data} page={page} pickedDay={get('day')} /> : <Waiting error={error} onRetry={refetch} />}
      <Nav at="Home" />
    </Screen>
  )
}

function Plan({ data, page, pickedDay }: { data: HomeData; page: number; pickedDay?: string }) {
  const find = (day?: string) => data.days.find((d) => d.day === day)
  const picked = find(pickedDay) ?? find(data.today) ?? data.days.find((d) => d.planned) ?? data.days[0]!
  const turn = (by: number) => go(`/?page=${page + by}`, { isReplacing: true })
  return (
    <main className="flex flex-col gap-4 px-5 pb-6">
      <div className="flex items-center gap-3">
        <IconButton icon={ChevronLeft} label="Previous 14 days" className="border" onClick={() => turn(-1)} />
        <h2 className="flex-1 text-center text-[17px] font-semibold">{data.range}</h2>
        <IconButton icon={ChevronRight} label="Next 14 days" className="border" onClick={() => turn(1)} />
      </div>
      {data.askCooked && page === 0 && <AskCooked {...data.askCooked} />}
      <div className="grid grid-cols-7 gap-x-[5px] gap-y-4">
        {data.days.map((d) => <DayCell key={d.day} day={d} today={data.today} isPicked={d.day === picked.day} page={page} />)}
      </div>
      <DayCard day={picked} today={data.today} />
      <BudgetCard data={data} />
    </main>
  )
}

function DayCell({ day, today, isPicked, page }: { day: PlanDay; today: string; isPicked: boolean; page: number }) {
  const { planned } = day
  const isToday = day.day === today
  const type = planned?.dinner && DINNER_TYPES[planned.dinner.type as DinnerType]
  const Icon = type?.icon ?? (day.isShoppingDay ? ShoppingCart : planned ? Utensils : Plus)
  const isEmpty = !planned && !day.isShoppingDay
  const what = planned ? (planned.dinner?.name ?? 'Eating out') : day.isShoppingDay ? 'Shopping day' : 'nothing planned'
  return (
    <button
      type="button"
      aria-label={`${longDate(day.day)}: ${what}`}
      aria-current={isPicked ? 'date' : undefined}
      onClick={() => (isEmpty && day.day >= today ? go(`/pick?day=${day.day}`) : go(`/?page=${page}&day=${day.day}`, { isReplacing: true }))}
      className={cn('flex h-[78px] flex-col items-center justify-center gap-[5px] rounded-xl border', type?.className ?? 'text-muted-foreground', isEmpty ? 'border-dashed border-control' : 'border-transparent', !isEmpty && !type && 'bg-muted', isPicked && 'ring-2 ring-foreground ring-offset-2 ring-offset-background')}
    >
      <span className={cn('text-[13px] leading-none', isToday && 'font-semibold')}>{isToday ? 'Today' : weekday(day.day).slice(0, 3)}</span>
      <span className="text-lg leading-none font-semibold text-foreground">{dayOfMonth(day.day)}</span>
      {planned?.isCooked ? <Check aria-label="Cooked" size={17} strokeWidth={3} /> : <Icon aria-hidden size={17} />}
    </button>
  )
}

function AskCooked({ plannedId, name }: { plannedId: string; name: string }) {
  const cooked = useChange('markCooked')
  const not = useChange('answerNotCooked')
  return (
    <Card className="gap-3.5 p-4">
      <p className="font-medium">Did you cook {name} yesterday?</p>
      <div className="grid grid-cols-2 gap-2.5">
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
      <Card className="gap-3.5 p-4">
        <div>
          <p className="text-[15px] text-muted-foreground">{label}</p>
          <p className="text-[22px] font-semibold tracking-[-0.01em]">{planned ? 'Eating out' : day.isShoppingDay ? 'Shopping day' : 'Nothing planned'}</p>
        </div>
        <Button look={planned ? 'outline' : 'primary'} icon={planned ? ArrowLeftRight : Plus} href={`/pick?day=${day.day}`}>{planned ? 'Change' : 'Pick a dinner'}</Button>
      </Card>
    )
  }

  const { dinner } = planned
  const isEasy = dinner.type === 'Easy'
  const dinnerHref = `/dinner?planned=${planned.id}`
  const main = 'flex-1 border-white'
  const side = 'border-white/60 bg-black/45 text-white'
  const markCooked = async () => {
    if (await cooked.run({ plannedId: planned.id })) toast(`${dinner.name} is cooked`)
  }
  return (
    <section aria-label={label} className="relative h-[262px] overflow-hidden rounded-[18px] bg-[linear-gradient(135deg,#d8b98f,#a8754a)]">
      {dinner.photoId && <img src={`/api/photos/${dinner.photoId}`} alt="" className="absolute inset-0 size-full object-cover" />}
      {/* Dark behind the whole text block, so white text is readable over any photo. */}
      <Link href={dinnerHref} aria-label={`Open ${dinner.name}`} className="absolute inset-0 bg-[linear-gradient(to_top,rgba(0,0,0,.86)_0%,rgba(0,0,0,.72)_48%,rgba(0,0,0,0)_82%)]" />
      <div className="pointer-events-none absolute top-3.5 right-3.5"><DinnerTag type={dinner.type} /></div>
      <div className="pointer-events-none absolute inset-x-4 bottom-4 flex flex-col gap-3.5">
        <div className="flex flex-col gap-1 text-white">
          <span className="text-[15px] font-medium text-[#ededed]">{planned.isCooked && isToday ? 'Cooked tonight' : label}</span>
          <h3 className="text-2xl leading-tight font-semibold tracking-[-0.015em]">{dinner.name}</h3>
          {dinner.rating > 0 && !isToday && <Stars count={dinner.rating} />}
          {dinner.atHome && <span className="text-sm text-[#ededed]">{dinner.atHome.count} at home</span>}
          {planned.note && !planned.isCooked && <span className="line-clamp-2 text-[15px] text-[#ededed]">{planned.note}</span>}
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
                <Button look="outline" className={main} icon={Check} disabled={cooked.isBusy} onClick={markCooked}>Cooked</Button>
              ) : (
                <Button look="outline" className={main} href={isToday ? `${dinnerHref}&tab=steps` : dinnerHref}>{isToday ? 'Start cooking' : 'Open dinner'}</Button>
              )}
              <Button look="outline" className={side} icon={ArrowLeftRight} href={`/pick?day=${day.day}`}>Change</Button>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

function BudgetCard({ data }: { data: HomeData }) {
  return (
    <Link href="/budget" className="flex flex-col gap-3 rounded-2xl border px-4 pt-3.5 pb-4 text-inherit no-underline">
      <span className="flex items-center gap-2">
        <span className="flex-1 font-semibold">Left this pay period</span>
        {data.toReview.count > 0 && <Badge look="warning">{data.toReview.count} to review</Badge>}
        <Forward />
      </span>
      {data.left.length === 0 ? <span className="text-sm text-muted-foreground">Set your budgets in Settings.</span> : (
        <span className="flex gap-4">
          {data.left.slice(0, 3).map((c) => {
            const left = c.limitCents - c.spentCents
            return (
              <span key={c.id} className="flex min-w-0 flex-1 flex-col gap-[5px]">
                <span className="truncate text-sm text-muted-foreground">{c.name}</span>
                <span className={cn('money text-lg font-semibold', left < 0 && 'text-danger')}>{formatMoney(left)}</span>
                <Bar isThin parts={[{ share: c.limitCents ? Math.max(0, left) / c.limitCents : 0, tone: 'fill' }]} />
              </span>
            )
          })}
        </span>
      )}
    </Link>
  )
}
