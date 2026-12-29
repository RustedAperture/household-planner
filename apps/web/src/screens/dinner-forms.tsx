'use client'

import type { QueryResult } from '@planner/core'
import { formatAmount, longDate, monthDay, parseAmount, prepFromSteps, readRecipeText, scaleIngredients, shortDate, siteName, stepText, tagsOf, type ImportedRecipe, type Ingredient, type PrepAhead } from '@planner/core/domain'
import { Clock, Pencil, Plus, X } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useId, useState, useSyncExternalStore } from 'react'
import { ApiError, call, useChange, useRead } from '@/client/api'
import { back, go, Link, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Column, Columns, DINNER_TYPES, Footer, PAGE, Photo, Screen, Top, Waiting, type DinnerType } from '@/components/parts'
import { PhotoField } from '@/components/photo-field'
import { Grip, moved, useReorder } from '@/components/reorder'
import { Button, Choose, cn, Confirm, Field, IconButton, Input, Section, Segments, Sheet, Stepper, StepperRow, SwitchRow, TextArea, WordList } from '@/components/ui'
import { LabelInput, nextLabel, RecipeChoices } from './recipe-parts'

interface IngredientRow {
  key: string
  id?: string
  amount: string
  food: string
  isOptional?: boolean
  was?: string | null
  /** What the amount was before typing, kept so an untouched amount is not rounded. */
  exact?: { text: string; amount: number | null; unit: string }
}

interface StepRow {
  key: string
  id?: string
  /** The saved text, with its linked amounts. Typing replaces it. */
  linked?: string
  typed?: string
  minutes: string
}

const newKey = () => crypto.randomUUID()
const isFilled = (row: IngredientRow) => row.food.trim() !== ''

const amountOf = (row: IngredientRow) => (row.exact && row.exact.text === row.amount ? { amount: row.exact.amount, unit: row.exact.unit } : parseAmount(row.amount))
const toIngredients = (rows: IngredientRow[]): Ingredient[] => rows.filter(isFilled).map((r) => ({ id: r.id ?? r.key, food: r.food.trim(), ...amountOf(r), ...(r.isOptional && { isOptional: true }) }))
const shownText = (step: StepRow, ingredients: Ingredient[]) => step.typed ?? stepText(step.linked ?? '', ingredients)

function toRecipe(rows: IngredientRow[], steps: StepRow[]) {
  return {
    ingredients: toIngredients(rows),
    steps: steps.flatMap((s) => {
      const text = (s.typed ?? s.linked ?? '').trim()
      return text ? [{ id: s.id ?? s.key, text, minutes: Number(s.minutes) > 0 ? Number(s.minutes) : null }] : []
    }),
  }
}

function IngredientFields({ rows, onChange }: { rows: IngredientRow[]; onChange: (rows: IngredientRow[]) => void }) {
  const edit = (key: string, patch: Partial<IngredientRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const { list, row, grip } = useReorder<HTMLDivElement>(rows.length, (from, to) => onChange(moved(rows, from, to)))
  return (
    <>
      <div ref={list} className="-mr-2.5 -ml-3.5 flex flex-col gap-2.5 empty:hidden">
        {rows.map((r, i) => (
          <div key={r.key} style={row(i).style} className={cn('flex flex-col gap-1', row(i).className)}>
            <div className="flex items-center gap-2">
              <Grip label={`Move ${r.food || 'ingredient'}, ${i + 1} of ${rows.length}`} className="h-11 w-8" {...grip(i)} />
              <Input aria-label={`Amount of ${r.food || 'ingredient'}`} placeholder="Amount" value={r.amount} isMissing={isFilled(r) && r.amount.trim() === '' && !r.isOptional} onChange={(e) => edit(r.key, { amount: e.target.value })} className="w-24 shrink-0" />
              <Input aria-label="Ingredient" placeholder="Ingredient" value={r.food} onChange={(e) => edit(r.key, { food: e.target.value })} className="min-w-0" />
              <IconButton icon={X} label={`Remove ${r.food || 'ingredient'}`} className="-ml-1.5 text-muted-foreground" onClick={() => onChange(rows.filter((o) => o.key !== r.key))} />
            </div>
            {r.was && <span className="ml-10 text-sm text-warning-foreground">Was {r.was.toLowerCase()}</span>}
          </div>
        ))}
      </div>
      <Button look="outline" size="small" icon={Plus} onClick={() => onChange([...rows, { key: newKey(), amount: '', food: '' }])}>Add ingredient</Button>
    </>
  )
}

function StepFields({ steps, ingredients, onChange }: { steps: StepRow[]; ingredients: Ingredient[]; onChange: (steps: StepRow[]) => void }) {
  const edit = (key: string, patch: Partial<StepRow>) => onChange(steps.map((s) => (s.key === key ? { ...s, ...patch } : s)))
  const { list, row, grip } = useReorder<HTMLDivElement>(steps.length, (from, to) => onChange(moved(steps, from, to)))
  return (
    <>
      <div ref={list} className="-ml-3.5 flex flex-col gap-2.5 empty:hidden">
        {steps.map((s, i) => (
          <div key={s.key} style={row(i).style} className={cn('flex items-start gap-1', row(i).className)}>
            <Grip label={`Move step ${i + 1} of ${steps.length}`} className="h-11 w-8 shrink-0" {...grip(i)} />
            <span aria-hidden className="w-4 shrink-0 pt-3 font-semibold text-muted-foreground">{i + 1}</span>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <TextArea aria-label={`Step ${i + 1}`} value={shownText(s, ingredients)} onChange={(e) => edit(s.key, { typed: e.target.value })} />
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <Clock aria-hidden size={16} />
                <Input type="number" inputMode="decimal" min={0} step="any" aria-label={`Timer for step ${i + 1}, in minutes`} placeholder="–" value={s.minutes} onChange={(e) => edit(s.key, { minutes: e.target.value })} className="h-11 w-20" />
                minute timer
              </label>
            </div>
            <IconButton icon={X} label={`Remove step ${i + 1}`} className="-mr-2.5 -ml-1.5 text-muted-foreground" onClick={() => onChange(steps.filter((o) => o.key !== s.key))} />
          </div>
        ))}
      </div>
      <Button look="outline" size="small" icon={Plus} onClick={() => onChange([...steps, { key: newKey(), minutes: '' }])}>Add step</Button>
    </>
  )
}

const TYPES = ['Protein', 'Vegetarian protein', 'Vegetarian', 'Carb'] as const
type RecipeType = (typeof TYPES)[number]
const typeOptions = TYPES.map((t) => ({ value: t, label: t }))

const FIRST_TAGS = ['American', 'Asian', 'Indian', 'Italian', 'Mexican', 'Quick', 'Soup']

function TagField({ tags, onChange, dinnerId }: { tags: string[]; onChange: (tags: string[]) => void; dinnerId?: string }) {
  const { data } = useRead('dinners')
  const others = (data ?? []).filter((d) => d.id !== dinnerId)
  return <WordList label="Tags" values={tags} onChange={onChange} options={[...new Set([...tagsOf(others), ...FIRST_TAGS])]} maxLength={40} />
}

export function NewDinner() {
  const [kind, setKind] = useState<'easy' | 'recipes'>('recipes')
  const { get } = useRoute()
  const day = get('day')
  return (
    <Screen>
      <Top title="New dinner" sub={day && `For ${longDate(day)}`} parent={day ? `/?day=${day}` : '/dinners'} />
      <div role="radiogroup" aria-label="Kind" className={cn(PAGE, 'grid grid-cols-2 gap-2.5 px-5 pt-1 pb-[22px]')}>
        {([['easy', 'Easy', Clock], ['recipes', 'With recipes', Pencil]] as const).map(([value, label, Icon]) => (
          <button key={value} type="button" role="radio" aria-checked={kind === value} onClick={() => setKind(value)} className={cn('flex h-21 flex-col items-center justify-center gap-2 rounded-xl text-[15px] font-medium', kind === value ? 'border-[1.5px] border-link bg-primary-soft text-link' : 'border bg-card')}>
            <Icon aria-hidden size={22} />
            {label}
          </button>
        ))}
      </div>
      {kind === 'easy' ? <EasyForm day={day} /> : <DinnerForm day={day} />}
    </Screen>
  )
}


/** A dinner made for a day goes straight on it, and leads back to where the day was chosen. */
function leave(day: string | undefined, name: string, otherwise: string) {
  if (!day) return go(otherwise, { isReplacing: true })
  back(`/?day=${day}`)
  toast(`${name} planned for ${shortDate(day)}`)
}

function EasyForm({ day }: { day?: string }) {
  const [dinnerId] = useState(newKey)
  const [name, setName] = useState('')
  const [brands, setBrands] = useState('')
  const [keepOnHand, setKeepOnHand] = useState(1)
  const [atHome, setAtHome] = useState(0)
  const [photoId, setPhotoId] = useState<string | null>(null)
  const [tags, setTags] = useState<string[]>([])
  const add = useChange('addEasyDinner')
  return (
    <form className="flex flex-1 flex-col" onSubmit={async (event) => {
      event.preventDefault()
      if (await add.run({ dinnerId, name, brands: brands.split(',').map((b) => b.trim()).filter(Boolean), keepOnHand, atHome, tags, photoId, day })) leave(day, name, `/dinner?id=${dinnerId}`)
    }}>
      <Body className="gap-[22px]">
        <Columns>
          <Column>
            <Field label="Name"><Input required maxLength={120} placeholder="Frozen pizza" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Brands"><Input value={brands} onChange={(e) => setBrands(e.target.value)} /></Field>
            <TagField tags={tags} onChange={setTags} />
          </Column>
          <Column>
            <StepperRow label="Keep on hand" value={keepOnHand} max={20} onChange={setKeepOnHand} />
            <StepperRow label="At home now" value={atHome} max={50} onChange={setAtHome} />
            <PhotoField photoId={photoId} onPhoto={setPhotoId} />
          </Column>
        </Columns>
      </Body>
      <Footer><Button type="submit" disabled={add.isBusy}>Save dinner</Button></Footer>
    </form>
  )
}

type FilledRecipe = Omit<ImportedRecipe, 'imageUrl'>

const subscribeToConnection = (changed: () => void) => {
  addEventListener('online', changed)
  addEventListener('offline', changed)
  return () => {
    removeEventListener('online', changed)
    removeEventListener('offline', changed)
  }
}

const useIsOnline = () => useSyncExternalStore(subscribeToConnection, () => navigator.onLine, () => true)

/** Fills a new recipe from a page, or from text pasted when the page cannot be read. */
async function importLinkData(address: string): Promise<{ recipe: FilledRecipe; photoId: string | null; saved: { id: string; name: string } | null }> {
  return call('/api/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: address }), signal: AbortSignal.timeout(30_000) })
}

function ImportBox({ onFill }: { /** `photoId` is left out when nothing was fetched. */ onFill: (recipe: FilledRecipe, link: string, photoId?: string | null) => void }) {
  const isOnline = useIsOnline()
  const inputId = useId()
  const [link, setLink] = useState('')
  const [isBusy, setIsBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ id: string; name: string } | null>(null)
  const [isPasting, setIsPasting] = useState(false)
  const [pasted, setPasted] = useState('')
  const address = link.trim()

  const importLink = async () => {
    setIsBusy(true)
    setFailure(null)
    setSaved(null)
    try {
      // The server waits up to 10 seconds for the page and 10 more for its photo.
      const found = await importLinkData(address)
      onFill(found.recipe, address, found.photoId)
      setSaved(found.saved)
      setIsPasting(false)
    } catch (error) {
      const isSignedOut = error instanceof ApiError && (error.status === 401 || error.status === 403)
      setFailure(isSignedOut ? (error as Error).message : `${(error as Error).message} Paste the recipe text instead.`)
      setIsPasting(!isSignedOut)
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className="text-[15px] font-medium">Import from link</label>
        <span className="flex gap-2">
          <Input id={inputId} type="url" inputMode="url" placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => {
            // Enter would otherwise save the whole recipe form.
            if (e.key !== 'Enter') return
            e.preventDefault()
            if (address && isOnline && !isBusy) void importLink()
          }} className="min-w-0" />
          <Button look="outline" disabled={!address || !isOnline || isBusy} onClick={importLink}>Import</Button>
        </span>
        {!isOnline && <span className="text-sm text-muted-foreground">Needs a connection</span>}
      </div>
      {failure && <p role="status" className="text-sm text-warning-foreground">{failure}</p>}
      {saved && <p role="status" className="text-sm text-muted-foreground">Already saved as <Link href={`/recipe?id=${saved.id}`}>{saved.name}</Link>.</p>}
      {(isPasting || !isOnline) && (
        <>
          <Field label="Paste the recipe text"><TextArea value={pasted} onChange={(e) => setPasted(e.target.value)} /></Field>
          <Button look="outline" disabled={pasted.trim() === ''} onClick={() => {
            onFill({ ...readRecipeText(pasted), source: URL.canParse(address) ? siteName(new URL(address)) : '' }, address)
            setIsPasting(false)
            setFailure(null)
          }}>Fill in</Button>
        </>
      )}
    </div>
  )
}

const importedRow = (i: FilledRecipe['ingredients'][number]): IngredientRow => {
  const text = formatAmount(i)
  return { key: newKey(), amount: text, food: i.food, ...(i.isOptional && { isOptional: true }), exact: { text, amount: i.amount, unit: i.unit } }
}


/** A recipe in a form's list, with its label. */
export interface ListedRecipe { key: string; label: string; recipeId: string; name: string }

interface DinnerDraft {
  dinnerId: string
  about: { name: string; type: string; servings: string; tags: string[]; photoId: string | null; note: string }
  rows: ListedRecipe[]
  /** What a saved dinner had when the form opened, so saving sends only what changed. Null for a new dinner. */
  was: { about: DinnerDraft['about']; recipes: { label: string; recipeId: string }[] } | null
}

const DRAFT_KEY = 'planner-dinner-draft:'

/** A form left to write a new recipe, with the recipes it lists. `at` is the form's address, to come back to. */
interface RecipeDraft { rows: ListedRecipe[]; at: string }

const draftOf = (id: string | undefined): RecipeDraft | null => (id ? JSON.parse(sessionStorage.getItem(DRAFT_KEY + id) ?? 'null') : null)
const keepDraft = (id: string, draft: RecipeDraft) => sessionStorage.setItem(DRAFT_KEY + id, JSON.stringify(draft))

/** A form that can be left to write a new recipe. The recipe is added to its list, and the form opens again as it was until `drop`. */
export function useRecipeDraft<T extends { rows: ListedRecipe[] }>(start: () => T) {
  const { path, get, search } = useRoute()
  const [draftId] = useState(() => get('draft') ?? newKey())
  const [draft, setDraft] = useState<T>(() => (draftOf(get('draft')) as T | null) ?? start())
  const newRecipe = () => {
    const params = new URLSearchParams(search)
    params.set('draft', draftId)
    const at = `${path}?${params}`
    keepDraft(draftId, { ...draft, at })
    go(at, { isReplacing: true })
    go(`/recipes/new?for=${draftId}`)
  }
  return { draft, setDraft, newRecipe, drop: () => sessionStorage.removeItem(DRAFT_KEY + draftId) }
}

function startDraft(opened?: QueryResult<'dinner'>): DinnerDraft {
  if (!opened) return { dinnerId: newKey(), about: { name: '', type: 'Protein', servings: '2', tags: [], photoId: null, note: '' }, rows: [], was: null }
  const { dinner } = opened
  const about = { name: dinner.name, type: dinner.type, servings: String(dinner.servings), tags: dinner.tags, photoId: dinner.photoId, note: dinner.note }
  const rows = opened.recipes.map(({ recipeId, label, name }) => ({ key: recipeId, recipeId, label, name }))
  return { dinnerId: dinner.id, about, rows, was: { about, recipes: rows.map(({ label, recipeId }) => ({ label, recipeId })) } }
}

export function RecipeRows({ rows, onChange }: { rows: ListedRecipe[]; onChange: (rows: ListedRecipe[]) => void }) {
  const { list, row, grip } = useReorder<HTMLDivElement>(rows.length, (from, to) => onChange(moved(rows, from, to)))
  return (
    <div ref={list} className="-mr-2.5 -ml-3.5 flex flex-col gap-2.5 empty:hidden">
      {rows.map((r, i) => (
        <div key={r.key} style={row(i).style} className={cn('flex items-center gap-2', row(i).className)}>
          <Grip label={`Move ${r.name}, ${i + 1} of ${rows.length}`} className="h-11 w-8" {...grip(i)} />
          <LabelInput name={r.name} value={r.label} onChange={(label) => onChange(rows.map((o) => (o.key === r.key ? { ...o, label } : o)))} />
          <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
          <IconButton icon={X} label={`Remove ${r.name}`} className="-ml-1.5 text-muted-foreground" onClick={() => onChange(rows.filter((o) => o.key !== r.key))} />
        </div>
      ))}
    </div>
  )
}

/** Adds a recipe from the library to a form's list, or leaves to write a new one. */
export function AddRecipeSheet({ rows, onChange, onNew, onClose }: { rows: ListedRecipe[]; onChange: (rows: ListedRecipe[]) => void; onNew: () => void; onClose: () => void }) {
  return (
    <Sheet title="Add recipe" isOpen onClose={onClose}>
      <Button look="outline" icon={Plus} onClick={onNew}>New recipe</Button>
      <RecipeChoices chosen={rows.map((r) => r.recipeId)} onPick={({ id, name }) => {
        onChange([...rows, { key: id, recipeId: id, name, label: nextLabel(rows.length) }])
        onClose()
      }} />
    </Sheet>
  )
}

function DinnerForm({ day, opened }: { day?: string; /** The dinner being edited. Without it, the form makes a new one. */ opened?: QueryResult<'dinner'> }) {
  const { draft, setDraft, newRecipe, drop } = useRecipeDraft(() => startDraft(opened))
  const [isPicking, setIsPicking] = useState(false)
  const { dinnerId, about, rows, was } = draft
  const isEasy = about.type === 'Easy'
  const set = (patch: Partial<DinnerDraft['about']>) => setDraft({ ...draft, about: { ...about, ...patch } })
  const setRows = (next: ListedRecipe[]) => setDraft({ ...draft, rows: next })
  const addDinner = useChange('addDinner')
  const update = useChange('updateDinner')
  const setRecipes = useChange('setRecipes')
  const isBusy = addDinner.isBusy || update.isBusy || setRecipes.isBusy

  const save = async () => {
    const recipes = rows.map(({ label, recipeId }) => ({ label: label.trim(), recipeId }))
    if (!isEasy && recipes.length === 0) return toast('Add a recipe first.')
    if (!was) {
      if (!(await addDinner.run({ dinnerId, ...about, type: about.type as RecipeType, servings: Number(about.servings), recipes, day }))) return
      drop()
      return leave(day, about.name, `/dinner?id=${dinnerId}`)
    }
    // Only what this person changed, or it would put back what the other one changed since.
    const changed = Object.entries(about).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(was.about[field as keyof typeof about]))
    if (changed.length > 0 && !(await update.run({ dinnerId, ...Object.fromEntries(changed), ...(about.servings !== was.about.servings && { servings: Number(about.servings) }) }))) return
    if (JSON.stringify(recipes) !== JSON.stringify(was.recipes) && !(await setRecipes.run({ dinnerId, scope: 'all', recipes }))) return
    drop()
    back(`/dinner?id=${dinnerId}`)
  }

  return (
    <form className="flex flex-1 flex-col" onSubmit={(event) => {
      event.preventDefault()
      void save()
    }}>
      <Body className="gap-[22px]">
        <Columns>
          <Column>
            <Field label="Name"><Input required maxLength={120} value={about.name} onChange={(e) => set({ name: e.target.value })} /></Field>
            {!isEasy && (
              <div className="grid grid-cols-2 gap-2.5">
                <Field label="Type"><Choose label="Type" value={about.type as RecipeType} options={typeOptions} onChange={(type) => set({ type })} /></Field>
                <Field label="Servings"><Input type="number" inputMode="decimal" required min={0.5} max={50} step="any" value={about.servings} onChange={(e) => set({ servings: e.target.value })} /></Field>
              </div>
            )}
            <Section title="Recipes">
              <RecipeRows rows={rows} onChange={setRows} />
              <Button look="outline" size="small" icon={Plus} onClick={() => setIsPicking(true)}>Add recipe</Button>
            </Section>
          </Column>
          <Column>
            <TagField tags={about.tags} onChange={(tags) => set({ tags })} dinnerId={dinnerId} />
            <Field label="Note"><TextArea maxLength={4000} value={about.note} onChange={(e) => set({ note: e.target.value })} /></Field>
            <PhotoField photoId={about.photoId} onPhoto={(photoId) => set({ photoId })} />
          </Column>
        </Columns>
      </Body>
      <Footer><Button type="submit" disabled={isBusy}>{was ? 'Save' : 'Save dinner'}</Button></Footer>
      <AnimatePresence>
      {isPicking && <AddRecipeSheet key="pick" rows={rows} onChange={setRows} onNew={newRecipe} onClose={() => setIsPicking(false)} />}
      </AnimatePresence>
    </form>
  )
}

export function EditDinner() {
  const dinnerId = useRoute().get('id')
  const { data, error, refetch, isFetchedAfterMount } = useRead('dinner', { dinnerId }, { isAskedAgain: true })
  // The form keeps what it opened with, so a change from the other phone cannot wipe out typing.
  const [opened, setOpened] = useState<QueryResult<'dinner'>>()
  if (data && isFetchedAfterMount && !error && !opened) setOpened(data)
  return (
    <Screen>
      <Top title="Edit dinner" parent={`/dinner?id=${dinnerId}`} />
      {opened ? <DinnerForm opened={opened} /> : <Waiting error={error} onRetry={refetch} />}
    </Screen>
  )
}

const LIBRARY = '/dinners?show=recipes'

export function NewRecipe() {
  const forDraft = useRoute().get('for')
  return <Screen><Top title="New recipe" parent={draftOf(forDraft)?.at ?? LIBRARY} /><RecipeForm forDraft={forDraft} /></Screen>
}

/** A recipe as one planned day has it, with what that day changed. */
interface DayVersion {
  planned: NonNullable<QueryResult<'dinner'>['planned']>
  rev: number
  /** The servings made fresh that day, which its amounts are for. */
  servings: number
  recipe: QueryResult<'dinner'>['recipes'][number]
}

function dayVersion(data: QueryResult<'dinner'> | undefined, recipeId: string): DayVersion | undefined {
  const recipe = data?.recipes.find((r) => r.recipeId === recipeId)
  if (!data?.planned || !recipe) return undefined
  const servings = data.servings - recipe.fromBatch
  // A day a batch covers has nothing made fresh to change.
  return servings > 0 ? { planned: data.planned, rev: data.rev, servings, recipe } : undefined
}

export function EditRecipe() {
  const { get } = useRoute()
  const recipeId = get('id') ?? ''
  const plannedId = get('planned')
  const recipe = useRead('recipe', { recipeId }, { isAskedAgain: true })
  const dinner = useRead('dinner', { plannedId }, { isAskedAgain: true, isOn: plannedId !== undefined })
  // The form keeps what it opened with, so a change from the other phone cannot wipe out typing. That has to
  // be what the server has now, or the typed amounts would be for servings it no longer has.
  const [opened, setOpened] = useState<{ recipe: QueryResult<'recipe'>; day?: DayVersion }>()
  const isFresh = (read: { data?: unknown; isFetchedAfterMount: boolean; error: Error | null }) => read.data !== undefined && read.isFetchedAfterMount && !read.error
  if (!opened && isFresh(recipe) && (!plannedId || isFresh(dinner))) setOpened({ recipe: recipe.data!, day: dayVersion(dinner.data, recipeId) })
  const day = opened?.day
  return (
    <Screen>
      <Top title="Edit recipe" sub={day && `For ${longDate(day.planned.day)}`} parent={plannedId ? `/dinner?planned=${plannedId}&tab=${recipeId}` : `/recipe?id=${recipeId}`} />
      {opened ? <RecipeForm opened={opened.recipe} day={day} /> : <Waiting error={recipe.error ?? dinner.error} onRetry={() => void (recipe.error ? recipe.refetch() : dinner.refetch())} />}
    </Screen>
  )
}

const PREP_CHOICES = ['None', 'Overnight', 'Hours ahead'] as const
const DEFAULT_HOURS = 4
const prepChoice = (prep: PrepAhead | null) => (prep === null ? 'None' : prep.kind === 'overnight' ? 'Overnight' : 'Hours ahead')

function PrepField({ prep, hours, hint, onPrep, onHours, onHint }: {
  prep: PrepAhead | null
  hours: string
  /** What the steps say, while it is worth offering. */
  hint: PrepAhead | null
  onPrep: (prep: PrepAhead | null) => void
  onHours: (hours: string) => void
  onHint: (prep: PrepAhead) => void
}) {
  const choose = (choice: (typeof PREP_CHOICES)[number]) => onPrep(choice === 'None' ? null : choice === 'Overnight' ? { kind: 'overnight' } : { kind: 'hours', hours: Number(hours) || DEFAULT_HOURS })
  return (
    <Section title="Prep ahead">
      <Segments label="Prep ahead" options={PREP_CHOICES} value={prepChoice(prep)} onChange={choose} />
      {prep?.kind === 'hours' && <Field label="Hours"><Input type="number" inputMode="decimal" required min={1.5} max={72} step={0.5} value={hours} onChange={(e) => onHours(e.target.value)} /></Field>}
      {hint && (
        <p className="flex items-center gap-2 text-[15px] text-muted-foreground">
          <span className="flex-1">{hint.kind === 'overnight' ? 'Steps say overnight. Set it?' : `Steps say ${hint.hours} hours ahead. Set it?`}</span>
          <Button look="outline" size="small" onClick={() => onHint(hint)}>Set it</Button>
        </p>
      )}
    </Section>
  )
}

const emptyRow = (): IngredientRow => ({ key: newKey(), amount: '', food: '' })
const emptyStep = (): StepRow => ({ key: newKey(), minutes: '' })
const ingredientRow = (i: Ingredient & { text: string; was?: string | null }): IngredientRow => ({ key: i.id, id: i.id, food: i.food, amount: i.text, isOptional: i.isOptional, was: i.was, exact: { text: i.text, amount: i.amount, unit: i.unit } })
const stepRow = (s: { id: string; text: string; minutes?: number | null }): StepRow => ({ key: s.id, id: s.id, linked: s.text, minutes: s.minutes ? String(s.minutes) : '' })

function RecipeForm({ opened, day, forDraft }: {
  /** The recipe being edited. Without it, the form makes a new one. */
  opened?: QueryResult<'recipe'>
  /** The planned day it was opened from, whose version it shows. */
  day?: DayVersion
  /** The dinner draft a new recipe is added to. */
  forDraft?: string
}) {
  const [recipeId] = useState(() => opened?.recipe.id ?? newKey())
  const [about, setAbout] = useState(() => {
    const r = opened?.recipe
    return { name: r?.name ?? '', source: r?.source ?? '', sourceUrl: r?.sourceUrl ?? '', note: r?.note ?? '', photoId: r?.photoId ?? null, prepAhead: (r?.prepAhead ?? null) as PrepAhead | null, category: r?.category ?? null, isStockTracked: Boolean(r?.preferredItemId) }
  })
  const [tags, setTags] = useState(opened?.recipe.tags ?? [])
  // A new recipe's servings are typed. An opened one's amounts are for the servings it opened with until "Serves" says otherwise.
  const [servings, setServings] = useState('2')
  const openedServings = day?.servings ?? opened?.recipe.servings ?? 2
  const [serves, setServes] = useState(openedServings)
  const isResized = opened !== undefined && serves !== openedServings
  const [rows, setRows] = useState<IngredientRow[]>(() => {
    const list = day?.recipe.ingredients ?? opened?.ingredients
    return list ? list.map(ingredientRow) : [emptyRow()]
  })
  const [steps, setSteps] = useState<StepRow[]>(() => {
    const list = day?.recipe.steps ?? opened?.steps
    return list ? list.map(stepRow) : [emptyStep()]
  })
  const [hours, setHours] = useState(() => (opened?.recipe.prepAhead?.kind === 'hours' ? String(opened.recipe.prepAhead.hours) : ''))
  // The steps' text when None was chosen, so the hint stays away until the steps change.
  const [declinedFor, setDeclinedFor] = useState<string>()
  const [openedRecipe] = useState(() => JSON.stringify(toRecipe(rows, steps)))
  const [importedPhotoId, setImportedPhotoId] = useState<string | null>(null)
  const [conflict, setConflict] = useState<{ scope: 'all' | 'day'; message: string } | null>(null)
  const library = useRead('recipes')
  const add = useChange('addRecipe')
  const update = useChange('updateRecipe')
  const edit = useChange('editRecipe')
  const isBusy = add.isBusy || update.isBusy || edit.isBusy
  const set = (patch: Partial<typeof about>) => setAbout({ ...about, ...patch })
  const stepsKey = JSON.stringify(steps.map((s) => [s.typed ?? s.linked ?? '', s.minutes]))
  const hint = about.prepAhead === null && declinedFor !== stepsKey ? prepFromSteps(steps.map((s) => ({ text: s.typed ?? s.linked ?? '', minutes: Number(s.minutes) > 0 ? Number(s.minutes) : null }))) : null
  const setPrep = (prepAhead: PrepAhead | null) => {
    if (prepAhead === null) setDeclinedFor(stepsKey)
    if (prepAhead?.kind === 'hours') setHours(String(prepAhead.hours))
    set({ prepAhead })
  }

  const [preview, setPreview] = useState<{ steps: string[]; photoId: string | null; ingredients: IngredientRow[]; servings: number | null } | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [isRefreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    try {
      const { recipe, photoId } = await importLinkData(about.sourceUrl)
      const current = steps.map((step) => shownText(step, toIngredients(rows)))
      const changed = recipe.steps.length && JSON.stringify(current) !== JSON.stringify(recipe.steps) ? recipe.steps : []
      const ingredients = recipe.ingredients.map(importedRow)
      if (!changed.length && !photoId && !ingredients.length) return toast('No changes available.')
      setSelected([...(changed.length ? ['Steps'] : []), ...(photoId ? ['Photo'] : [])])
      setPreview({ steps: changed, photoId, ingredients, servings: recipe.servings })
    } catch (error) {
      toast((error as Error).message)
    } finally {
      setRefreshing(false)
    }
  }

  const proposed = preview ? scaleIngredients(toIngredients(preview.ingredients), preview.servings ?? serves, serves) : []
  const describe = (items: Ingredient[]) => items.map((item) => [formatAmount(item), item.food, item.isOptional ? '(optional)' : ''].filter(Boolean).join(' '))
  const fill = (recipe: FilledRecipe, link: string, photo?: string | null) => {
    if (recipe.servings !== null) setServings(String(recipe.servings))
    setRows(recipe.ingredients.length > 0 ? recipe.ingredients.map(importedRow) : [emptyRow()])
    setSteps(recipe.steps.length > 0 ? recipe.steps.map((text) => ({ key: newKey(), typed: text, minutes: '' })) : [emptyStep()])
    // A photo picked by hand stays when the page has none; one from an earlier import goes.
    const isPhotoReplaced = photo !== undefined && (photo !== null || about.photoId === importedPhotoId)
    const found = prepFromSteps(recipe.steps.map((text) => ({ text })))
    if (found?.kind === 'hours') setHours(String(found.hours))
    setAbout({ ...about, ...(found && { prepAhead: found }), ...(recipe.name && { name: recipe.name.slice(0, 120) }), note: recipe.note.slice(0, 4000), source: recipe.source.slice(0, 120), sourceUrl: link, ...(isPhotoReplaced && { photoId: photo }) })
    if (photo !== undefined) setImportedPhotoId(photo)
  }

  const isPrepInvalid = () => {
    const prep = about.prepAhead
    if (prep?.kind !== 'hours' || (prep.hours > 1 && prep.hours <= 72 && prep.hours % 0.5 === 0)) return false
    toast('Hours ahead must be from 1.5 to 72, in half hours.')
    return true
  }
  const saveNew = async () => {
    if (isPrepInvalid()) return
    if (!(await add.run({ recipeId, servings: Number(servings), tags, ...about, recipe: toRecipe(rows, steps) }))) return
    const draft = draftOf(forDraft)
    if (!draft) return go(`/recipe?id=${recipeId}`, { isReplacing: true })
    keepDraft(forDraft!, { ...draft, rows: [...draft.rows, { key: recipeId, recipeId, name: about.name.trim(), label: nextLabel(draft.rows.length) }] })
    back(draft.at)
  }
  const saveEdit = async (was: QueryResult<'recipe'>, scope: 'all' | 'day', isOverwriting = false) => {
    if (isPrepInvalid()) return
    // Only what this person changed, or it would put back what the other one changed since.
    const before: Record<string, unknown> = { ...was.recipe, isStockTracked: Boolean(was.recipe.preferredItemId) }
    const changed = Object.entries({ ...about, tags }).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(before[field]))
    if (scope === 'day' && changed.length > 0) return toast('Only ingredients and steps can be for one day. Change the rest for all dates.')
    if (changed.length > 0 && !(await update.run({ recipeId, ...Object.fromEntries(changed) }))) return
    const recipe = toRecipe(rows, steps)
    // Saving one day's version for every date needs no typing. But someone who only renamed it did not ask for that.
    const isDayForAll = scope === 'all' && day?.recipe.isChangedForDay && changed.length === 0
    if (isDayForAll || isResized || JSON.stringify(recipe) !== openedRecipe) {
      const done = await edit.run({ recipeId, plannedId: day?.planned.id ?? null, scope, servings: openedServings, ...(isResized && { serves }), recipe, seenRev: day?.rev ?? was.rev, isOverwriting }, {
        onRefused(refusal) {
          if (refusal.code !== 'changed-since' || isOverwriting) return false
          setConflict({ scope, message: refusal.message })
          return true
        },
      })
      if (!done) return
    }
    back(day ? `/dinner?planned=${day.planned.id}&tab=${recipeId}` : `/recipe?id=${recipeId}`)
  }

  return (
    <form className="flex flex-1 flex-col" onSubmit={(event) => {
      event.preventDefault()
      void (opened ? saveEdit(opened, 'all') : saveNew())
    }}>
      <Body className="gap-[22px]">
        <Columns>
          <Column>
            {!opened && <ImportBox onFill={fill} />}
            {opened && !day && about.sourceUrl.trim() && <Button look="outline" disabled={isRefreshing || isBusy} onClick={refresh}>{isRefreshing ? 'Reimporting…' : 'Reimport recipe'}</Button>}
            {opened && opened.usedIn.length > 1 && <p className="text-[15px] text-muted-foreground">{`Used in ${opened.usedIn.length} dinners`}</p>}
            <Field label="Name"><Input required maxLength={120} value={about.name} onChange={(e) => set({ name: e.target.value })} /></Field>
            {!day && <>
              <Field label="Category"><Choose label="Category" value={about.category ?? ''} options={[{ value: '', label: 'None' }, ...(Object.keys(DINNER_TYPES) as DinnerType[]).map((value) => ({ value, label: value }))]} onChange={(value) => set({ category: value || null })} /></Field>
              {about.category === 'Easy' && <SwitchRow label="Track stock" isOn={about.isStockTracked} onChange={(isStockTracked) => set({ isStockTracked })} />}
            </>}
            {!opened && <Field label="Servings"><Input type="number" inputMode="decimal" required min={0.5} max={50} step="any" value={servings} onChange={(e) => setServings(e.target.value)} /></Field>}
            <WordList label="Tags" values={tags} onChange={setTags} options={tagsOf((library.data ?? []).filter((r) => r.id !== recipeId))} maxLength={40} />
            <Section title="Ingredients" side={opened && <span className="flex items-center gap-2.5 font-medium">Serves<Stepper isSmall label="Serves" value={serves} min={1} max={50} onChange={setServes} /></span>}>
              {isResized && <p className="text-sm text-muted-foreground">The amounts stay as they are, for {serves} now.</p>}
              <IngredientFields rows={rows} onChange={setRows} />
            </Section>
          </Column>
          <Column>
            <Section title="Steps"><StepFields steps={steps} ingredients={toIngredients(rows)} onChange={setSteps} /></Section>
            <PrepField prep={about.prepAhead} hours={hours} hint={hint} onPrep={setPrep} onHint={setPrep} onHours={(text) => { setHours(text); set({ prepAhead: { kind: 'hours', hours: Number(text) } }) }} />
            <Field label="Note"><TextArea maxLength={4000} value={about.note} onChange={(e) => set({ note: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="From"><Input placeholder="Our own" maxLength={120} value={about.source} onChange={(e) => set({ source: e.target.value })} /></Field>
              <Field label="Link"><Input type="url" placeholder="https://" value={about.sourceUrl} onChange={(e) => set({ sourceUrl: e.target.value })} /></Field>
            </div>
            <PhotoField photoId={about.photoId} onPhoto={(photoId) => set({ photoId })} />
          </Column>
        </Columns>
      </Body>
      <Footer>
        {opened && day ? (
          <div className="flex flex-col gap-2.5 wide:flex-row wide:*:flex-1">
            <Button disabled={isBusy} onClick={() => void saveEdit(opened, 'all')}>Save for all dates</Button>
            {!day.planned.isCooked && <Button look="outline" disabled={isBusy} onClick={() => void saveEdit(opened, 'day')}>Only for {monthDay(day.planned.day)}</Button>}
          </div>
        ) : <Button type="submit" disabled={isBusy || isRefreshing}>{opened ? 'Save' : 'Save recipe'}</Button>}
      </Footer>
      <AnimatePresence>
      {preview && <Confirm title="Review reimport" action="Apply to draft" isBusy={!selected.length} isOpen onClose={() => setPreview(null)} onConfirm={() => {
        if (selected.includes('Steps')) setSteps(preview.steps.map((typed) => ({ key: newKey(), typed, minutes: '' })))
        else if (selected.includes('Ingredients')) setSteps(steps.map((step) => ({ ...step, typed: shownText(step, toIngredients(rows)) })))
        if (selected.includes('Ingredients')) setRows(proposed.map((item) => importedRow({ ...item, isOptional: Boolean(item.isOptional) })))
        if (selected.includes('Photo')) setAbout({ ...about, photoId: preview.photoId })
        setPreview(null)
      }} text={<div className="flex flex-col gap-3 text-sm">
        <p>Choose what to replace. Saving updates every dinner using this recipe.</p>
        {[
          { title: 'Steps', before: steps.map((step) => shownText(step, toIngredients(rows))), after: preview.steps, hint: steps.some((step) => Number(step.minutes) > 0) ? 'Replacing steps removes their timers.' : '' },
          { title: 'Photo', before: [], after: [], hint: '' },
          { title: 'Ingredients', before: describe(toIngredients(rows)), after: describe(proposed), hint: preview.servings ? `Amounts shown for ${serves} servings.` : 'Source servings unknown. Check amounts before saving.' },
        ].map(({ title, before, after, hint }) => {
          const isPhoto = title === 'Photo'
          const isAvailable = isPhoto ? Boolean(preview.photoId) : after.length > 0
          return <div key={title} className="border-t pt-2">
            <label className="flex min-h-11 items-center gap-2 font-semibold text-foreground">
              <input type="checkbox" className="size-5 accent-primary" disabled={!isAvailable} checked={selected.includes(title)} onChange={(event) => setSelected(event.target.checked ? [...selected, title] : selected.filter((item) => item !== title))} />
              {title}
            </label>
            {!isAvailable ? <p>No replacement available.</p> : <>
              {hint && <p className="mb-2">{hint}</p>}
              <div className="grid grid-cols-2 gap-3">
                {[before, after].map((lines, index) => <div key={index} className="min-w-0 space-y-1">
                  <strong>{index ? 'From source' : 'Current'}</strong>
                  {isPhoto ? <Photo id={index ? preview.photoId : about.photoId} alt={index ? 'From source' : 'Current'} className="aspect-square w-full rounded-xl" /> :
                    <ol className="list-decimal space-y-1 pl-5 wrap-anywhere text-foreground">{lines.map((line, i) => <li key={i}>{line}</li>)}</ol>}
                </div>)}
              </div>
            </>}
          </div>
        })}
      </div>} />}
      {conflict && opened && <Confirm key="conflict" title="Replace their change?" text={conflict.message} action="Replace it" isOpen isBusy={isBusy} onClose={() => setConflict(null)} onConfirm={() => void saveEdit(opened, conflict.scope, true)} />}
      </AnimatePresence>
    </form>
  )
}
