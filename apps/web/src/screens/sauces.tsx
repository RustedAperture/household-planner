'use client'

import type { QueryResult } from '@planner/core'
import { monthDay } from '@planner/core/domain'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useChange, useRead } from '@/client/api'
import { go, Link } from '@/client/router'
import { toast } from '@/client/toast'
import { Empty, Photo, Waiting } from '@/components/parts'
import { Button, CheckBox, Row, Rows, Sheet, StepperRow } from '@/components/ui'

type SauceCard = QueryResult<'sauces'>[number]

const dinners = (count: number) => `${count} dinner${count === 1 ? '' : 's'}`

/** What a batch makes, and what is left of the one at home. */
export const batchText = (makes: number, left: number | null) =>
  [`Makes ${dinners(makes)}`, left === null ? 'in stock' : left > 0 && `${dinners(left)} left at home`].filter(Boolean).join(', ')

export function SauceList() {
  const { data, error, refetch } = useRead('sauces')
  if (!data) return <Waiting error={error} onRetry={refetch} />
  return (
    <>
      <ul className="two-up divide-y rounded-[14px] border bg-card px-3.5">
        {data.map((s) => (
          <li key={s.id} className="grid">
            <Link href={`/dinner?id=${s.id}`} className="flex min-h-19 items-center gap-3 py-2 text-inherit no-underline">
              <Photo id={s.photoId} alt="" className="size-15" />
              <SauceWords sauce={s} />
            </Link>
          </li>
        ))}
      </ul>
      {data.length === 0 && <Empty>No sauces yet.</Empty>}
      <Button look="outline" icon={Plus} href="/dinners/new?kind=sauce">Add a sauce</Button>
    </>
  )
}

const SauceWords = ({ sauce: s }: { sauce: SauceCard }) => (
  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
    <span className="font-medium">{s.name}</span>
    <span className="text-sm text-muted-foreground">{batchText(s.makes, s.dinnersLeft)}</span>
  </span>
)

/** Chooses a dinner's sauces, for this day or for every date. */
export function SauceSheet({ dinnerId, planned, chosen, onClose }: { dinnerId: string; planned: { id: string; day: string } | null; chosen: string[]; onClose: () => void }) {
  const { data, error, refetch } = useRead('sauces')
  const [picked, setPicked] = useState(chosen)
  const set = useChange('setSauces')
  const save = async (scope: 'all' | 'day') => {
    // A sauce that was started but never saved is still ticked.
    if (await set.run({ dinnerId, plannedId: planned?.id ?? null, scope, sauceIds: picked.filter((id) => data?.some((s) => s.id === id)) })) onClose()
  }
  /** Leaves the ticks in this page's address, with the new sauce among them, so coming back opens this again. */
  const makeNew = () => {
    const sauceId = crypto.randomUUID()
    const at = planned ? `planned=${planned.id}` : `id=${dinnerId}`
    go(`/dinner?${at}&sauces=${[...picked, sauceId].join(',')}`, { isReplacing: true })
    go(`/dinners/new?kind=sauce&sauce=${sauceId}&${at}`)
  }
  const newSauce = <Button look="outline" icon={Plus} onClick={makeNew}>New sauce</Button>
  return (
    <Sheet title="Sauces" isOpen onClose={onClose}>
      {!data ? <Waiting error={error} onRetry={refetch} /> : data.length === 0 ? (
        <>
          <p className="text-muted-foreground">No sauces yet.</p>
          {newSauce}
        </>
      ) : (
        <>
          <Rows>
            {data.map((s) => (
              <Row key={s.id} className="min-h-15 gap-2">
                <CheckBox label={s.name} isOn={picked.includes(s.id)} onChange={() => setPicked(picked.includes(s.id) ? picked.filter((id) => id !== s.id) : [...picked, s.id])} />
                <SauceWords sauce={s} />
              </Row>
            ))}
          </Rows>
          {newSauce}
          {planned && <Button disabled={set.isBusy} onClick={() => void save('day')}>Only for {monthDay(planned.day)}</Button>}
          <Button look={planned ? 'outline' : 'primary'} disabled={set.isBusy} onClick={() => void save('all')}>{planned ? 'Every time' : 'Save'}</Button>
        </>
      )}
    </Sheet>
  )
}

/** After making a batch: what is left, to correct right away. */
export function BatchSheet({ batchId, onClose }: { batchId: string; onClose: () => void }) {
  const { data, error, refetch } = useRead('batch', { batchId })
  return (
    <Sheet title={data ? `${data.name} ${data.isBaking ? 'baked' : 'made'}` : 'Batch'} sub="What is left in the pantry" isOpen onClose={onClose}>
      {data ? <BatchForm data={data} onClose={onClose} /> : <Waiting error={error} onRetry={refetch} />}
    </Sheet>
  )
}

function BatchForm({ data, onClose }: { data: QueryResult<'batch'>; onClose: () => void }) {
  // Only what this person changed, so saving keeps what the other one counted meanwhile.
  const [left, setLeft] = useState(new Map<string, number>())
  const setStock = useChange('setPantryStock')
  const undoBatch = useChange('undoBatch')
  const undoBaked = useChange('undoBaked')
  const isBusy = setStock.isBusy || undoBatch.isBusy || undoBaked.isBusy
  return (
    <>
      <Rows>
        {data.left.map((l) => (
          <div key={l.pantryItemId} className="py-1.5"><StepperRow isSmall label={l.name} value={left.get(l.pantryItemId) ?? l.dinnersLeft} onChange={(count) => setLeft(new Map(left).set(l.pantryItemId, count))} /></div>
        ))}
      </Rows>
      <Button disabled={isBusy} onClick={async () => {
        for (const [pantryItemId, dinnersLeft] of left) if (!(await setStock.run({ pantryItemId, dinnersLeft }))) return
        onClose()
      }}>Done</Button>
      <Button look="outline" disabled={isBusy} onClick={async () => {
        if (!(await (data.isBaking ? undoBaked.run({ bakeId: data.batchId }) : undoBatch.run({ batchId: data.batchId })))) return
        onClose()
        toast(data.isBaking ? 'Baking taken back' : 'Batch taken back')
      }}>Undo</Button>
    </>
  )
}
