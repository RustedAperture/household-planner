'use client'

import type { QueryResult } from '@planner/core'
import { formatAmount, longDate, monthDay, parseAmount, readRecipeText, shortDate, siteName, stepText, tagsOf, type ImportedRecipe, type Ingredient } from '@planner/core/domain'
import { Clock, Pencil, Plus, X } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useId, useState, useSyncExternalStore } from 'react'
import { ApiError, call, useChange, useRead } from '@/client/api'
import { back, go, Link, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Column, Columns, Footer, PAGE, Screen, Top, Waiting } from '@/components/parts'
import { PhotoField } from '@/components/photo-field'
import { Grip, moved, useReorder } from '@/components/reorder'
import { Button, Choose, cn, Confirm, Field, IconButton, Input, Section, Stepper, StepperRow, TextArea, WordList } from '@/components/ui'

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
  const [kind, setKind] = useState<'easy' | 'steps'>('steps')
  const { get } = useRoute()
  const day = get('day')
  if (get('kind') === 'sauce') {
    const dinner = get('planned') ? `/dinner?planned=${get('planned')}` : get('id') && `/dinner?id=${get('id')}`
    return <Screen><Top title="Add a sauce" parent={dinner ?? '/dinners?show=sauces'} /><RecipeForm kind="sauce" id={get('sauce')} servedWith={dinner} /></Screen>
  }
  if (get('kind') === 'baking') return <Screen><Top title="Add a baking recipe" parent="/dinners?show=baking" /><RecipeForm kind="baking" /></Screen>
  return (
    <Screen>
      <Top title="New dinner" sub={day && `For ${longDate(day)}`} parent={day ? `/?day=${day}` : '/dinners'} />
      <div role="radiogroup" aria-label="Kind" className={cn(PAGE, 'grid grid-cols-2 gap-2.5 px-5 pt-1 pb-[22px]')}>
        {([['easy', 'Easy', Clock], ['steps', 'With steps', Pencil]] as const).map(([value, label, Icon]) => (
          <button key={value} type="button" role="radio" aria-checked={kind === value} onClick={() => setKind(value)} className={cn('flex h-21 flex-col items-center justify-center gap-2 rounded-xl text-[15px] font-medium', kind === value ? 'border-[1.5px] border-link bg-primary-soft text-link' : 'border bg-card')}>
            <Icon aria-hidden size={22} />
            {label}
          </button>
        ))}
      </div>
      {kind === 'easy' ? <EasyForm day={day} /> : <RecipeForm day={day} />}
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
      if (await add.run({ dinnerId, name, brands: brands.split(',').map((b) => b.trim()).filter(Boolean), keepOnHand, atHome, tags, photoId, day })) leave(day, name, '/dinners')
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
      const found: { recipe: FilledRecipe; photoId: string | null; saved: { id: string; name: string } | null } = await call('/api/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: address }), signal: AbortSignal.timeout(30_000) })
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
      {saved && <p role="status" className="text-sm text-muted-foreground">Already saved as <Link href={`/dinner?id=${saved.id}`}>{saved.name}</Link>.</p>}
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

function RecipeForm({ kind = 'dinner', day, id, servedWith }: { kind?: 'dinner' | 'sauce' | 'baking'; day?: string; id?: string; /** The dinner that a new sauce is for, to go back to. */ servedWith?: string }) {
  const [dinnerId] = useState(() => id ?? newKey())
  const [name, setName] = useState('')
  const [type, setType] = useState<RecipeType>('Protein')
  const [servings, setServings] = useState('2')
  const [makes, setMakes] = useState(1)
  const [source, setSource] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  const [rows, setRows] = useState<IngredientRow[]>(() => [{ key: newKey(), amount: '', food: '' }])
  const [steps, setSteps] = useState<StepRow[]>(() => [{ key: newKey(), minutes: '' }])
  const [photoId, setPhotoId] = useState<string | null>(null)
  const [tags, setTags] = useState<string[]>([])
  const [importedPhotoId, setImportedPhotoId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [isNoteShown, setIsNoteShown] = useState(false)
  const addDinner = useChange('addDinner')
  const addSauce = useChange('addSauce')
  const addBaking = useChange('addBaking')
  const isSauce = kind === 'sauce'
  const isDinner = kind === 'dinner'
  const fill = (recipe: FilledRecipe, link: string, photo?: string | null) => {
    if (recipe.name) setName(recipe.name.slice(0, 120))
    if (recipe.servings !== null) setServings(String(recipe.servings))
    setRows(recipe.ingredients.length > 0 ? recipe.ingredients.map(importedRow) : [{ key: newKey(), amount: '', food: '' }])
    setSteps(recipe.steps.length > 0 ? recipe.steps.map((text) => ({ key: newKey(), typed: text, minutes: '' })) : [{ key: newKey(), minutes: '' }])
    setNote(recipe.note.slice(0, 4000))
    setIsNoteShown(recipe.note !== '')
    setSource(recipe.source.slice(0, 120))
    setSourceUrl(link)
    if (photo === undefined) return
    // A photo picked by hand stays when the page has none; one from an earlier import goes.
    if (photo !== null || photoId === importedPhotoId) setPhotoId(photo)
    setImportedPhotoId(photo)
  }
  return (
    <form className="flex flex-1 flex-col" onSubmit={async (event) => {
      event.preventDefault()
      const details = { name, source, sourceUrl, photoId, note, recipe: toRecipe(rows, steps) }
      const done = isSauce ? await addSauce.run({ sauceId: dinnerId, makes, ...details }) : !isDinner ? await addBaking.run({ bakingId: dinnerId, ...details }) : await addDinner.run({ dinnerId, type, tags, servings: Number(servings), day, ...details })
      if (!done) return
      if (servedWith) back(servedWith)
      else leave(day, name, `/dinner?id=${dinnerId}`)
    }}>
      <Body className="gap-[22px]">
        <Columns>
          <Column>
            <ImportBox onFill={fill} />
            <Field label="Name"><Input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
            {isSauce ? <StepperRow label="Dinners a batch makes" value={makes} min={1} max={30} onChange={setMakes} /> : isDinner && (
              <div className="grid grid-cols-2 gap-2.5">
                <Field label="Type"><Choose label="Type" value={type} options={typeOptions} onChange={setType} /></Field>
                <Field label="Servings"><Input type="number" inputMode="decimal" required min={0.5} max={50} step="any" value={servings} onChange={(e) => setServings(e.target.value)} /></Field>
              </div>
            )}
            {isDinner && <TagField tags={tags} onChange={setTags} />}
            <Section title="Ingredients"><IngredientFields rows={rows} onChange={setRows} /></Section>
          </Column>
          <Column>
            <Section title="Steps"><StepFields steps={steps} ingredients={toIngredients(rows)} onChange={setSteps} /></Section>
            {isNoteShown && <Field label="Note"><TextArea maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="From"><Input placeholder="Our own" maxLength={120} value={source} onChange={(e) => setSource(e.target.value)} /></Field>
              <Field label="Link"><Input type="url" placeholder="https://" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} /></Field>
            </div>
            <PhotoField photoId={photoId} onPhoto={setPhotoId} />
          </Column>
        </Columns>
      </Body>
      <Footer><Button type="submit" disabled={addDinner.isBusy || addSauce.isBusy || addBaking.isBusy}>Save {kind === 'baking' ? 'recipe' : kind}</Button></Footer>
    </form>
  )
}

export function EditDinner() {
  const { get } = useRoute()
  const { data, error, refetch, isFetchedAfterMount } = useRead('dinner', { dinnerId: get('id'), plannedId: get('planned') }, { isAskedAgain: true })
  // The form keeps what it opened with, so a change from the other phone cannot wipe out typing. That has to
  // be what the server has now: amounts typed for 3 servings are wrong on a day that was just set to 4.
  const [opened, setOpened] = useState<QueryResult<'dinner'>>()
  if (data && isFetchedAfterMount && !error && !opened) setOpened(data)
  if (!opened) return <Screen><Top title="Edit dinner" parent="/dinners" /><Waiting error={error} onRetry={refetch} /></Screen>
  return <EditForm data={opened} />
}

function EditForm({ data }: { data: QueryResult<'dinner'> }) {
  const { dinner, planned } = data
  const isEasy = dinner.type === 'Easy'
  const isBaking = dinner.type === 'Baking'
  const isSauce = data.batch !== null
  const [makes, setMakes] = useState(data.batch?.makes ?? 1)
  const parent = planned ? `/dinner?planned=${planned.id}` : `/dinner?id=${dinner.id}`
  const [rows, setRows] = useState<IngredientRow[]>(() => data.ingredients.map((i) => ({ key: i.id, id: i.id, food: i.food, amount: formatAmount(i), isOptional: i.isOptional, was: i.was, exact: { text: formatAmount(i), amount: i.amount, unit: i.unit } })))
  const [steps, setSteps] = useState<StepRow[]>(() => data.steps.map((s) => ({ key: s.id, id: s.id, linked: s.text, minutes: s.minutes ? String(s.minutes) : '' })))
  const [openedRecipe] = useState(() => JSON.stringify(toRecipe(rows, steps)))
  const [about, setAbout] = useState({ name: dinner.name, type: dinner.type as RecipeType, source: dinner.source, sourceUrl: dinner.sourceUrl, note: dinner.note })
  const [serves, setServes] = useState(data.servings)
  const isResized = serves !== data.servings
  const [tags, setTags] = useState(dinner.tags)
  const [photoId, setPhotoId] = useState(dinner.photoId)
  const [conflict, setConflict] = useState<{ scope: 'all' | 'day'; message: string } | null>(null)
  const editRecipe = useChange('editRecipe')
  const update = useChange('updateDinner')
  const isBusy = editRecipe.isBusy || update.isBusy

  const save = async (scope: 'all' | 'day', isOverwriting = false) => {
    // Only what this person changed, or it would put back what the other one changed since.
    const opened: Record<string, unknown> = { ...dinner, makes: data.batch?.makes ?? 1 }
    const changed = Object.entries({ ...about, makes, tags, photoId }).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(opened[field]))
    if (scope === 'day' && changed.length > 0) return toast('Only ingredients and steps can be for one day. Change the rest from the Food page.')
    if (changed.length > 0 && !(await update.run({ dinnerId: dinner.id, ...Object.fromEntries(changed) }))) return
    const recipe = toRecipe(rows, steps)
    // Saving one day's version for every date needs no typing. But someone who only wrote a note did not ask for that.
    const isDayForAll = scope === 'all' && planned?.isChangedForDay && changed.length === 0
    if (!isEasy && (isDayForAll || isResized || JSON.stringify(recipe) !== openedRecipe)) {
      const done = await editRecipe.run({ dinnerId: dinner.id, plannedId: planned?.id ?? null, scope, servings: data.servings, ...(isResized && { serves }), recipe, seenRev: data.rev, isOverwriting }, {
        onRefused(refusal) {
          if (refusal.code !== 'changed-since' || isOverwriting) return false
          setConflict({ scope, message: refusal.message })
          return true
        },
      })
      if (!done) return
    }
    back(parent)
  }

  return (
    <Screen>
      <Top title={isSauce ? 'Edit sauce' : isBaking ? 'Edit recipe' : 'Edit dinner'} parent={parent} />
      <Body>
        <Columns>
          <Column>
            {isSauce && <StepperRow label="Dinners a batch makes" value={makes} min={1} max={30} onChange={setMakes} />}
            {!isEasy && <Section title="Ingredients" side={!isSauce && !isBaking && <span className="flex items-center gap-2.5 font-medium">Serves<Stepper isSmall label="Serves" value={serves} min={1} max={24} onChange={setServes} /></span>}>
              {isResized && <p className="text-sm text-muted-foreground">The amounts stay as they are, for {serves} now.</p>}
              <IngredientFields rows={rows} onChange={setRows} />
            </Section>}
          </Column>
          <Column>
            {!isEasy && <Section title="Steps"><StepFields steps={steps} ingredients={toIngredients(rows)} onChange={setSteps} /></Section>}
            <Section title="About" className="gap-4">
              <Field label="Name"><Input value={about.name} maxLength={120} onChange={(e) => setAbout({ ...about, name: e.target.value })} /></Field>
              {!isEasy && !isSauce && !isBaking && <Field label="Type"><Choose label="Type" value={about.type} options={typeOptions} onChange={(type) => setAbout({ ...about, type })} /></Field>}
              {!isSauce && !isBaking && <TagField tags={tags} onChange={setTags} dinnerId={dinner.id} />}
              <div className="grid grid-cols-2 gap-2.5">
                <Field label="From"><Input value={about.source} maxLength={120} onChange={(e) => setAbout({ ...about, source: e.target.value })} /></Field>
                <Field label="Link"><Input type="url" placeholder="https://" value={about.sourceUrl} onChange={(e) => setAbout({ ...about, sourceUrl: e.target.value })} /></Field>
              </div>
              <Field label="Note"><TextArea value={about.note} onChange={(e) => setAbout({ ...about, note: e.target.value })} /></Field>
              <PhotoField photoId={photoId} onPhoto={setPhotoId} />
            </Section>
          </Column>
        </Columns>
      </Body>
      <Footer>
        <div className="flex flex-col gap-2.5 wide:flex-row wide:*:flex-1">
          <Button disabled={isBusy} onClick={() => void save('all')}>{planned ? 'Save for all dates' : 'Save'}</Button>
          {planned && !planned.isCooked && !isEasy && <Button look="outline" disabled={isBusy} onClick={() => void save('day')}>Only for {monthDay(planned.day)}</Button>}
        </div>
      </Footer>
      <AnimatePresence>
      {conflict && <Confirm key="conflict" title="Replace their change?" text={conflict.message} action="Replace it" isOpen isBusy={isBusy} onClose={() => setConflict(null)} onConfirm={() => void save(conflict.scope, true)} />}
      </AnimatePresence>
    </Screen>
  )
}
