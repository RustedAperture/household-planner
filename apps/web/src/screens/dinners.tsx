'use client'

import type { QueryResult } from '@planner/core'
import { foodKey, longDate, shortDate, tagsOf } from '@planner/core/domain'
import { ArrowLeftRight, Plus, Star, Store, X } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { type ReactNode, useState } from 'react'
import { undo, useChange, useRead } from '@/client/api'
import { back, go, Link, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, DINNER_TYPES, DinnerTag, Empty, Head, Nav, PAGE, Photo, Screen, TabLinks, Top, Waiting } from '@/components/parts'
import { Button, Card, Chips, cn, SearchField, Sheet } from '@/components/ui'
import { leftAtHome } from './recipe-parts'
import { DatePick } from './trips'
import { UsualList } from './usuals'

type DinnerCard = QueryResult<'dinners'>[number]

/** The ones that come with the app. The household's own tags follow them in the same row. */
const FILTERS: Record<string, (d: DinnerCard) => boolean> = {
  Easy: (d) => d.type === 'Easy',
  Favourites: (d) => d.isFavourite,
  Protein: (d) => d.type === 'Protein' || d.type === 'Vegetarian protein',
  Vegetarian: (d) => d.type === 'Vegetarian' || d.type === 'Vegetarian protein',
  Carb: (d) => d.type === 'Carb',
  'Our own': (d) => d.isOwn && d.type !== 'Easy',
}

/** Choosing one of these replaces another. Everything else narrows the list further. */
const TYPES = ['Easy', 'Protein', 'Vegetarian', 'Carb']
const isIn = (d: DinnerCard, filter: string) => FILTERS[filter]?.(d) || d.tags.includes(filter)

function matchesSearch(item: DinnerCard | RecipeCard, words: string[]) {
  if (!words.length) return true
  const key = foodKey([item.name, item.source, ...item.tags].join(' '))
  return words.every((word) => key.includes(word))
}

export function Finder({ dinners, onPick, action, isOneColumn, beside }: { dinners: DinnerCard[]; onPick?: (dinner: DinnerCard) => void; action?: string; isOneColumn?: boolean; beside?: ReactNode }) {
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const pick = (filter: string) => {
    if (filter === 'All') return setPicked([])
    if (picked.includes(filter)) return setPicked(picked.filter((p) => p !== filter))
    setPicked([...picked.filter((p) => !(TYPES.includes(p) && TYPES.includes(filter))), filter])
  }
  const words = foodKey(search).split(' ').filter(Boolean)
  const shown = dinners.filter((d) => picked.every((p) => isIn(d, p)) && matchesSearch(d, words))
  return (
    <>
      <div className="flex gap-2.5">
        <div className="min-w-0 flex-1"><SearchField label="Search dinners" value={search} onChange={setSearch} /></div>
        {beside}
      </div>
      <Chips label="Show" options={[...new Set(['All', ...Object.keys(FILTERS), ...tagsOf(dinners)])]} value={picked.length > 0 ? picked : 'All'} onChange={pick} icons={{ Easy: DINNER_TYPES.Easy.icon, Protein: DINNER_TYPES.Protein.icon, Vegetarian: DINNER_TYPES.Vegetarian.icon, Carb: DINNER_TYPES.Carb.icon }} />
      {shown.length > 0 && <ul className={cn('rounded-[14px] border bg-card px-3.5 *:border-b *:last:border-b-0', !isOneColumn && 'two-up')}>
        {shown.map((d) => (
          <li key={d.id} className="grid">
            {onPick ? (
              <button type="button" onClick={() => onPick(d)} className="flex min-h-19 w-full items-center gap-3 py-2 text-left"><DinnerLine dinner={d} />{action && <span aria-hidden className="rounded-[10px] border border-input px-3 py-2 text-[15px] font-medium">{action}</span>}</button>
            ) : (
              <Link href={`/dinner?id=${d.id}`} className="flex min-h-19 items-center gap-3 py-2 text-inherit no-underline"><DinnerLine dinner={d} /></Link>
            )}
          </li>
        ))}
      </ul>}
      {shown.length === 0 && <Empty>{dinners.length === 0 ? 'No dinners yet.' : 'No dinner matches.'}</Empty>}
    </>
  )
}

function DinnerLine({ dinner: d }: { dinner: DinnerCard }) {
  return (
    <>
      <Photo id={d.displayPhotoId} alt="" className="size-15" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium">{d.name}</span>
        <span className="text-sm text-muted-foreground">{d.atHome ? `${d.atHome.count} in the ${d.atHome.place.toLowerCase()}` : [d.source || 'Our own', ...d.tags].join(', ')}</span>
      </span>
      {d.rating > 0 && <span aria-label={`${d.rating} out of 5`} role="img" className="flex items-center gap-1 text-[15px] font-semibold"><Star aria-hidden size={16} className="fill-star text-star-line" />{d.rating}</span>}
      <DinnerTag type={d.type} />
    </>
  )
}

const AREAS = ['Dinners', 'Breakfast', 'Snacks', 'Recipes'] as const

export function Food() {
  const { data, error, refetch } = useRead('dinners')
  const show = useRoute().get('show')
  const at = AREAS.find((a) => a.toLowerCase() === show) ?? 'Dinners'
  return (
    <Screen>
      <Head group="Home" at="Food" />
      <div className={cn(PAGE, 'flex px-5 pb-3.5')}><TabLinks id="food-areas" isScrolling tabs={AREAS.map((a) => [a, ''])} at={at} onPick={(name) => go(name === 'Dinners' ? '/dinners' : `/dinners?show=${name.toLowerCase()}`, { isReplacing: true })} /></div>
      {at === 'Recipes' ? <Body className="gap-3.5"><RecipeList /></Body> : at !== 'Dinners' ? <Body className="gap-3.5"><UsualList key={at} area={at} /></Body> : data ? (
        <Body className="gap-3.5">
          <Finder dinners={data} beside={<Button look="outline" icon={Plus} href="/dinners/new" aria-label="New dinner">New</Button>} />
        </Body>
      ) : <Waiting error={error} onRetry={refetch} />}
      <Nav at="Home" />
    </Screen>
  )
}

type RecipeCard = QueryResult<'recipes'>[number]

function RecipeList() {
  const { data, error, refetch } = useRead('recipes')
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState('All')
  if (!data) return <Waiting error={error} onRetry={refetch} />
  const tags = tagsOf(data)
  // A tag nobody uses any more has no chip left to turn it off.
  const tag = tags.includes(picked) ? picked : 'All'
  const words = foodKey(search).split(' ').filter(Boolean)
  const shown = data.filter((r) => (tag === 'All' || r.tags.includes(tag)) && matchesSearch(r, words))
  return (
    <>
      <div className="flex items-center gap-2.5">
        <div className="min-w-0 flex-1"><SearchField label="Search recipes" value={search} onChange={setSearch} /></div>
        <Button look="outline" icon={Plus} href="/recipes/new" aria-label="New recipe">New</Button>
      </div>
      <Chips label="Show" options={['All', ...tags]} value={tag} onChange={setPicked} />
      {shown.length > 0 && <ul className="two-up divide-y rounded-[14px] border bg-card px-3.5">
        {shown.map((r) => (
          <li key={r.id} className="grid">
            <Link href={`/recipe?id=${r.id}`} className="flex min-h-19 items-center gap-3 py-2 text-inherit no-underline"><RecipeLine recipe={r} /></Link>
          </li>
        ))}
      </ul>}
      {shown.length === 0 && <Empty>{data.length === 0 ? 'No recipes yet.' : 'No recipe matches.'}</Empty>}
    </>
  )
}

function RecipeLine({ recipe: r }: { recipe: RecipeCard }) {
  const about = r.bake?.bakedAt === null ? `On the ${shortDate(r.bake.shopOn)} trip` : r.servingsLeft > 0 ? leftAtHome(r.servingsLeft) : [r.source || 'Our own', ...r.tags].join(', ')
  return (
    <>
      <Photo id={r.photoId} alt="" className="size-15" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium">{r.name}</span>
        <span className="text-sm text-muted-foreground">{about}</span>
      </span>
      {r.rating > 0 && <span aria-label={`${r.rating} out of 5`} role="img" className="flex items-center gap-1 text-[15px] font-semibold"><Star aria-hidden size={16} className="fill-star text-star-line" />{r.rating}</span>}
    </>
  )
}

/** The dinners, with a way to choose one for a day. */
export function PickDinner() {
  const day = useRoute().get('day')
  const dinners = useRead('dinners')
  const home = useRead('home')
  const days = useRead('tripDinners', { first: day ?? '', last: day ?? '' }, { isOn: day !== undefined })
  const plan = useChange('planDinner')
  const eatOut = useChange('planEatingOut')
  const clear = useChange('clearDay')
  const move = useChange('moveDinner')
  const [isMoving, setIsMoving] = useState(false)
  if (!day) return <Waiting error={new Error('Choose a day first.')} />

  const now = days.data?.dinners[0]
  const isBusy = plan.isBusy || eatOut.isBusy || clear.isBusy || move.isBusy
  const then = (done: { id: string } | null, text: string, canUndo = true) => {
    if (!done) return
    back(`/?day=${day}`)
    toast(text, canUndo ? { label: 'Undo', run: () => void undo(done.id) } : undefined)
  }
  return (
    <Screen>
      <Top title={home.data?.today === day ? 'Tonight' : longDate(day)} parent={`/?day=${day}`} />
      {dinners.data && days.data ? (
        <Body className="gap-3.5">
          {now && (
            <Card className="gap-3.5 p-4">
              <p className="text-[17px] font-semibold">{now.name}</p>
              <div className="grid grid-cols-2 gap-2.5">
                <Button look="outline" size="small" icon={ArrowLeftRight} disabled={isBusy} onClick={() => setIsMoving(true)}>Move</Button>
                <Button look="outline" size="small" icon={X} disabled={isBusy} onClick={async () => then(await clear.run({ day }), 'Cleared')}>Clear</Button>
              </div>
            </Card>
          )}
          <div className="grid grid-cols-2 gap-2.5">
            <Button look="outline" icon={Plus} onClick={() => go(`/dinners/new?day=${day}`, { isReplacing: true })}>New dinner</Button>
            <Button look="outline" icon={Store} disabled={isBusy} onClick={async () => then(await eatOut.run({ day }), 'Eating out planned')}>Eating out</Button>
          </div>
          <Finder dinners={dinners.data} onPick={(d) => !isBusy && void plan.run({ day, dinnerId: d.id }).then((done) => then(done, `${d.name} planned`))} />
        </Body>
      ) : <Waiting error={dinners.error ?? days.error} onRetry={() => void dinners.refetch()} />}
      <AnimatePresence>
      {isMoving && now && <MoveSheet key="move" name={now.name} from={day} isBusy={isBusy} onClose={() => setIsMoving(false)} onMove={async (toDay) => then(await move.run({ plannedId: now.plannedId, toDay }), `Moved to ${shortDate(toDay)}`, false)} />}
      </AnimatePresence>
    </Screen>
  )
}

function MoveSheet({ name, from, isBusy, onClose, onMove }: { name: string; from: string; isBusy: boolean; onClose: () => void; onMove: (day: string) => void }) {
  const [day, setDay] = useState(from)
  const { data } = useRead('tripDinners', { first: day, last: day })
  const other = day !== from ? data?.dinners[0] : undefined
  return (
    <Sheet title={`Move ${name}`} isOpen onClose={onClose}>
      <div className="flex items-center gap-3"><span className="flex-1 font-medium">To</span><DatePick label="New day" value={day} onChange={setDay} /></div>
      {other && <p className="text-muted-foreground">{other.name} moves to {shortDate(from)}.</p>}
      <Button disabled={isBusy || day === from} onClick={() => onMove(day)}>Move</Button>
    </Sheet>
  )
}

/** Puts a dinner from the list onto a day. */
export function PlanSheet({ dinnerId, today, onClose }: { dinnerId: string; today: string; onClose: () => void }) {
  const [day, setDay] = useState(today)
  const { data } = useRead('tripDinners', { first: day, last: day })
  const plan = useChange('planDinner')
  const other = data?.dinners[0]
  return (
    <Sheet title="Plan this dinner" isOpen onClose={onClose}>
      <div className="flex items-center gap-3"><span className="flex-1 font-medium">Day</span><DatePick label="Day" value={day} onChange={setDay} /></div>
      {other && <p className="text-muted-foreground">This replaces {other.name}.</p>}
      <Button disabled={plan.isBusy} onClick={async () => { if (await plan.run({ day, dinnerId })) go(`/?day=${day}`) }}>Plan it</Button>
    </Sheet>
  )
}
