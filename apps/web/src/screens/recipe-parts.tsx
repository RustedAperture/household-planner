'use client'

import type { QueryResult } from '@planner/core'
import { formatAmount, formatNumber, isMeasuredUnit, measureText, stepText, type Ingredient, type Measures, type Step } from '@planner/core/domain'
import { Clock } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useChange, useRead } from '@/client/api'
import { go } from '@/client/router'
import { toast } from '@/client/toast'
import { Waiting } from '@/components/parts'
import { Badge, Button, cn, Input, Row, Rows, SearchField, Segments, Sheet, StepperRow, Words } from '@/components/ui'

/** An ingredient as a screen shows it. A planned day adds what changed, and what is at home or on the list. */
export type ShownIngredient = Ingredient & { was?: string | null; boughtInstead?: string | null; isAtHome?: boolean; isOnList?: boolean }

export function Steps({ steps, ingredients, timers, measures }: { steps: readonly Step[]; ingredients: readonly Ingredient[]; timers: Timers; measures?: Measures }) {
  return (
    <ol className="divide-y rounded-[14px] border bg-card px-4">
      {steps.map((s) => (
        <li key={s.id} className="flex gap-3.5 py-4">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft font-semibold text-link">{steps.indexOf(s) + 1}</span>
          <div className="flex flex-1 flex-col items-start gap-2.5">
            <p className="text-lg leading-[1.45]">{stepText(s.text, ingredients, measures)}</p>
            {s.minutes ? <StepTimer minutes={s.minutes} timer={timers.of(s.id)} onStart={() => timers.start(s.id, s.minutes!)} onStop={() => timers.stop(s.id)} /> : null}
          </div>
        </li>
      ))}
    </ol>
  )
}

export function Ingredients({ list, isSplit, measures }: { list: readonly ShownIngredient[]; isSplit: boolean; measures?: Measures }) {
  return (
    <Rows>
      {list.map((i) => (
        <Row key={i.id} className="min-h-12 gap-2">
          <span className="font-medium">{i.boughtInstead ? `${i.boughtInstead} instead of ${i.food.toLowerCase()}` : i.food}</span>
          {i.was && <span className="text-sm text-muted-foreground line-through"><span className="sr-only">was </span>{i.was}</span>}
          {isSplit && !i.isOnList && !i.isAtHome && !i.isOptional && <Badge look="warning">Not on list</Badge>}
          <span className="flex-1 text-right text-[15px] text-muted-foreground">{[measures ? measureText(i, measures) : formatAmount(i), i.isOptional && 'optional'].filter(Boolean).join(', ')}</span>
        </Row>
      ))}
    </Rows>
  )
}

/** Whether a recipe has an amount the Exact / Loose choice can change. */
export const hasSpoonAmounts = (ingredients: readonly Ingredient[]) => ingredients.some((i) => isMeasuredUnit(i.unit))

/** Saves how a recipe shows cups and spoons. The new choice shows at once and goes back if saving fails. */
export function useMeasures(recipeId: string, saved: Measures) {
  const [pending, setPending] = useState<{ recipeId: string; measures: Measures } | null>(null)
  const latest = useRef(0)
  const update = useChange('updateRecipe')
  const change = async (next: Measures) => {
    const call = ++latest.current
    setPending({ recipeId, measures: next })
    await update.run({ recipeId, measures: next })
    if (call === latest.current) setPending(null)
  }
  return { measures: pending?.recipeId === recipeId ? pending.measures : saved, change, isBusy: update.isBusy }
}

export function MeasuresSwitch({ measures, onChange, isBusy }: { measures: Measures; onChange: (measures: Measures) => void; isBusy: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex-1 font-semibold">Cups &amp; spoons</span>
      <Segments isCompact isDisabled={isBusy} label="Cups & spoons" options={['Exact', 'Loose'] as const} value={measures === 'exact' ? 'Exact' : 'Loose'} onChange={(label) => onChange(label === 'Exact' ? 'exact' : 'loose')} />
    </div>
  )
}

export type Timers = ReturnType<typeof useTimers>

/** One recipe's timers, kept apart from another recipe's steps that may share an id. */
export const timersOf = (timers: Timers, recipeId: string): Timers => ({
  ...timers,
  of: (id) => timers.of(`${recipeId}/${id}`),
  start: (id, minutes) => timers.start(`${recipeId}/${id}`, minutes),
  stop: (id) => timers.stop(`${recipeId}/${id}`),
})

/** A tab is named by its label, and by its recipe too when another tab has the same label. */
export const tabName = <R extends { label: string; name: string }>(r: R, all: readonly R[]) => (all.filter((o) => o.label === r.label).length > 1 ? `${r.label}: ${r.name}` : r.label)

/** Opens the tab called `name`, keeping the rest of the page's address in `search`. */
export function pickTab<R extends { label: string; name: string; recipeId: string }>(name: string, recipes: readonly R[], search: string) {
  const params = new URLSearchParams(search)
  params.set('tab', recipes.find((r) => tabName(r, recipes) === name)!.recipeId)
  go(`?${params}`, { isReplacing: true })
}

/** Timers by step. They hold the end time, so a sleeping screen does not slow them down. */
export function useTimers() {
  const [ends, setEnds] = useState<Record<string, number>>({})
  const [now, setNow] = useState(Date.now)
  const rung = useRef(new Set<string>())
  const sound = useRef<AudioContext | null>(null)
  const isRunning = Object.keys(ends).length > 0
  useEffect(() => {
    if (!isRunning) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [isRunning])
  useEffect(() => {
    for (const [id, end] of Object.entries(ends)) {
      if (end > now || rung.current.has(id)) continue
      rung.current.add(id)
      navigator.vibrate?.([300, 150, 300])
      ring(sound.current)
      toast('Timer is done')
    }
  }, [ends, now])
  useEffect(() => () => void sound.current?.close(), [])
  return {
    /** Steps whose timer is running, or done and not yet cleared. */
    started: Object.keys(ends),
    of: (id: string) => (ends[id] === undefined ? null : Math.max(0, Math.ceil((ends[id] - now) / 1000))),
    start(id: string, minutes: number) {
      // Browsers only allow sound that begins with a tap.
      sound.current ??= new AudioContext()
      void sound.current.resume()
      rung.current.delete(id)
      setNow(Date.now())
      setEnds((e) => ({ ...e, [id]: Date.now() + minutes * 60_000 }))
    },
    stop: (id: string) => setEnds(({ [id]: _, ...rest }) => rest),
  }
}

function ring(sound: AudioContext | null) {
  if (!sound) return
  for (const delay of [0, 0.35, 0.7]) {
    const tone = sound.createOscillator()
    const volume = sound.createGain()
    tone.frequency.value = 880
    volume.gain.setValueAtTime(0.3, sound.currentTime + delay)
    volume.gain.exponentialRampToValueAtTime(0.001, sound.currentTime + delay + 0.25)
    tone.connect(volume).connect(sound.destination)
    tone.start(sound.currentTime + delay)
    tone.stop(sound.currentTime + delay + 0.25)
  }
}

function StepTimer({ minutes, timer, onStart, onStop }: { minutes: number; timer: number | null; onStart: () => void; onStop: () => void }) {
  if (timer === null) return <Button look="outline" size="small" icon={Clock} aria-label={`Start a ${minutes} minute timer`} onClick={onStart}>{minutes} min</Button>
  const text = timer === 0 ? 'Done' : `${Math.floor(timer / 60)}:${String(timer % 60).padStart(2, '0')}`
  return <Button size="small" icon={Clock} className="money" aria-label={timer === 0 ? 'Timer is done. Clear it' : `${text} left. Stop the timer`} onClick={onStop}>{text}</Button>
}

/** After making a batch, or a recipe from a trip: what is left, to correct right away. */
export function BatchSheet({ batchId, onClose }: { batchId: string; onClose: () => void }) {
  const { data, error, refetch } = useRead('batch', { batchId })
  return (
    <Sheet title={data ? `${data.name} made` : 'Batch'} sub="What is left in the pantry" isOpen onClose={onClose}>
      {data ? <BatchForm data={data} onClose={onClose} /> : <Waiting error={error} onRetry={refetch} />}
    </Sheet>
  )
}

function BatchForm({ data, onClose }: { data: QueryResult<'batch'>; onClose: () => void }) {
  // Only what this person changed, so saving keeps what the other one counted meanwhile.
  const [left, setLeft] = useState(new Map<string, number>())
  const setStock = useChange('setPantryStock')
  const undoBatch = useChange('undoBatch')
  const undoMade = useChange('undoMade')
  const isBusy = setStock.isBusy || undoBatch.isBusy || undoMade.isBusy
  return (
    <>
      <Rows>
        {data.left.map((l) => (
          <div key={l.pantryItemId} className="py-1.5">
            {l.batchEstimate ? <BatchEstimate key={l.batchEstimate.portions + ':' + l.batchEstimate.size} pantryItemId={l.pantryItemId} estimate={l.batchEstimate} />
              : <StepperRow isSmall isFractional={l.isBatch && !l.mealSize} step={l.mealSize ? 0.5 : 1} label={l.name}
                value={(left.get(l.pantryItemId) ?? l.dinnersLeft) / (l.isBatch ? l.mealSize ?? 1 : 1)}
                onChange={(count) => setLeft(new Map(left).set(l.pantryItemId, count * (l.isBatch ? l.mealSize ?? 1 : 1)))} />}
          </div>
        ))}
      </Rows>
      {data.usualServings === null && <Button look="outline" href="/settings/weekly">Set household size for meal counts</Button>}
      <Button disabled={isBusy} onClick={async () => {
        for (const [pantryItemId, dinnersLeft] of left) if (!(await setStock.run({ pantryItemId, dinnersLeft }))) return
        onClose()
      }}>Done</Button>
      <Button look="outline" disabled={isBusy} onClick={async () => {
        if (!(await (data.isFromTrip ? undoMade.run({ bakeId: data.batchId }) : undoBatch.run({ batchId: data.batchId })))) return
        onClose()
        toast(data.isFromTrip ? 'Made it taken back' : 'Batch taken back')
      }}>Undo</Button>
    </>
  )
}

export function BatchEstimate({ pantryItemId, estimate }: { pantryItemId: string; estimate: { portions: number; size: number; meals: number } }) {
  const [meals, setMeals] = useState(estimate.meals)
  const confirm = useChange('confirmBatch')
  return (
    <div className="flex flex-col gap-2 py-2">
      <p className="text-sm text-muted-foreground">{formatNumber(estimate.portions)} portions for a household of {estimate.size}</p>
      <StepperRow label="Family meals" value={meals} step={0.5} onChange={setMeals} />
      <Button size="small" look="outline" disabled={confirm.isBusy} onClick={() => void confirm.run({ pantryItemId, expectedPortions: estimate.portions, size: estimate.size, meals })}>Confirm meals</Button>
    </div>
  )
}

export function stockAtHome(item: { mealsLeft: number | null; dinnersLeft: number; place: string }): string {
  const amount = item.mealsLeft ?? item.dinnersLeft
  const unit = item.mealsLeft === null ? 'portion' : 'meal'
  return `${formatNumber(amount)} ${unit}${amount > 1 || amount === 0 ? 's' : ''} left · ${item.place}`
}

const LABELS = ['Main', 'Side', 'Sauce']

/** A recipe's label in a dinner. Any text will do; the usual ones are offered. */
export function LabelInput({ name, value, onChange }: { /** The recipe it labels. */ name: string; value: string; onChange: (label: string) => void }) {
  const labels = useId()
  return (
    <>
      <Input required maxLength={40} list={labels} autoComplete="off" aria-label={`Label for ${name}`} placeholder="Label" value={value} onChange={(e) => onChange(e.target.value)} className="w-28 shrink-0" />
      <datalist id={labels}>{LABELS.map((l) => <option key={l} value={l} />)}</datalist>
    </>
  )
}

/** A label for a recipe added to a dinner's list. */
export const nextLabel = (count: number) => (count === 0 ? 'Main' : 'Side')

/** The library to pick a recipe from, without the ones already chosen. */
export function RecipeChoices({ chosen, onPick }: { chosen: readonly string[]; onPick: (recipe: { id: string; name: string }) => void }) {
  const { data, error, refetch } = useRead('recipes')
  const [search, setSearch] = useState('')
  if (!data) return <Waiting error={error} onRetry={refetch} />
  const left = data.filter((r) => !chosen.includes(r.id))
  if (left.length === 0) return <p className="text-muted-foreground">No other recipes yet.</p>
  const words = search.toLowerCase().split(' ').filter(Boolean)
  const shown = left.filter((r) => words.every((w) => `${r.name} ${r.tags.join(' ')}`.toLowerCase().includes(w)))
  return (
    <>
      <SearchField label="Search recipes" value={search} onChange={setSearch} />
      {shown.length === 0 ? <p className="text-muted-foreground">No recipes match.</p> : <Rows>{shown.map((r) => <Row key={r.id} onClick={() => onPick(r)}><Words title={r.name} sub={r.tags.join(', ')} /></Row>)}</Rows>}
    </>
  )
}
