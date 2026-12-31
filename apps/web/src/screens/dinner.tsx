'use client'

import type { QueryResult } from '@planner/core'
import { formatNumber, longDate, monthDay, prepLabel, scaleIngredients, shortDate } from '@planner/core/domain'
import { ArrowLeftRight, CalendarPlus, ExternalLink, History, Pencil, Plus, Star, X } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { useChange, useRead } from '@/client/api'
import { back, go, Link, useRoute } from '@/client/router'
import { MealPhoto } from '@/components/meal-photo'
import { Body, Column, Columns, Footer, PAGE, Photo, Screen, Stars, TabLinks, Top, Waiting } from '@/components/parts'
import { Badge, Button, Card, CheckBox, Choose, cn, Confirm, Field, IconButton, Row, Rows, Section, Segments, Sheet, Stepper, StepperRow, Switch, TextArea } from '@/components/ui'
import { PlanSheet } from './dinners'
import { hasSpoonAmounts, Ingredients, LabelInput, MeasuresSwitch, nextLabel, pickTab, RecipeChoices, Steps, tabName, timersOf, useMeasures, useTimers, type ShownIngredient } from './recipe-parts'

type DinnerData = QueryResult<'dinner'>
type ShownRecipe = DinnerData['recipes'][number]

export function Dinner() {
  const { get, search } = useRoute()
  const { data, error, refetch } = useRead('dinner', { dinnerId: get('id'), plannedId: get('planned') })
  const home = useRead('home')
  if (!data) return <Screen><Top title="Dinner" parent="/dinners" /><Waiting error={error} onRetry={refetch} /></Screen>
  return <Details data={data} today={home.data?.today ?? ''} startsWithSteps={get('cooking') !== undefined} tab={get('tab')} search={search} />
}

function Details({ data, today, startsWithSteps, tab, search }: { data: DinnerData; today: string; startsWithSteps: boolean; /** The recipe whose tab is open. */ tab?: string; /** This page's address after the `?`. */ search: string }) {
  const { dinner, planned } = data
  const isRecipeMeal = Boolean(planned?.mainRecipeId)
  const isEasy = dinner.type === 'Easy' && !isRecipeMeal
  const [isCooking, setIsCooking] = useState(startsWithSteps)
  const stepsAt = useRef<HTMLDivElement>(null)
  const [servings, setServings] = useState(data.servings)
  const [isSavingServings, setIsSavingServings] = useState(false)
  const [open, setOpen] = useState<'history' | 'original' | 'plan' | 'remove' | 'recipes' | null>(null)
  const timers = useTimers()
  const setDayServings = useChange('setDayServings')
  const cooked = useChange('markCooked')
  useEffect(() => setServings(data.servings), [data.servings])

  const changeServings = (next: number) => {
    setServings(next)
    if (planned && !planned.isCooked) return setDayServings.run({ plannedId: planned.id, servings: next }).then((done) => !done && setServings(data.servings))
  }
  const recipe = data.recipes.find((r) => r.recipeId === tab) ?? data.recipes[0]
  const { measures, change: changeMeasures, isBusy: isMeasuresBusy } = useMeasures(recipe?.recipeId ?? '', recipe?.measures ?? 'loose')
  const tabRecipes = isRecipeMeal ? data.recipes.map((r) => ({ ...r, label: r.name })) : data.recipes
  const currentTab = tabRecipes.find((r) => r.recipeId === recipe?.recipeId)
  const openTab = (name: string) => pickTab(name, tabRecipes, search)
  const isWholeFromBatch = (r: ShownRecipe) => r.fromBatch >= data.servings
  // A recipe a batch covers part of shows the amounts the server worked out, whatever the stepper says.
  const ingredients = recipe ? (recipe.fromBatch > 0 ? recipe.ingredients : scaleIngredients(recipe.ingredients, data.servings, servings) as ShownIngredient[]) : []
  const isSplit = planned !== null && !planned.isCooked && data.isOnOpenList
  const toBuy = ingredients.filter((i) => !i.isAtHome)
  const atHome = ingredients.filter((i) => i.isAtHome)
  const showsSteps = recipe !== undefined && !isWholeFromBatch(recipe) && (!isEasy || recipe.steps.length > 0)
  useEffect(() => {
    if (isCooking && showsSteps) stepsAt.current?.scrollIntoView({ block: 'start' })
  }, [isCooking, showsSteps])
  const hasSteps = !isEasy || data.recipes.some((r) => !isWholeFromBatch(r) && r.steps.length > 0)
  const canCook = planned && !planned.isCooked && planned.day <= today
  const isDayOpen = planned !== null && !planned.isCooked
  const servingsPicker = (className: string) => !isEasy && (
    <div className={cn('items-center gap-3', className)}>
      <span className="flex-1 font-semibold">Servings</span>
      {planned?.isCooked ? <span className="text-lg font-semibold">{servings}</span> : <Stepper label="Servings" value={servings} min={1} max={24} onChange={changeServings} onSaving={setIsSavingServings} />}
    </div>
  )

  return (
    <Screen>
      <Top title={planned ? longDate(planned.day) : 'Dinner'} parent={planned ? `/?day=${planned.day}` : '/dinners'} right={
        <span className="-mr-2.5 flex">
          {isDayOpen && <IconButton icon={ArrowLeftRight} label="Change dinner" href={`/pick?day=${planned.day}`} />}
          {!isRecipeMeal && <IconButton icon={Pencil} label="Edit dinner" href={`/dinner/edit?id=${dinner.id}`} />}
        </span>
      } />
      <div className={cn(PAGE, 'flex items-center gap-3.5 px-5 pt-1 pb-4')}>
        {dinner.photoIds.length ? <MealPhoto photoIds={dinner.photoIds} className="relative size-24 shrink-0 rounded-[14px] bg-photo" />
          : <Photo id={dinner.displayPhotoId} alt="" className="size-24 rounded-[14px]" />}
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <h2 className="text-[22px] leading-tight font-semibold tracking-[-0.01em]">{dinner.name}</h2>
          {dinner.atHome && <span className="text-[15px] text-muted-foreground">{`${dinner.atHome.count} in the ${dinner.atHome.place.toLowerCase()}`}</span>}
          {dinner.tags.length > 0 && <span className="text-[15px] text-muted-foreground">{dinner.tags.join(', ')}</span>}
          {dinner.rating > 0 && <Stars count={dinner.rating} size={18} />}
        </div>
        {servingsPicker('hidden wide:flex')}
      </div>
      {tabRecipes.length > 1 && currentTab && (
        <div className={cn(PAGE, 'flex px-5 pb-3.5')}>
          <TabLinks
            id="dinner-recipes"
            isScrolling
            tabs={tabRecipes.map((r) => [tabName(r, tabRecipes), ''])}
            at={tabName(currentTab, tabRecipes)}
            onPick={openTab}
            dot={{ on: tabRecipes.filter((r) => timers.started.some((id) => id.startsWith(`${r.recipeId}/`))).map((r) => tabName(r, tabRecipes)), label: 'Timer running' }}
          />
        </div>
      )}
      <Body className={cn('gap-[22px]', showsSteps && 'wide:grid wide:grid-cols-[2fr_3fr] wide:items-start wide:gap-6')}>
        {isCooking && hasSteps && <div className="wide:col-span-2"><KeepScreenOn /></div>}
        <div className="flex flex-col gap-[22px]">
          {servingsPicker('flex wide:hidden')}
          {recipe && <RecipeHead recipe={recipe} isWhole={isWholeFromBatch(recipe)} edit={`/recipe/edit?id=${recipe.recipeId}${planned && !isWholeFromBatch(recipe) ? `&planned=${planned.id}` : ''}`} isEditable={!isSavingServings} />}
          {recipe && !isWholeFromBatch(recipe) && hasSpoonAmounts(recipe.ingredients) && <MeasuresSwitch measures={measures} onChange={changeMeasures} isBusy={isMeasuresBusy} />}
          {recipe && !isWholeFromBatch(recipe) && (<>
            {!isEasy && ingredients.length === 0 && <p className="text-muted-foreground">No ingredients yet.</p>}
            {toBuy.length > 0 && <Section title={isSplit ? 'To buy' : 'Ingredients'}><Ingredients list={toBuy} isSplit={isSplit} measures={measures} /></Section>}
            {atHome.length > 0 && <Section title="At home"><Ingredients list={atHome} isSplit={false} measures={measures} /></Section>}
          </>)}
          {isDayOpen && (isRecipeMeal
            ? <Button look="outline" icon={Pencil} href={`/pick?day=${planned.day}`}>Change recipes</Button>
            : <Button look="outline" icon={data.recipes.length > 0 ? Pencil : Plus} onClick={() => setOpen('recipes')}>Change recipes</Button>)}
        </div>
        {showsSteps && (
          <div ref={stepsAt} className="flex scroll-mt-4 flex-col gap-[22px]">
            <Section title="Steps">
              {recipe.steps.length === 0 ? <p className="text-muted-foreground">No steps yet.</p> : <Steps steps={recipe.steps} ingredients={ingredients} timers={timersOf(timers, recipe.recipeId)} measures={measures} />}
            </Section>
          </div>
        )}
        {dinner.note && <Section title="Note" className="wide:col-span-2"><Card className="py-3"><p className="whitespace-pre-line">{dinner.note}</p></Card></Section>}
        {!planned && <Button look="danger" className="wide:col-span-2" onClick={() => setOpen('remove')}>Remove dinner</Button>}
      </Body>

      <Footer>
        <div className="flex gap-2.5 *:first:flex-1">
          {!planned ? <Button icon={CalendarPlus} onClick={() => setOpen('plan')}>Plan this dinner</Button>
            : planned.isCooked ? <Button icon={Star} href={`/rate?planned=${planned.id}`}>Rate dinner</Button>
            : isCooking || !hasSteps ? (
              <Button icon={canCook ? Star : undefined} disabled={!canCook || cooked.isBusy} onClick={async () => {
                if (await cooked.run({ plannedId: planned.id })) go(`/rate?planned=${planned.id}`, { isReplacing: true })
              }}>{canCook ? 'Rate dinner' : `Planned ${shortDate(planned.day)}`}</Button>
            ) : <Button onClick={() => {
              setIsCooking(true)
              const first = tabRecipes.find((r) => !isWholeFromBatch(r) && r.steps.length > 0)
              if (!showsSteps && first) openTab(tabName(first, tabRecipes))
            }}>Start cooking</Button>}
          {(data.history.length > 0 || recipe?.original) && <Button look="outline" size="icon" icon={History} aria-label="History" onClick={() => setOpen('history')} />}
        </div>
      </Footer>

      <AnimatePresence>
      {open === 'history' && (
        <Sheet key="history" title="History" isOpen onClose={() => setOpen(null)}>
          {data.history.length === 0 ? <p className="text-muted-foreground">Not cooked yet.</p> : <Rows>
            {data.history.map((h) => (
              <Row key={h.plannedId} className="min-h-15" href={`/rate?planned=${h.plannedId}`}>
                <span className="flex flex-1 flex-col py-2"><span className="font-medium">{monthDay(h.day)}</span>{h.note && <span className="text-sm text-muted-foreground">{h.note}</span>}</span>
                {h.rating ? <Stars count={h.rating} /> : <span className="text-sm text-muted-foreground">Not rated</span>}
              </Row>
            ))}
          </Rows>}
          {recipe?.original && <Button look="outline" onClick={() => setOpen('original')}>See the original recipe</Button>}
        </Sheet>
      )}
      {open === 'original' && recipe?.original && (
        <Sheet key="original" title="Original recipe" sub={`${recipe.name}, for ${recipe.original.servings}, before you changed it`} isOpen onClose={() => setOpen('history')}>
          <Rows>{recipe.original.ingredients.map((i) => <Row key={i.id} className="min-h-12"><span className="flex-1 font-medium">{i.food}</span><span className="text-[15px] text-muted-foreground">{i.text}</span></Row>)}</Rows>
          <ol className="flex list-decimal flex-col gap-3 pl-5">{recipe.original.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        </Sheet>
      )}
      {open === 'plan' && <PlanSheet key="plan" dinnerId={dinner.id} today={today} onClose={() => setOpen(null)} />}
      {open === 'remove' && <RemoveDinner key="remove" dinnerId={dinner.id} name={dinner.name} onClose={() => setOpen(null)} />}
      {open === 'recipes' && planned && <ChangeRecipes key="recipes" dinnerId={dinner.id} planned={planned} recipes={data.recipes} onClose={() => setOpen(null)} />}
      </AnimatePresence>
    </Screen>
  )
}

/** The recipe a tab shows: where it is from, its stars, and how much of it a batch covers. */
function RecipeHead({ recipe, isWhole, edit, isEditable }: { recipe: ShownRecipe; /** A batch covers the whole day. */ isWhole: boolean; /** Where its pencil goes. */ edit: string; isEditable: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Link href={`/recipe?id=${recipe.recipeId}`} className="text-lg leading-tight font-semibold text-inherit no-underline">{recipe.name}</Link>
        {recipe.sourceUrl ? (
          <a href={recipe.sourceUrl} target="_blank" rel="noopener noreferrer" className="-my-2 flex h-11 items-center gap-[5px] text-[15px] font-medium text-link no-underline">{recipe.source || 'Recipe'}<ExternalLink aria-hidden size={15} /></a>
        ) : <span className="text-[15px] text-muted-foreground">{recipe.source || 'Our own'}</span>}
        {recipe.prepAhead && <span className="self-start"><Badge look="primary">{prepLabel(recipe.prepAhead)}</Badge></span>}
        {recipe.rating > 0 && <Stars count={recipe.rating} />}
        {isWhole ? <span className="text-[15px] font-medium">From your batch</span>
          : recipe.fromBatch > 0 && <span className="text-[15px] text-muted-foreground">{`${formatNumber(recipe.fromBatch)} from your batch, the rest made fresh`}</span>}
      </div>
      {/* The form is for the servings it opens with, so typed amounts would be wrong for the ones being saved. */}
      <IconButton icon={Pencil} label="Edit recipe" href={edit} disabled={!isEditable} className="-mt-2.5 -mr-2.5" />
    </div>
  )
}

interface ChosenRow { key: string; label: string; recipeId: string; name: string }

/** Swaps, adds or drops recipes for one planned day. The dinner keeps its own list. */
function ChangeRecipes({ dinnerId, planned, recipes, onClose }: { dinnerId: string; planned: NonNullable<DinnerData['planned']>; recipes: readonly ShownRecipe[]; onClose: () => void }) {
  const [rows, setRows] = useState<ChosenRow[]>(() => recipes.map(({ recipeId, label, name }) => ({ key: crypto.randomUUID(), recipeId, label, name })))
  // The row whose recipe is being swapped, or `add` for a new row.
  const [picking, setPicking] = useState<string | null>(null)
  const set = useChange('setRecipes')
  const edit = (key: string, patch: Partial<ChosenRow>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const pick = ({ id, name }: { id: string; name: string }) => {
    if (picking === 'add') setRows([...rows, { key: crypto.randomUUID(), recipeId: id, name, label: nextLabel(rows.length) }])
    else if (picking) edit(picking, { recipeId: id, name })
    setPicking(null)
  }
  return (
    <Sheet title={picking ? 'Pick a recipe' : 'Change recipes'} sub={`Only for ${longDate(planned.day)}`} isOpen onClose={onClose}>
      {picking ? (<>
        <RecipeChoices chosen={rows.map((r) => r.recipeId)} onPick={pick} />
        <Button look="outline" onClick={() => setPicking(null)}>Back</Button>
      </>) : (
        <form className="flex flex-col gap-4" onSubmit={async (event) => {
          event.preventDefault()
          if (await set.run({ dinnerId, plannedId: planned.id, scope: 'day', recipes: rows.map(({ label, recipeId }) => ({ label: label.trim(), recipeId })) })) onClose()
        }}>
          {rows.length > 0 && (
            <div className="flex flex-col gap-2.5">
              {rows.map((r) => (
                <div key={r.key} className="flex items-center gap-2">
                  <LabelInput name={r.name} value={r.label} onChange={(label) => edit(r.key, { label })} />
                  <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                  <IconButton icon={ArrowLeftRight} label={`Swap ${r.name}`} className="text-muted-foreground" onClick={() => setPicking(r.key)} />
                  <IconButton icon={X} label={`Remove ${r.name}`} className="-mx-2.5 text-muted-foreground" onClick={() => setRows(rows.filter((o) => o.key !== r.key))} />
                </div>
              ))}
            </div>
          )}
          <Button look="outline" icon={Plus} onClick={() => setPicking('add')}>Add recipe</Button>
          <Button type="submit" disabled={set.isBusy}>Save</Button>
        </form>
      )}
    </Sheet>
  )
}


function RemoveDinner({ dinnerId, name, onClose }: { dinnerId: string; name: string; onClose: () => void }) {
  const remove = useChange('removeDinner')
  return <Confirm title={`Remove ${name}?`} text="Days when you cooked it stay in your history." action="Remove" isOpen isBusy={remove.isBusy} onClose={onClose} onConfirm={async () => { if (await remove.run({ dinnerId })) go('/dinners', { isReplacing: true }); else onClose() }} />
}

const KEEP_KEY = 'planner-keep-screen-on'

/** Phones drop this when the screen is hidden, so it is asked for again when the person comes back. */
function KeepScreenOn() {
  const isPossible = 'wakeLock' in navigator
  const [isOn, setIsOn] = useState(() => localStorage.getItem(KEEP_KEY) !== 'no')
  useEffect(() => {
    if (!isPossible || !isOn) return
    let lock: WakeLockSentinel | null = null
    const ask = async () => {
      if (document.visibilityState === 'visible') lock = await navigator.wakeLock.request('screen').catch(() => null)
    }
    void ask()
    document.addEventListener('visibilitychange', ask)
    return () => {
      document.removeEventListener('visibilitychange', ask)
      void lock?.release()
    }
  }, [isOn, isPossible])
  if (!isPossible) return null
  return (
    <div className="flex items-center gap-3">
      <span className="flex-1 font-medium">Keep screen on</span>
      <Switch label="Keep screen on" isOn={isOn} onChange={(next) => { localStorage.setItem(KEEP_KEY, next ? 'yes' : 'no'); setIsOn(next) }} />
    </div>
  )
}


export function RateDinner() {
  const plannedId = useRoute().get('planned') ?? ''
  const { data, error, refetch } = useRead('rating', { plannedId })
  if (!data) return <Screen><Top title="Rate dinner" parent="/" /><Waiting error={error} onRetry={refetch} /></Screen>
  return <RateForm data={data} />
}

function StarRow({ label, isShown, value, onChange }: { label: string; isShown?: boolean; value: number | null; onChange: (next: number | null) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col items-center gap-1 pt-2 pb-2">
      {isShown && <span className="font-medium">{label}</span>}
      <div className="flex gap-1.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-label={`${n} out of 5`} aria-checked={value === n} onClick={() => onChange(value === n ? null : n)} className="flex size-14 items-center justify-center">
            <Star aria-hidden size={42} strokeWidth={1.5} className={value && n <= value ? 'fill-star text-star-line' : 'text-control'} />
          </button>
        ))}
      </div>
    </div>
  )
}

function RateForm({ data }: { data: QueryResult<'rating'> }) {
  const [rating, setRating] = useState<number | null>()
  // Only the recipes this person rated; the server keeps the stars of the rest.
  const [given, setGiven] = useState(new Map<string, number | null>())
  const [note, setNote] = useState(data.note)
  // Only what this person changed, so saving keeps what the other one counted meanwhile.
  const [left, setLeft] = useState(new Map<string, number>())
  const [leftovers, setLeftovers] = useState(data.leftovers)
  const [isLeftoversSelected, setIsLeftoversSelected] = useState(data.leftovers.length > 0)
  const [isLeftoversEdited, setIsLeftoversEdited] = useState(false)
  const rate = useChange('rateDinner')
  const stars = () => data.isEasy
    ? (rating !== undefined ? { rating } : { previousRating: data.previousRating ?? undefined })
    : { previousRatings: data.previousRatings, ratings: Object.fromEntries(given) }
  const editLeftover = (recipeId: string, entry: Omit<(typeof leftovers)[number], 'recipeId'> | null) => {
    setIsLeftoversEdited(true)
    setLeftovers((current) => {
      const next = current.filter((r) => r.recipeId !== recipeId)
      return entry ? [...next, { recipeId, ...entry }] : next
    })
  }
  return (
    <Screen>
      <Top title={data.name} parent="/" />
      <Body className="gap-[22px]">
        <Columns>
          <Column>
            {data.isEasy ? <StarRow label="Rating" value={rating === undefined ? data.rating ?? data.previousRating : rating} onChange={setRating} /> : data.recipes.map((r) => (
              <StarRow key={r.recipeId} isShown label={`${r.label}: ${r.name}`} value={given.has(r.recipeId) ? given.get(r.recipeId)! : r.rating ?? data.previousRatings[r.recipeId] ?? null} onChange={(next) => setGiven(new Map(given).set(r.recipeId, next))} />
            ))}
            {data.recipes.length > 0 && <Section title="Any leftovers?">
              <Segments label="Any leftovers?" options={['No', 'Yes'] as const} value={isLeftoversSelected ? 'Yes' : 'No'}
                onChange={(answer) => { setIsLeftoversSelected(answer === 'Yes'); setIsLeftoversEdited(true) }} />
              {isLeftoversSelected && <Rows>{data.recipes.map((recipe) => {
                const entry = leftovers.find((r) => r.recipeId === recipe.recipeId)
                return <div key={recipe.recipeId} className="py-2">
                  <Row><CheckBox label={`Leftover ${recipe.name}`} isOn={entry !== undefined}
                    onChange={() => editLeftover(recipe.recipeId, entry ? null : { meals: 0.5, place: 'Fridge' })} />
                    <span className="font-medium">{recipe.name}</span>
                  </Row>
                  {entry && <div className="flex flex-col gap-2 pb-2">
                    <StepperRow label={`Family meals of ${recipe.name}`} isSmall min={0.5} step={0.5} value={entry.meals} onChange={(meals) => editLeftover(recipe.recipeId, { ...entry, meals })} />
                    <Choose label={`Store ${recipe.name} in`} value={entry.place} options={[{ label: 'Fridge', value: 'Fridge' }, { label: 'Freezer', value: 'Freezer' }]} onChange={(place) => editLeftover(recipe.recipeId, { ...entry, place })} />
                  </div>}
                </div>
              })}</Rows>}
            </Section>}
            {data.left.length > 0 && (
              <Section title="Left in the pantry">
                <Rows>
                  {data.left.map((l) => {
                    const scale = l.isBatch ? l.mealSize ?? 1 : 1
                    return <div key={l.pantryItemId} className="py-1.5"><StepperRow isSmall isFractional={l.isBatch && !l.mealSize} step={l.mealSize ? 0.5 : 1} label={`${l.mealSize ? 'Meals' : l.isBatch ? 'Servings' : 'Dinners'} of ${l.name}`} value={(left.get(l.pantryItemId) ?? l.dinnersLeft) / scale} onChange={(count) => setLeft(new Map(left).set(l.pantryItemId, count * scale))} /></div>
                  })}
                </Rows>
              </Section>
            )}
          </Column>
          <Column>
            <Field label="Notes"><TextArea value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            {!data.isRecipeMeal && <Button look="outline" icon={Pencil} href={`/dinner/edit?id=${data.dinnerId}`}>Edit dinner</Button>}
          </Column>
        </Columns>
      </Body>
      <Footer>
        <Button disabled={rate.isBusy || (isLeftoversSelected && !leftovers.length)} onClick={async () => {
          const changed = [...left].map(([pantryItemId, dinnersLeft]) => ({ pantryItemId, dinnersLeft }))
          if (!(await rate.run({ plannedId: data.plannedId, ...stars(), note, left: changed, ...(isLeftoversEdited && { leftovers: isLeftoversSelected ? leftovers : [] }) }))) return
          back('/')
        }}>Save</Button>
      </Footer>
    </Screen>
  )
}
