'use client'

import type { QueryResult } from '@planner/core'
import { foodKey, formatNumber, isDay, longDate, shortDate, tagsOf } from '@planner/core/domain'
import { ArrowLeftRight, Plus, Star, Store, X } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useState } from 'react'
import { undo, useChange, useRead } from '@/client/api'
import { back, go, Link, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Footer, DINNER_TYPES, Empty, Head, Nav, PAGE, Photo, Screen, TabLinks, Top, Waiting } from '@/components/parts'
import { Button, CheckBox, Chips, cn, Field, Input, Row, Rows, SearchField, Section, Sheet, StepperRow, Words } from '@/components/ui'
import { stockAtHome } from './recipe-parts'
import { DatePick } from './trips'
import { UsualList } from './usuals'

function matchesSearch(item: RecipeCard, words: string[]) {
  if (!words.length) return true
  const key = foodKey([item.name, item.source, ...item.tags].join(' '))
  return words.every((word) => key.includes(word))
}

const AREAS = ['Recipes', 'Breakfast', 'Snacks'] as const

export function Food() {
  const show = useRoute().get('show')
  const at = AREAS.find((a) => a.toLowerCase() === show) ?? 'Recipes'
  return (
    <Screen>
      <Head group="Home" at="Food" />
      <div className={cn(PAGE, 'flex px-5 pb-3.5')}><TabLinks id="food-areas" isScrolling tabs={AREAS.map((a) => [a, ''])} at={at} onPick={(name) => go(`/dinners?show=${name.toLowerCase()}`, { isReplacing: true })} /></div>
      <Body className="gap-3.5">{at === 'Recipes' ? <RecipeList /> : <UsualList key={at} area={at} />}</Body>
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
  const tags = [...new Set([...data.flatMap((r) => r.category ?? []), ...tagsOf(data)])]
  // A tag nobody uses any more has no chip left to turn it off.
  const tag = tags.includes(picked) ? picked : 'All'
  const words = foodKey(search).split(' ').filter(Boolean)
  const shown = data.filter((r) => (tag === 'All' || r.category === tag || r.tags.includes(tag)) && matchesSearch(r, words))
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
  const about = r.bake?.bakedAt === null ? `On the ${shortDate(r.bake.shopOn)} trip` : r.stock.length ? r.stock.map(stockAtHome).join(' · ') : [r.category, r.source || 'Our own', ...r.tags].filter(Boolean).join(', ')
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

type DayChoice = QueryResult<'tripDinners'>['dinners'][number]
type Category = NonNullable<RecipeCard['category']>

export function PickDinner() {
  const { get } = useRoute()
  const day = get('day') ?? ''
  const first = get('first') ?? ''
  const last = get('last') ?? ''
  const home = useRead('home')
  const recipes = useRead('recipes')
  const days = useRead('tripDinners', { first: day, last: day }, { isOn: isDay(day) })
  const trip = isDay(first) && isDay(last) ? `/trips/plan?first=${first}&last=${last}` : null
  const parent = trip ?? `/?day=${day}`
  if (!isDay(day)) return <Waiting error={new Error('Choose a day first.')} />
  return (
    <Screen>
      <Top title={home.data?.today === day ? 'Tonight' : longDate(day)} parent={parent} />
      {recipes.data && days.data && home.data
        ? <DayPicker key={day} day={day} now={days.data.dinners[0]} recipes={recipes.data} usualServings={home.data.usualServings} parent={parent} isTrip={trip !== null} />
        : <Waiting error={recipes.error ?? days.error} onRetry={() => void Promise.all([days.refetch(), recipes.refetch()])} />}
    </Screen>
  )
}

function DayPicker({ day, now, recipes, usualServings, parent, isTrip }: { day: string; now?: DayChoice; recipes: RecipeCard[]; usualServings: number | null; parent: string; isTrip: boolean }) {
  const [recipeIds, setRecipeIds] = useState(now?.recipeIds ?? [])
  const [mainRecipeId, setMain] = useState(now?.mainRecipeId ?? recipeIds[0])
  const [search, setSearch] = useState('')
  const [size, setSize] = useState(2)
  const [servings, setServings] = useState<number>()
  const [limits, setLimits] = useState(now?.stockLimits ?? {})
  const [isChoosingCategory, setIsChoosingCategory] = useState(false)
  const [isMoving, setIsMoving] = useState(false)
  const plan = useChange('planRecipes')
  const eatOut = useChange('planEatingOut')
  const clear = useChange('clearDay')
  const move = useChange('moveDinner')
  const isBusy = plan.isBusy || eatOut.isBusy || clear.isBusy || move.isBusy
  const words = foodKey(search).split(' ').filter(Boolean)
  const shown = recipes.filter((r) => matchesSearch({ ...r, tags: [...r.tags, ...(r.category ? [r.category] : [])] }, words))
  const main = recipes.find((r) => r.id === mainRecipeId)
  const isSizeValid = usualServings !== null || (Number.isInteger(size) && size >= 1 && size <= 50)
  const mealSize = now?.mealSize ?? usualServings ?? (isSizeValid ? size : 2)
  const servingsForDay = servings ?? now?.servings ?? mealSize
  const stockLimits = Object.fromEntries(Object.entries(limits).filter(([id]) => recipeIds.includes(id)))
  const draft = JSON.stringify({ day, recipeIds, servings: servingsForDay, size: mealSize, stockLimits })
  const preview = useRead('recipeStockPreview', { draft }, { isOn: isSizeValid && !now?.isCooked })
  const suggested = (preview.data?.recipes ?? []).filter((r) => r.fromBatch > 0 || r.recipeId in stockLimits)
  const setLimit = (id: string, limit?: number) => setLimits((before) => {
    const next = { ...before }
    if (limit === undefined) delete next[id]
    else next[id] = limit
    return next
  })
  const finish = (done: { id: string } | null, message: string, canUndo = true) => {
    if (!done) return
    if (isTrip) back(parent)
    else go(parent, { isReplacing: true })
    toast(message, canUndo ? { label: 'Undo', run: () => void undo(done.id) } : undefined)
  }
  const toggle = (id: string) => {
    const next = recipeIds.includes(id) ? recipeIds.filter((r) => r !== id) : [...recipeIds, id]
    setRecipeIds(next)
    if (!mainRecipeId || !next.includes(mainRecipeId)) setMain(next[0])
  }
  const save = async (category?: Category) => {
    if (!main) return
    if (!main.category && !category) {
      setIsChoosingCategory(true)
      return
    }
    finish(await plan.run({ day, recipeIds, mainRecipeId: main.id, category, usualServings: usualServings ?? size, servings, stockLimits }), 'Meal planned')
  }
  return (
    <>
      <Body className="gap-3.5">
        {usualServings === null && <Field label="People you usually cook for"><Input type="number" min={1} max={50} inputMode="numeric" value={size || ''} onChange={(e) => setSize(Number(e.target.value))} /></Field>}
        {recipeIds.length > 0 && <StepperRow label="Servings" value={servingsForDay} onChange={setServings} min={1} max={50} />}
        <SearchField label="Search recipes" value={search} onChange={setSearch} />
        {shown.length > 0 ? <Rows>{shown.map((r) => {
          const isSelected = recipeIds.includes(r.id)
          return <Row key={r.id} className="gap-2">
            <CheckBox label={r.name} isOn={isSelected} onChange={() => toggle(r.id)} />
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => toggle(r.id)}>
              <Words title={r.name} sub={[r.category, ...r.tags, ...r.stock.map(stockAtHome)].filter(Boolean).join(' · ')} />
            </button>
            {r.id === mainRecipeId ? <span className="text-sm font-semibold text-link">Main</span>
              : isSelected && <Button look="outline" size="small" aria-label={`Make ${r.name} main`} onClick={() => setMain(r.id)}>Make main</Button>}
          </Row>
        })}</Rows> : <Empty>{recipes.length ? 'No recipes match.' : 'No recipes yet.'}</Empty>}
        {suggested.length > 0 && <Section title="Use what’s at home">
          {suggested.map(({ recipeId, fromBatch, isReadyMade, places }) => {
            const recipe = recipes.find((r) => r.id === recipeId)
            if (!recipe) return null
            const limit = stockLimits[recipeId]
            const rest = (servingsForDay - fromBatch) / mealSize
            return <div className="flex flex-col gap-2 rounded-xl border bg-card p-3" key={recipeId}>
              <p className="font-medium">{recipe.name}</p>
              <p className="text-sm text-muted-foreground">{fromBatch > 0
                ? `Use ${formatNumber(fromBatch / mealSize)} from ${places.join(' and ').toLowerCase()}` + (rest > 0 ? ` and ${isReadyMade ? 'buy' : 'make'} ${formatNumber(rest)}` : '')
                : 'Keep what’s at home for another day'}</p>
              <StepperRow label={`Meals of ${recipe.name} to use`} isSmall step={0.5} max={50 / mealSize} value={(limit ?? fromBatch) / mealSize}
                onChange={(meals) => setLimit(recipeId, meals * mealSize)} />
              {limit !== undefined && <Button size="small" look="outline" onClick={() => setLimit(recipeId)}>Use what’s available</Button>}
              {limit !== 0 && <Button size="small" look="outline" onClick={() => setLimit(recipeId, 0)}>Skip for this day</Button>}
            </div>
          })}
        </Section>}
        {!!preview.data?.affected.length && <p className="text-sm text-muted-foreground">Stock use also changes for {preview.data.affected.map((p) => shortDate(p.day)).join(', ')}.</p>}
        <div className="flex flex-wrap gap-2.5">
          <Button className="flex-1" look="outline" icon={Store} disabled={isBusy || now?.isCooked} onClick={async () => finish(await eatOut.run({ day }), 'Eating out planned')}>Eating out</Button>
          {now && !now.isCooked && <>
            <Button look="outline" icon={ArrowLeftRight} disabled={isBusy} onClick={() => setIsMoving(true)}>Move</Button>
            <Button look="outline" icon={X} disabled={isBusy} onClick={async () => finish(await clear.run({ day }), 'Cleared')}>Clear</Button>
          </>}
        </div>
      </Body>
      <Footer><Button disabled={!main || isBusy || now?.isCooked || !isSizeValid || preview.isFetching} onClick={() => void save()}>
        {now?.recipeIds.length ? 'Save changes' : recipeIds.length > 1 ? `Add ${recipeIds.length} recipes` : 'Add recipe'}
      </Button></Footer>
      <AnimatePresence>
        {isChoosingCategory && main && <Sheet key="category" title={`Category for ${main.name}`} isOpen onClose={() => setIsChoosingCategory(false)}>
          {(Object.keys(DINNER_TYPES) as Category[]).map((option) => <Button key={option} look="outline" disabled={isBusy} icon={DINNER_TYPES[option].icon} onClick={() => void save(option)}>{option}</Button>)}
          <Button look="outline" onClick={() => setIsChoosingCategory(false)}>Cancel</Button>
        </Sheet>}
        {isMoving && now && <MoveSheet key="move" name={now.name} from={day} isBusy={isBusy} onClose={() => setIsMoving(false)} onMove={async (toDay) => finish(await move.run({ plannedId: now.plannedId, toDay }), `Moved to ${shortDate(toDay)}`, false)} />}
      </AnimatePresence>
    </>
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
