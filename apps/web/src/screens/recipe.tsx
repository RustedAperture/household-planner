'use client'

import type { QueryResult } from '@planner/core'
import { dayIn, prepLabel, scaleIngredients, shortDate } from '@planner/core/domain'
import { CookingPot, ExternalLink, Pencil, ShoppingCart } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useEffect, useState } from 'react'
import { useChange, useRead } from '@/client/api'
import { go, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Footer, PAGE, Photo, Screen, Stars, Top, Waiting } from '@/components/parts'
import { Badge, Button, Card, cn, Confirm, Forward, IconButton, Row, Rows, Section, Stepper } from '@/components/ui'
import { BatchSheet, hasSpoonAmounts, Ingredients, MeasuresSwitch, Steps, stockAtHome, useMeasures, useTimers } from './recipe-parts'

const LIST = '/dinners?show=recipes'

export function Recipe() {
  const recipeId = useRoute().get('id') ?? ''
  const { data, error, refetch } = useRead('recipe', { recipeId })
  const home = useRead('home')
  if (!data) return <Screen><Top title="Recipe" parent={LIST} /><Waiting error={error} onRetry={refetch} /></Screen>
  return <Details data={data} nextTripId={home.data?.trip?.id ?? null} />
}

function Details({ data, nextTripId }: { data: QueryResult<'recipe'>; /** The shopping trip a recipe goes on. */ nextTripId: string | null }) {
  const { recipe, bake } = data
  const [servings, setServings] = useState(recipe.servings)
  const [open, setOpen] = useState<'batch' | 'remove' | null>(null)
  // Kept until the batch is saved, so tapping again after a lost answer counts it once.
  const [batchId, setBatchId] = useState(() => crypto.randomUUID())
  const [bakeId, setBakeId] = useState(() => crypto.randomUUID())
  const timers = useTimers()
  const makeBatch = useChange('makeBatch')
  const putOnTrip = useChange('putOnTrip')
  const markMade = useChange('markMade')
  const undoMade = useChange('undoMade')
  const remove = useChange('removeRecipe')
  const { measures, change: changeMeasures, isBusy: isMeasuresBusy } = useMeasures(recipe.id, recipe.measures)
  useEffect(() => setServings(recipe.servings), [recipe.servings])

  const isOnTrip = bake?.bakedAt === null
  // An entry left unmade on a finished trip must not keep the recipe off the next one.
  const canPutOnTrip = nextTripId !== null && !(isOnTrip && bake!.tripId === nextTripId)
  const ingredients = scaleIngredients(data.ingredients, recipe.servings, servings)
  const servingsPicker = (className: string) => (
    <div className={cn('flex-col gap-3', className)}>
      <div className="flex items-center gap-3">
        <span className="flex-1 font-semibold">Servings</span>
        <Stepper label="Servings" value={servings} min={1} max={50} onChange={setServings} />
      </div>
      {hasSpoonAmounts(ingredients) && <MeasuresSwitch measures={measures} onChange={changeMeasures} isBusy={isMeasuresBusy} />}
    </div>
  )

  return (
    <Screen>
      <Top title="Recipe" parent={LIST} right={<IconButton icon={Pencil} label="Edit recipe" href={`/recipe/edit?id=${recipe.id}`} className="-mr-2.5" />} />
      <div className={cn(PAGE, 'flex items-center gap-3.5 px-5 pt-1 pb-4')}>
        <Photo id={recipe.photoId} alt="" className="size-24 rounded-[14px]" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <h2 className="text-[22px] leading-tight font-semibold tracking-[-0.01em]">{recipe.name}</h2>
          {recipe.prepAhead && <span className="self-start"><Badge look="primary">{prepLabel(recipe.prepAhead)}</Badge></span>}
          {recipe.sourceUrl ? (
            <a href={recipe.sourceUrl} target="_blank" rel="noopener noreferrer" className="-my-2 flex h-11 items-center gap-[5px] text-[15px] font-medium text-link no-underline">{recipe.source || 'Recipe'}<ExternalLink aria-hidden size={15} /></a>
          ) : <span className="text-[15px] text-muted-foreground">{recipe.source || 'Our own'}</span>}
          {recipe.tags.length > 0 && <span className="text-[15px] text-muted-foreground">{recipe.tags.join(', ')}</span>}
          {recipe.rating > 0 && <Stars count={recipe.rating} size={18} />}
          {data.stock.filter((i) => i.dinnersLeft > 0).map((item) => <span key={item.place} className="text-[15px] text-muted-foreground">{stockAtHome(item)}</span>)}
          {bake && (bake.bakedAt === null ? <span className="text-[15px] text-muted-foreground">{`On the ${shortDate(bake.shopOn)} trip`}</span> : (
            <span className="flex items-center gap-2 text-[15px] text-muted-foreground">
              {`Made ${shortDate(dayIn(Intl.DateTimeFormat().resolvedOptions().timeZone, bake.bakedAt))}`}
              <button type="button" className="-my-2 h-11 font-medium text-link disabled:opacity-60" disabled={undoMade.isBusy} onClick={async () => {
                if (await undoMade.run({ bakeId: bake.id })) toast('Made it taken back')
              }}>Undo</button>
            </span>
          ))}
        </div>
        {servingsPicker('hidden wide:flex')}
      </div>
      <Body className="gap-[22px] wide:grid wide:grid-cols-[2fr_3fr] wide:items-start wide:gap-6">
        <div className="flex flex-col gap-[22px]">
          {servingsPicker('flex wide:hidden')}
          {ingredients.length === 0 ? <p className="text-muted-foreground">No ingredients yet.</p> : <Section title="Ingredients"><Ingredients list={ingredients} isSplit={false} measures={measures} /></Section>}
        </div>
        <Section title="Steps">
          {data.steps.length === 0 ? <p className="text-muted-foreground">No steps yet.</p> : <Steps steps={data.steps} ingredients={ingredients} timers={timers} measures={measures} />}
        </Section>
        {recipe.note && <Section title="Note" className="wide:col-span-2"><Card className="py-3"><p className="whitespace-pre-line">{recipe.note}</p></Card></Section>}
        {data.usedIn.length > 0 && (
          <Section title="Used in" className="wide:col-span-2">
            <Rows>
              {data.usedIn.map((d) => (
                <Row key={d.dinnerId} href={`/dinner?id=${d.dinnerId}`} className="min-h-12">
                  <span className="flex-1 font-medium">{d.name}</span>
                  <Forward />
                </Row>
              ))}
            </Rows>
          </Section>
        )}
        <Button look="danger" className="wide:col-span-2" onClick={() => setOpen('remove')}>Remove recipe</Button>
      </Body>

      <Footer>
        <div className="grid grid-cols-2 gap-2.5">
          <Button look={isOnTrip ? 'outline' : 'primary'} icon={CookingPot} disabled={makeBatch.isBusy} onClick={async () => {
            if (await makeBatch.run({ batchId, recipeId: recipe.id })) setOpen('batch')
          }}>Made a batch</Button>
          {isOnTrip && <Button icon={CookingPot} disabled={markMade.isBusy} onClick={async () => {
            const done = await markMade.run({ recipeId: recipe.id })
            if (!done) return
            setBatchId(done.value.bakeId)
            setOpen('batch')
          }}>Made it</Button>}
          {canPutOnTrip ? <Button look="outline" icon={ShoppingCart} className={cn(isOnTrip && 'col-span-2')} disabled={putOnTrip.isBusy} onClick={async () => {
            if (await putOnTrip.run({ bakeId, recipeId: recipe.id })) setBakeId(crypto.randomUUID())
          }}>Put on a trip</Button>
            : !isOnTrip && <Button look="outline" icon={ShoppingCart} href="/trips/new">Start a trip first</Button>}
        </div>
      </Footer>

      <AnimatePresence>
      {open === 'batch' && <BatchSheet key="batch" batchId={batchId} onClose={() => { setOpen(null); setBatchId(crypto.randomUUID()) }} />}
      {open === 'remove' && <Confirm key="remove" title={`Remove ${recipe.name}?`} action="Remove" isOpen isBusy={remove.isBusy} onClose={() => setOpen(null)} onConfirm={async () => {
        if (await remove.run({ recipeId: recipe.id })) go(LIST, { isReplacing: true })
        else setOpen(null)
      }} />}
      </AnimatePresence>
    </Screen>
  )
}
