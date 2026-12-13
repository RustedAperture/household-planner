'use client'

import type { QueryResult } from '@planner/core'
import { formatAmount, longDate, monthDay, scaleIngredients, stepText } from '@planner/core/domain'
import { ArrowLeftRight, CalendarPlus, Check, Clock, CookingPot, ExternalLink, History, NotebookPen, Pencil, Plus, Star } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useChange, useRead } from '@/client/api'
import { back, go, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Column, Columns, Footer, PAGE, Photo, PhotoButton, Screen, Stars, Top, Waiting } from '@/components/parts'
import { Badge, Button, Card, cn, Confirm, Field, IconButton, Row, Rows, Section, Sheet, Stepper, StepperRow, Switch, TextArea } from '@/components/ui'
import { PlanSheet } from './dinners'
import { BatchSheet, batchText, SauceSheet } from './sauces'

type DinnerData = QueryResult<'dinner'>

export function Dinner() {
  const { get } = useRoute()
  const { data, error, refetch } = useRead('dinner', { dinnerId: get('id'), plannedId: get('planned') })
  const home = useRead('home')
  if (!data) return <Screen><Top title="Dinner" parent="/dinners" /><Waiting error={error} onRetry={refetch} /></Screen>
  return <Details data={data} today={home.data?.today ?? ''} startsWithSteps={get('tab') === 'steps'} />
}

function Details({ data, today, startsWithSteps }: { data: DinnerData; today: string; startsWithSteps: boolean }) {
  const { dinner, planned } = data
  const isEasy = dinner.type === 'Easy'
  const isSauce = data.batch !== null
  const [isCooking, setIsCooking] = useState(startsWithSteps)
  const stepsAt = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (isCooking) stepsAt.current?.scrollIntoView({ block: 'start' })
  }, [isCooking])
  const [servings, setServings] = useState(data.servings)
  const [open, setOpen] = useState<'changes' | 'history' | 'plan' | 'remove' | 'sauces' | 'note' | 'batch' | null>(null)
  // Kept until the batch is saved, so tapping again after a lost answer counts it once.
  const [batchId, setBatchId] = useState(() => crypto.randomUUID())
  const timers = useTimers()
  const setDayServings = useChange('setDayServings')
  const cooked = useChange('markCooked')
  const makeBatch = useChange('makeBatch')
  useEffect(() => setServings(data.servings), [data.servings])

  const changeServings = (next: number) => {
    setServings(next)
    if (planned && !planned.isCooked) return setDayServings.run({ plannedId: planned.id, servings: next }).then((done) => !done && setServings(data.servings))
  }
  const ingredients = scaleIngredients(data.ingredients, data.servings, servings) as DinnerData['ingredients']
  // A batch is made whole, so only a sauce for one dinner grows with it.
  const sauces = data.sauces.map((s) => ({ ...s, ingredients: (s.makes > 1 ? s.ingredients : scaleIngredients(s.ingredients, data.servings, servings)) as DinnerData['ingredients'] }))
  const isSplit = planned !== null && !planned.isCooked && data.isOnOpenList
  const toBuy = ingredients.filter((i) => !i.isAtHome)
  const atHome = ingredients.filter((i) => i.isAtHome)
  const editHref = `/dinner/edit?${planned ? `planned=${planned.id}` : `id=${dinner.id}`}`
  const hasChanges = dinner.note !== '' || data.original !== null
  const hasSteps = !isEasy || sauces.some((s) => s.isFresh && s.steps.length > 0)
  const canCook = planned && !planned.isCooked && planned.day <= today
  const servingsPicker = (className: string) => !isEasy && !isSauce && (
    <div className={cn('items-center gap-3', className)}>
      <span className="flex-1 font-semibold">Servings</span>
      {planned?.isCooked ? <span className="text-lg font-semibold">{servings}</span> : <Stepper label="Servings" value={servings} min={1} max={24} onChange={changeServings} />}
    </div>
  )

  return (
    <Screen>
      <Top title={planned ? longDate(planned.day) : isSauce ? 'Sauce' : 'Dinner'} parent={planned ? `/?day=${planned.day}` : isSauce ? '/dinners?show=sauces' : '/dinners'} right={
        <span className="-mr-2.5 flex">
          {planned && !planned.isCooked && <IconButton icon={ArrowLeftRight} label="Change dinner" href={`/pick?day=${planned.day}`} />}
          <IconButton icon={Pencil} label={isSauce ? 'Edit sauce' : 'Edit dinner'} href={editHref} />
        </span>
      } />
      <div className={cn(PAGE, 'flex items-center gap-3.5 px-5 pt-1 pb-4')}>
        <Photo id={dinner.photoId} alt="" className="size-24 rounded-[14px]" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <h2 className="text-[22px] leading-tight font-semibold tracking-[-0.01em]">{dinner.name}</h2>
          {dinner.sourceUrl ? (
            <a href={dinner.sourceUrl} target="_blank" rel="noopener noreferrer" className="-my-2 flex h-11 items-center gap-[5px] text-[15px] font-medium text-link no-underline">{dinner.source || 'Recipe'}<ExternalLink aria-hidden size={15} /></a>
          ) : <span className="text-[15px] text-muted-foreground">{dinner.atHome ? `${dinner.atHome.count} in the ${dinner.atHome.place.toLowerCase()}` : dinner.source || 'Our own'}</span>}
          {dinner.rating > 0 && <Stars count={dinner.rating} size={18} />}
          {data.batch && <span className="text-[15px] text-muted-foreground">{batchText(data.batch.makes, data.batch.dinnersLeft)}</span>}
        </div>
        {servingsPicker('hidden wide:flex')}
      </div>
      {(hasChanges || data.history.length > 0) && (
        <div className={cn(PAGE, 'flex gap-2.5 px-5 pb-4')}>
          {hasChanges && <Button look="outline" className="flex-1" icon={NotebookPen} onClick={() => setOpen('changes')}>My changes</Button>}
          {data.history.length > 0 && <Button look="outline" className="flex-1" icon={History} onClick={() => setOpen('history')}>History</Button>}
        </div>
      )}

      <Body className={cn('gap-[22px]', hasSteps && 'wide:grid wide:grid-cols-[2fr_3fr] wide:items-start wide:gap-6')}>
        <div className="flex flex-col gap-[22px]">
          {planned && (!planned.isCooked || planned.note) && (
            <Section title="Note for this day" side={!planned.isCooked && <Button look="outline" size="small" icon={planned.note ? undefined : Plus} onClick={() => setOpen('note')}>{planned.note ? 'Edit note' : 'Add a note'}</Button>}>
              {planned.note && <Card className="py-3"><p className="whitespace-pre-line">{planned.note}</p></Card>}
            </Section>
          )}
          {servingsPicker('flex wide:hidden')}
          {!isEasy && ingredients.length === 0 && <p className="text-muted-foreground">No ingredients yet.</p>}
          {toBuy.length > 0 && <Section title={isSplit ? 'To buy' : 'Ingredients'}><Ingredients list={toBuy} isSplit={isSplit} /></Section>}
          {atHome.length > 0 && <Section title="At home"><Ingredients list={atHome} isSplit={false} /></Section>}
          {sauces.map((s) => (
            <Section key={s.id} title={s.name} side={<span className="text-sm text-muted-foreground">{s.isFresh ? (s.makes > 1 ? `Makes ${s.makes} dinners` : '') : 'From your batch'}</span>}>
              {s.isFresh && s.ingredients.length > 0 && <Ingredients list={s.ingredients} isSplit={isSplit} />}
            </Section>
          ))}
          {!isSauce && !planned?.isCooked && <Button look="outline" icon={sauces.length > 0 ? Pencil : Plus} onClick={() => setOpen('sauces')}>{sauces.length > 0 ? 'Change sauces' : 'Add sauce'}</Button>}
        </div>
        {hasSteps && (
          <div ref={stepsAt} className="flex scroll-mt-4 flex-col gap-[22px]">
            {isCooking && <KeepScreenOn />}
            {!isEasy && (
              <Section title="Steps">
                {data.steps.length === 0 ? <p className="text-muted-foreground">No steps yet.</p> : <Steps steps={data.steps} ingredients={ingredients} timers={timers} />}
              </Section>
            )}
            {sauces.filter((s) => s.isFresh && s.steps.length > 0).map((s) => (
              <Section key={s.id} title={`${s.name} steps`}><Steps steps={s.steps} ingredients={s.ingredients} timers={timers} /></Section>
            ))}
          </div>
        )}
        {!planned && <Button look="danger" className="wide:col-span-2" onClick={() => setOpen('remove')}>{isSauce ? 'Remove sauce' : 'Remove dinner'}</Button>}
      </Body>

      <Footer>
        {isSauce ? <Button icon={CookingPot} disabled={makeBatch.isBusy} onClick={async () => {
          if (await makeBatch.run({ batchId, sauceId: dinner.id })) setOpen('batch')
        }}>Made a batch</Button>
          : !planned ? <Button icon={CalendarPlus} onClick={() => setOpen('plan')}>Plan this dinner</Button>
          : planned.isCooked ? <Button icon={Star} href={`/rate?planned=${planned.id}`}>Rate dinner</Button>
          : isCooking || !hasSteps ? (
            <Button icon={Check} disabled={!canCook || cooked.isBusy} onClick={async () => {
              if (await cooked.run({ plannedId: planned.id })) go(`/?day=${planned.day}`)
            }}>{canCook ? 'Cooked' : `Planned for ${monthDay(planned.day)}`}</Button>
          ) : <Button onClick={() => setIsCooking(true)}>Start cooking</Button>}
      </Footer>

      {open === 'changes' && (
        <Sheet title="My changes" isOpen onClose={() => setOpen(null)}>
          {dinner.note && <p className="whitespace-pre-line">{dinner.note}</p>}
          {data.original && (
            <Section title={`Original, serves ${data.original.servings}`} className="gap-3.5">
              <Rows>{data.original.ingredients.map((i) => <Row key={i.id} className="min-h-12"><span className="flex-1 font-medium">{i.food}</span><span className="text-[15px] text-muted-foreground">{i.text}</span></Row>)}</Rows>
              <ol className="flex list-decimal flex-col gap-3 pl-5">{data.original.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            </Section>
          )}
        </Sheet>
      )}
      {open === 'history' && (
        <Sheet title="History" isOpen onClose={() => setOpen(null)}>
          <Rows>
            {data.history.map((h) => (
              <Row key={h.plannedId} className="min-h-15" href={`/rate?planned=${h.plannedId}`}>
                <span className="flex flex-1 flex-col py-2"><span className="font-medium">{monthDay(h.day)}</span>{h.note && <span className="text-sm text-muted-foreground">{h.note}</span>}</span>
                {h.rating ? <Stars count={h.rating} /> : <span className="text-sm text-muted-foreground">Not rated</span>}
              </Row>
            ))}
          </Rows>
        </Sheet>
      )}
      {open === 'plan' && <PlanSheet dinnerId={dinner.id} today={today} onClose={() => setOpen(null)} />}
      {open === 'remove' && <RemoveDinner dinnerId={dinner.id} name={dinner.name} isSauce={isSauce} onClose={() => setOpen(null)} />}
      {open === 'sauces' && <SauceSheet dinnerId={dinner.id} planned={planned} chosen={sauces.map((s) => s.id)} onClose={() => setOpen(null)} />}
      {open === 'note' && planned && <NoteSheet plannedId={planned.id} day={planned.day} note={planned.note} onClose={() => setOpen(null)} />}
      {open === 'batch' && <BatchSheet batchId={batchId} onClose={() => { setOpen(null); setBatchId(crypto.randomUUID()) }} />}
    </Screen>
  )
}

function Steps({ steps, ingredients, timers }: { steps: DinnerData['steps']; ingredients: DinnerData['ingredients']; timers: ReturnType<typeof useTimers> }) {
  return (
    <ol className="divide-y rounded-[14px] border bg-card px-4">
      {steps.map((s) => (
        <li key={s.id} className="flex gap-3.5 py-4">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft font-semibold text-link">{steps.indexOf(s) + 1}</span>
          <div className="flex flex-1 flex-col items-start gap-2.5">
            <p className="text-lg leading-[1.45]">{stepText(s.text, ingredients)}</p>
            {s.minutes ? <StepTimer minutes={s.minutes} timer={timers.of(s.id)} onStart={() => timers.start(s.id, s.minutes!)} onStop={() => timers.stop(s.id)} /> : null}
          </div>
        </li>
      ))}
    </ol>
  )
}

function NoteSheet({ plannedId, day, note, onClose }: { plannedId: string; day: string; note: string; onClose: () => void }) {
  const [text, setText] = useState(note)
  const save = useChange('setDayNote')
  return (
    <Sheet title="Note" sub={longDate(day)} isOpen onClose={onClose}>
      <TextArea aria-label="Note" value={text} onChange={(e) => setText(e.target.value)} />
      <Button disabled={save.isBusy} onClick={async () => { if (await save.run({ plannedId, note: text })) onClose() }}>Save note</Button>
    </Sheet>
  )
}

function Ingredients({ list, isSplit }: { list: DinnerData['ingredients']; isSplit: boolean }) {
  return (
    <Rows>
      {list.map((i) => (
        <Row key={i.id} className="min-h-12 gap-2">
          <span className="font-medium">{i.boughtInstead ? `${i.boughtInstead} instead of ${i.food.toLowerCase()}` : i.food}</span>
          {i.was && <span className="text-sm text-muted-foreground line-through"><span className="sr-only">was </span>{i.was}</span>}
          {isSplit && !i.isOnList && !i.isAtHome && !i.isOptional && <Badge look="warning">Not on list</Badge>}
          <span className="flex-1 text-right text-[15px] text-muted-foreground">{[formatAmount(i), i.isOptional && 'optional'].filter(Boolean).join(', ')}</span>
        </Row>
      ))}
    </Rows>
  )
}

function RemoveDinner({ dinnerId, name, isSauce, onClose }: { dinnerId: string; name: string; isSauce: boolean; onClose: () => void }) {
  const remove = useChange('removeDinner')
  return <Confirm title={`Remove ${name}?`} text="Days when you cooked it stay in your history." action="Remove" isOpen isBusy={remove.isBusy} onClose={onClose} onConfirm={async () => { if (await remove.run({ dinnerId })) go(isSauce ? '/dinners?show=sauces' : '/dinners', { isReplacing: true }); else onClose() }} />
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

/** Timers by step. They hold the end time, so a sleeping screen does not slow them down. */
function useTimers() {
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

export function RateDinner() {
  const plannedId = useRoute().get('planned') ?? ''
  const { data, error, refetch } = useRead('rating', { plannedId })
  if (!data) return <Screen><Top title="Rate dinner" parent="/" /><Waiting error={error} onRetry={refetch} /></Screen>
  return <RateForm data={data} />
}

function RateForm({ data }: { data: QueryResult<'rating'> }) {
  const [rating, setRating] = useState(data.rating)
  const [note, setNote] = useState(data.note)
  const [photoId, setPhotoId] = useState(data.photoId)
  // Only what this person changed, so saving keeps what the other one counted meanwhile.
  const [left, setLeft] = useState(new Map<string, number>())
  const rate = useChange('rateDinner')
  const update = useChange('updateDinner')
  return (
    <Screen>
      <Top title={data.name} parent="/" />
      <Body className="gap-[22px]">
        <Columns>
          <Column>
            <div role="radiogroup" aria-label="Rating" className="flex justify-center gap-1.5 pt-4 pb-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" role="radio" aria-label={`${n} out of 5`} aria-checked={rating === n} onClick={() => setRating(rating === n ? null : n)} className="flex size-14 items-center justify-center">
                  <Star aria-hidden size={42} strokeWidth={1.5} className={rating && n <= rating ? 'fill-star text-star-line' : 'text-control'} />
                </button>
              ))}
            </div>
            {data.left.length > 0 && (
              <Section title="Dinners left in the pantry">
                <Rows>
                  {data.left.map((l) => (
                    <div key={l.pantryItemId} className="py-1.5"><StepperRow isSmall label={l.name} value={left.get(l.pantryItemId) ?? l.dinnersLeft} onChange={(count) => setLeft(new Map(left).set(l.pantryItemId, count))} /></div>
                  ))}
                </Rows>
              </Section>
            )}
          </Column>
          <Column>
            <Field label="Notes"><TextArea value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            {photoId && <Photo id={photoId} alt={`Your photo of ${data.name}`} className="h-48 w-full" />}
            <div className="grid grid-cols-2 gap-2.5">
              <PhotoButton kind="dinner" label={photoId ? 'Change photo' : 'Add a photo'} className="px-2" onPhoto={setPhotoId} />
              <Button look="outline" icon={Pencil} href={`/dinner/edit?id=${data.dinnerId}`}>Edit dinner</Button>
            </div>
          </Column>
        </Columns>
      </Body>
      <Footer>
        <Button disabled={rate.isBusy} onClick={async () => {
          const changed = [...left].map(([pantryItemId, dinnersLeft]) => ({ pantryItemId, dinnersLeft }))
          if (!(await rate.run({ plannedId: data.plannedId, rating, note, photoId, left: changed }))) return
          back('/')
          if (photoId && photoId !== data.photoId) toast('Use this photo for the dinner too?', { label: 'Yes', run: () => void update.run({ dinnerId: data.dinnerId, photoId }) })
        }}>Save</Button>
      </Footer>
    </Screen>
  )
}
