'use client'

import { addDays, longDate, shortDate } from '@planner/core/domain'
import { Plus, Store, X } from 'lucide-react'
import { useState } from 'react'
import { undo, useChange, useRead } from '@/client/api'
import { back, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Footer, PAGE, Screen, Top, Waiting } from '@/components/parts'
import { Button, Card, cn } from '@/components/ui'
import { Finder } from './dinners'
import { DayCell } from './home'

/** The days of one trip, with the dinners to put on them. */
export function PlanTrip() {
  const { get } = useRoute()
  const [first, last] = [get('first') ?? '', get('last') ?? '']
  const planned = useRead('tripDinners', { first, last }, { isOn: first !== '' })
  const dinners = useRead('dinners')
  const today = useRead('home').data?.today
  const [pickedDay, setPickedDay] = useState<string>()
  const [filledDay, setFilledDay] = useState('')
  const plan = useChange('planDinner')
  const eatOut = useChange('planEatingOut')
  const clear = useChange('clearDay')
  if (!first) return <Waiting error={new Error('Choose the dates first.')} />
  if (!planned.data || !dinners.data) return <Screen><Top title="Plan this trip" parent="/trips/new" /><Waiting error={planned.error ?? dinners.error} onRetry={() => void planned.refetch()} /></Screen>

  const days = Array.from({ length: planned.data.dayCount }, (_, i) => addDays(first, i))
  const on = new Map(planned.data.dinners.map((d) => [d.day, d]))
  const empty = days.filter((d) => !on.has(d))
  const day = pickedDay ?? empty.find((d) => d > filledDay) ?? empty[0] ?? (filledDay || days[0]!)
  const now = on.get(day)
  const isBusy = plan.isBusy || eatOut.isBusy || clear.isBusy

  const then = (done: { id: string } | null, text: string) => {
    if (!done) return
    setPickedDay(undefined)
    setFilledDay(day)
    toast(text, { label: 'Undo', run: () => void undo(done.id) })
  }
  return (
    <Screen>
      <Top title="Plan this trip" parent="/trips/new" sub={`${days.length - empty.length} of ${days.length} days planned`} />
      <main className={cn(PAGE, 'flex flex-col gap-4 px-5 pt-1 pb-6 wide:grid wide:grid-cols-[2fr_3fr] wide:items-start wide:gap-x-6')}>
        <div className="flex flex-col gap-4 wide:sticky wide:top-4">
          <div className="grid grid-cols-7 gap-x-[5px] gap-y-3">
            {days.map((d) => <DayCell key={d} day={d} isToday={d === today} dinner={on.get(d) ?? null} isCooked={on.get(d)?.isCooked ?? false} isPicked={d === day} ringId="trip-day" onClick={() => setPickedDay(d)} />)}
          </div>
          <h2 className="font-semibold">For {longDate(day)}</h2>
          {now && (
            <Card className="flex-row items-center gap-3 py-2 pr-2">
              <span className="flex-1 font-medium">{now.name}</span>
              {!now.isCooked && <Button look="outline" size="small" icon={X} disabled={isBusy} onClick={async () => {
                const done = await clear.run({ day })
                if (!done) return
                setPickedDay(day)
                toast(`${shortDate(day)} cleared`, { label: 'Undo', run: () => void undo(done.id) })
              }}>Clear</Button>}
            </Card>
          )}
          <div className="grid grid-cols-2 gap-2.5">
            <Button look="outline" icon={Plus} href={`/dinners/new?day=${day}`}>New dinner</Button>
            <Button look="outline" icon={Store} disabled={isBusy} onClick={async () => then(await eatOut.run({ day }), 'Eating out planned')}>Eating out</Button>
          </div>
        </div>
        <div className="flex flex-col gap-3.5">
          <Finder isOneColumn action="Add" dinners={dinners.data} onPick={async (d) => { if (!isBusy) then(await plan.run({ day, dinnerId: d.id }), `${d.name} planned for ${shortDate(day)}`) }} />
        </div>
      </main>
      <Footer><Button onClick={() => back('/trips/new')}>Done</Button></Footer>
    </Screen>
  )
}
