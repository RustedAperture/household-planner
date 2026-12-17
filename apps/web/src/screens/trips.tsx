'use client'

import { addDays, checksFor, formatMoney, listChangesOf, longDate, measureText, monthDay, shortDate, weekdayNumber } from '@planner/core/domain'
import { CalendarPlus, Check, Pencil, Plus, X } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useState } from 'react'
import { fetchRead, useChange, useRead } from '@/client/api'
import { go, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Column, Columns, Footer, Head, Nav, Screen, Top, Waiting } from '@/components/parts'
import { Badge, Bar, Button, Card, cn, Confirm, Forward, IconButton, Row, Rows, Section, Sheet } from '@/components/ui'
import type { MutationInputs, QueryResult } from '@planner/core'
import { useQueries } from '@tanstack/react-query'

export function Trips() {
  const { data, error, refetch } = useRead('trips')
  const [open, setOpen] = useState<{ what: 'dates' | 'remove'; trip: OpenTrip }>()
  const finish = useChange('finishTrip')
  const shoppingIsDone = async ({ id: tripId }: OpenTrip) => {
    if (await finish.run({ tripId, isDone: true })) toast('Shopping is done', { label: 'Undo', run: () => void finish.run({ tripId, isDone: false }) })
  }
  // How many things to check is worked out from each whole list, the same way the list itself does it.
  const lists = useQueries({ queries: (data?.open ?? []).map((t) => ({ queryKey: ['shopping', { tripId: t.id }], queryFn: () => fetchRead('shopping', { tripId: t.id }) })) })
  return (
    <Screen>
      <Head group="Trip" at="Shopping" />
      {!data ? <Waiting error={error} onRetry={refetch} /> : (
        <Body>
          <Columns className="wide:grid-cols-[11fr_9fr]">
            <Column>
              {data.open.map((trip, i) => {
                const list = lists[i]?.data
                const toCheck = list ? checksFor(list).length + (listChangesOf(list) ? 1 : 0) : 0
                return (
                  <Card key={trip.id} className="gap-4 p-[18px]">
                    <div className="-my-1.5 flex items-center gap-1">
                      <h2 className="text-xl font-semibold tracking-[-0.01em]">{shortDate(trip.shopOn)}</h2>
                      <IconButton icon={Pencil} label={`Change dates of ${longDate(trip.shopOn)}`} className="text-muted-foreground" onClick={() => setOpen({ what: 'dates', trip })} />
                      <span className="flex-1" />
                      {toCheck > 0 && <Badge look="warning">{toCheck} to check</Badge>}
                      <IconButton icon={X} label={`Remove ${longDate(trip.shopOn)}`} className="-mr-2.5 text-muted-foreground" onClick={() => setOpen({ what: 'remove', trip })} />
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
                      <Button look="outline" icon={Check} className="flex-1" disabled={finish.isBusy} onClick={() => void shoppingIsDone(trip)}>Shopping is done</Button>
                    </div>
                  </Card>
                )
              })}
            </Column>
            <Column>
              {data.earlier.length > 0 && (
                <Section title="Earlier trips">
                  <Rows>{data.earlier.map((t) => <Row key={t.id} href={`/trip?id=${t.id}`}><span className="flex-1 font-medium">{monthDay(t.shopOn)}</span><Forward /></Row>)}</Rows>
                </Section>
              )}
              <Button look="outline" icon={Plus} href="/trips/new">Start a new trip</Button>
            </Column>
          </Columns>
        </Body>
      )}
      <Nav at="Trip" />
      <AnimatePresence>
      {open?.what === 'dates' && <ChangeDates key="dates" trip={open.trip} onClose={() => setOpen(undefined)} />}
      {open?.what === 'remove' && <RemoveTrip key="remove" trip={open.trip} onClose={() => setOpen(undefined)} />}
      </AnimatePresence>
    </Screen>
  )
}

function ChangeDates({ trip, onClose }: { trip: OpenTrip; onClose: () => void }) {
  const [dates, setDates] = useState<TripDates>({ shopOn: trip.shopOn, firstDinner: trip.firstDinner, lastDinner: trip.lastDinner })
  const move = useChange('updateTrip')
  return (
    <Sheet title="Change dates" isOpen onClose={onClose}>
      <DateRows dates={dates} onChange={setDates} />
      <Button disabled={move.isBusy || dates.lastDinner < dates.firstDinner} onClick={async () => { if (await move.run({ tripId: trip.id, ...dates })) onClose() }}>Save</Button>
    </Sheet>
  )
}

function RemoveTrip({ trip, onClose }: { trip: OpenTrip; onClose: () => void }) {
  const remove = useChange('removeTrip')
  return <Confirm title={`Remove the ${shortDate(trip.shopOn)} trip?`} text="Its list goes away. A trip with purchases or receipts stays." action="Remove" isOpen isBusy={remove.isBusy} onClose={onClose} onConfirm={async () => { await remove.run({ tripId: trip.id }); onClose() }} />
}

export function NewTrip() {
  const { data, error, refetch } = useRead('trips')
  const { get } = useRoute()
  const foods = get('foods')
  // Planning the dinners is another screen, so the dates chosen so far are kept in the address.
  const [shopOn, firstDinner, lastDinner] = [get('shopOn'), get('first'), get('last')]
  const start = shopOn && firstDinner && lastDinner ? { shopOn, firstDinner, lastDinner } : data?.next
  return (
    <Screen>
      <Top title="New trip" parent="/trips" />
      {start ? <TripForm start={start} foods={foods ? JSON.parse(foods) : []} /> : <Waiting error={error} onRetry={refetch} />}
    </Screen>
  )
}

/** The phone's own date picker, shown as "Sat, Dec 26". */
export function DatePick({ label, value, onChange, className, isMissing }: { label: string; value: string; onChange: (day: string) => void; className?: string; isMissing?: boolean }) {
  return (
    <span className={cn('relative flex h-11 w-34 items-center justify-center rounded-[10px] border border-input bg-card text-[15px] font-medium focus-within:outline-2 focus-within:outline-link', isMissing && 'border-[#b7791f] bg-warning text-warning-foreground', className)}>
      <span aria-hidden>{value ? shortDate(value) : 'Choose'}</span>
      <input type="date" aria-label={label} aria-invalid={isMissing || undefined} value={value} onClick={(e) => e.currentTarget.showPicker?.()} onChange={(e) => e.target.value && onChange(e.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
    </span>
  )
}

type OpenTrip = QueryResult<'trips'>['open'][number]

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

/** A food to put on the new list, with the amount to buy when it is known. */
type FoodToAdd = NonNullable<MutationInputs['createTrip']['foods']>[number]

function TripForm({ start, foods }: { start: TripDates; foods: FoodToAdd[] }) {
  const [dates, setDates] = useState(start)
  const [tripId] = useState(() => crypto.randomUUID())
  const create = useChange('createTrip')
  const { data } = useRead('tripDinners', { first: dates.firstDinner, last: dates.lastDinner })
  const isOrderWrong = dates.lastDinner < dates.firstDinner
  return (
    <>
      <Body>
        <Columns className="wide:grid-cols-[2fr_3fr]">
          <Column>
            <DateRows dates={dates} onChange={setDates} />
          </Column>
          <Column>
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
                <Button look="outline" icon={CalendarPlus} onClick={() => {
                  const kept = new URLSearchParams({ shopOn: dates.shopOn, first: dates.firstDinner, last: dates.lastDinner, ...(foods.length > 0 && { foods: JSON.stringify(foods) }) })
                  go(`/trips/new?${kept}`, { isReplacing: true })
                  go(`/trips/plan?first=${dates.firstDinner}&last=${dates.lastDinner}`)
                }}>Plan more dinners</Button>
              </Section>
            )}
            {foods.length > 0 && <Section title="Also on the list"><Rows>{foods.map((food) => typeof food === 'string' ? <Row key={food} className="min-h-[50px] font-medium">{food}</Row> : (
              <Row key={food.name} className="min-h-[50px]">
                <span className="flex-1 font-medium">{food.name}</span>
                <span className="text-[15px] text-muted-foreground">{measureText(food, 'exact')}</span>
              </Row>
            ))}</Rows></Section>}
          </Column>
        </Columns>
      </Body>
      <Footer>
        <Button disabled={create.isBusy || isOrderWrong} onClick={async () => {
          const done = await create.run({ tripId, ...dates, foods })
          if (done) go(`/trip?id=${tripId}`, { isReplacing: true })
        }}>Make the list</Button>
      </Footer>
    </>
  )
}
