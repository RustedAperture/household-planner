'use client'

import { addDays, formatMoney, longDate, monthDay, shortDate, weekdayNumber } from '@planner/core/domain'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { fetchRead, useChange, useRead } from '@/client/api'
import { go, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Footer, Head, Nav, Screen, Top, Waiting } from '@/components/parts'
import { Badge, Bar, Button, Card, Confirm, Forward, Row, Rows, Section, Sheet } from '@/components/ui'
import { checksFor } from '@planner/core/domain'
import { useQueries } from '@tanstack/react-query'

export function Trips() {
  const { data, error, refetch } = useRead('trips')
  const [managed, setManaged] = useState<TripDates & { id: string }>()
  // How many things to check is worked out from each whole list, the same way the list itself does it.
  const lists = useQueries({ queries: (data?.open ?? []).map((t) => ({ queryKey: ['shopping', { tripId: t.id }], queryFn: () => fetchRead('shopping', { tripId: t.id }) })) })
  return (
    <Screen>
      <Head group="Trip" at="Shopping" />
      {!data ? <Waiting error={error} onRetry={refetch} /> : (
        <Body>
          {data.open.map((trip, i) => {
            const toCheck = lists[i]?.data ? checksFor(lists[i].data).length : 0
            return (
              <Card key={trip.id} className="gap-4 p-[18px]">
                <div className="flex items-center gap-3">
                  <h2 className="flex-1 text-xl font-semibold tracking-[-0.01em]">{shortDate(trip.shopOn)}</h2>
                  {toCheck > 0 && <Badge look="warning">{toCheck} to check</Badge>}
                </div>
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-baseline gap-1.5">
                    <span className="money text-[17px] font-semibold">{formatMoney(trip.listCents)}</span>
                    <span className="flex-1 text-[15px] text-muted-foreground">{trip.budgetCents !== null && `of ${formatMoney(trip.budgetCents).replace('.00', '')}`}</span>
                    <span className="text-[15px] text-muted-foreground">{trip.itemCount} items</span>
                  </div>
                  {trip.budgetCents !== null && <Bar parts={[{ share: trip.listCents / (trip.budgetCents || 1), tone: trip.listCents > trip.budgetCents ? 'over' : 'fill' }]} />}
                </div>
                <div className="flex gap-2.5">
                  <Button href={`/trip?id=${trip.id}`} className="flex-1">Open list</Button>
                  <Button look="outline" onClick={() => setManaged(trip)} aria-label={`More for ${longDate(trip.shopOn)}`}>More</Button>
                </div>
              </Card>
            )
          })}
          {data.earlier.length > 0 && (
            <Section title="Earlier trips">
              <Rows>{data.earlier.map((t) => <Row key={t.id} href={`/trip?id=${t.id}`}><span className="flex-1 font-medium">{monthDay(t.shopOn)}</span><Forward /></Row>)}</Rows>
            </Section>
          )}
          <Button look="outline" icon={Plus} href="/trips/new">Start a new trip</Button>
        </Body>
      )}
      <Nav at="Trip" />
      {managed && <ManageTrip trip={managed} onClose={() => setManaged(undefined)} />}
    </Screen>
  )
}

function ManageTrip({ trip, onClose }: { trip: TripDates & { id: string }; onClose: () => void }) {
  const tripId = trip.id
  const { data } = useRead('listChanges', { tripId })
  const [isPreviewing, setIsPreviewing] = useState(false)
  const [isRemoving, setIsRemoving] = useState(false)
  const [dates, setDates] = useState<TripDates>()
  const move = useChange('updateTrip')
  const remake = useChange('remakeList')
  const finish = useChange('finishTrip')
  const remove = useChange('removeTrip')
  const isSame = data && data.add.length + data.change.length + data.remove.length === 0

  if (isRemoving) {
    return <Confirm title="Remove this trip?" text="Its list goes away. A trip with purchases or receipts stays." action="Remove" isOpen isBusy={remove.isBusy} onClose={onClose} onConfirm={async () => { await remove.run({ tripId }); onClose() }} />
  }
  if (dates) {
    return (
      <Sheet title="Change dates" isOpen onClose={onClose}>
        <DateRows dates={dates} onChange={setDates} />
        <Button disabled={move.isBusy || dates.lastDinner < dates.firstDinner} onClick={async () => { if (await move.run({ tripId, ...dates })) onClose() }}>Save</Button>
      </Sheet>
    )
  }
  if (isPreviewing && data) {
    return (
      <Sheet title="Make the list again" isOpen onClose={onClose}>
        {isSame ? <p className="text-muted-foreground">The list already matches the dinners.</p> : (
          <>
            {data.add.length > 0 && <Section title="Add"><Rows>{data.add.map((a) => <Row key={a.name} className="min-h-12"><span className="flex-1 font-medium">{a.name}</span><span className="text-sm text-muted-foreground">{a.text}</span></Row>)}</Rows></Section>}
            {data.change.length > 0 && <Section title="Change"><Rows>{data.change.map((c) => <Row key={c.name} className="min-h-12"><span className="flex-1 font-medium">{c.name}</span><span className="text-sm text-muted-foreground">{c.isDinnersOnly ? 'dinners' : `${c.from || '–'} to ${c.to || '–'}`}</span></Row>)}</Rows></Section>}
            {data.remove.length > 0 && <Section title="Remove"><Rows>{data.remove.map((r) => <Row key={r.itemId} className="min-h-12"><span className="flex-1 font-medium">{r.name}</span></Row>)}</Rows></Section>}
            <Button disabled={remake.isBusy} onClick={async () => { if (await remake.run({ tripId })) onClose() }}>Make these changes</Button>
          </>
        )}
      </Sheet>
    )
  }
  return (
    <Sheet title="This trip" isOpen onClose={onClose}>
      <Button look="outline" onClick={() => setIsPreviewing(true)} disabled={!data}>Make the list again</Button>
      <Button look="outline" onClick={() => setDates({ shopOn: trip.shopOn, firstDinner: trip.firstDinner, lastDinner: trip.lastDinner })}>Change dates</Button>
      <Button look="outline" disabled={finish.isBusy} onClick={async () => {
        if (!(await finish.run({ tripId, isDone: true }))) return
        toast('Shopping is done', { label: 'Undo', run: () => void finish.run({ tripId, isDone: false }) })
        onClose()
      }}>Shopping is done</Button>
      <Button look="danger" onClick={() => setIsRemoving(true)}>Remove trip</Button>
    </Sheet>
  )
}

export function NewTrip() {
  const { data, error, refetch } = useRead('trips')
  const foods = useRoute().get('foods')
  return (
    <Screen>
      <Top title="New trip" parent="/trips" />
      {data ? <TripForm start={data.next} foods={foods ? JSON.parse(foods) : []} /> : <Waiting error={error} onRetry={refetch} />}
    </Screen>
  )
}

/** The phone's own date picker, shown as "Sat, Dec 26". */
export function DatePick({ label, value, onChange, className }: { label: string; value: string; onChange: (day: string) => void; className?: string }) {
  return (
    <span className={`relative flex h-11 items-center justify-center rounded-[10px] border border-input bg-card text-[15px] font-medium focus-within:outline-2 focus-within:outline-link ${className ?? 'w-34'}`}>
      <span aria-hidden>{value ? shortDate(value) : 'Choose'}</span>
      <input type="date" aria-label={label} value={value} onClick={(e) => e.currentTarget.showPicker?.()} onChange={(e) => e.target.value && onChange(e.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
    </span>
  )
}

interface TripDates {
  shopOn: string
  firstDinner: string
  lastDinner: string
}

function DateRows({ dates, onChange }: { dates: TripDates; onChange: (dates: TripDates) => void }) {
  const rows: [string, keyof TripDates][] = [['Shopping day', 'shopOn'], ['First dinner', 'firstDinner'], ['Last dinner', 'lastDinner']]
  const set = (patch: Partial<TripDates>) => onChange({ ...dates, ...patch })
  return (
    <>
      <Rows>
        {rows.map(([label, field]) => (
          <Row key={field} className="min-h-[58px]">
            <span className="flex-1 font-medium">{label}</span>
            <DatePick label={label} value={dates[field]} onChange={(day) => (field === 'shopOn' ? set({ shopOn: day, firstDinner: addDays(day, 1) > dates.lastDinner ? addDays(day, 1) : dates.firstDinner }) : set({ [field]: day }))} />
          </Row>
        ))}
      </Rows>
      {dates.lastDinner < dates.firstDinner && <p role="alert" className="text-danger">The last dinner is before the first one.</p>}
    </>
  )
}

function TripForm({ start, foods }: { start: TripDates; foods: string[] }) {
  const [dates, setDates] = useState(start)
  const [tripId] = useState(() => crypto.randomUUID())
  const create = useChange('createTrip')
  const addFoods = useChange('addFoods')
  const { data } = useRead('tripDinners', { first: dates.firstDinner, last: dates.lastDinner })
  const isOrderWrong = dates.lastDinner < dates.firstDinner
  return (
    <>
      <Body>
        <DateRows dates={dates} onChange={setDates} />
        {data && !isOrderWrong && (
          <Section title="Dinners" side={<span className="text-sm text-muted-foreground">{data.dinners.length} of {data.dayCount} days planned</span>}>
            {data.dinners.length > 0 && (
              <Rows>
                {data.dinners.map((d) => (
                  <Row key={d.plannedId} href={d.isEatingOut ? `/pick?day=${d.day}` : `/dinner?planned=${d.plannedId}`} className="min-h-[50px] gap-2">
                    <span className="w-14 shrink-0 text-sm font-medium text-muted-foreground">{weekdayNumber(d.day)}</span>
                    <span className="flex-1 font-medium">{d.name}</span>
                    <Forward />
                  </Row>
                ))}
              </Rows>
            )}
            <Button look="outline" icon={Plus} href={`/?day=${dates.firstDinner}`}>Plan more dinners</Button>
          </Section>
        )}
        {foods.length > 0 && <Section title="Also on the list"><Rows>{foods.map((food) => <Row key={food} className="min-h-[50px] font-medium">{food}</Row>)}</Rows></Section>}
      </Body>
      <Footer>
        <Button disabled={create.isBusy || addFoods.isBusy || isOrderWrong} onClick={async () => {
          if (!(await create.run({ tripId, ...dates }))) return
          if (foods.length > 0) await addFoods.run({ tripId, foods })
          go(`/trip?id=${tripId}`, { isReplacing: true })
        }}>Make the list</Button>
      </Footer>
    </>
  )
}
