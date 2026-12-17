'use client'

import type { QueryResult } from '@planner/core'
import { formatNumber, measureText } from '@planner/core/domain'
import { Pencil, Plus, ShoppingCart } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useState } from 'react'
import { undo, useChange, useRead } from '@/client/api'
import { back, go, leave, Link, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Column, Columns, Empty, Footer, PAGE, Photo, Screen, TabLinks, Top, Waiting } from '@/components/parts'
import { PhotoField } from '@/components/photo-field'
import { Button, cn, Field, IconButton, Input, Row, Rows, Section, Words } from '@/components/ui'
import { AddRecipeSheet, RecipeRows, useRecipeDraft, type ListedRecipe } from './dinner-forms'
import { hasSpoonAmounts, Ingredients, MeasuresSwitch, pickTab, Steps, tabName, timersOf, useMeasures, useTimers } from './recipe-parts'
import { AddBreakfast, isLow, needs, useUsedUp, type BreakfastItem } from './usuals'

const LIST = '/dinners?show=breakfast'

function useBreakfast(usualId: string | undefined, options: { isAskedAgain?: boolean } = {}) {
  const read = useRead('usuals', {}, { ...options, isOn: usualId !== undefined })
  const breakfast = read.data?.items.find((u): u is BreakfastItem => u.area === 'Breakfast' && u.id === usualId)
  return { ...read, breakfast }
}

const Gone = () => <Body><Empty>This breakfast was removed.</Empty></Body>

export function Breakfast() {
  const { get, search } = useRoute()
  const usualId = get('id')
  const { data, error, refetch, breakfast } = useBreakfast(usualId)
  if (!data || !breakfast) return <Screen><Top title="Breakfast" parent={LIST} />{data || !usualId ? <Gone /> : <Waiting error={error} onRetry={refetch} />}</Screen>
  return <Details breakfast={breakfast} trip={data.trip} tab={get('tab')} search={search} />
}

function Details({ breakfast: b, trip, tab, search }: { breakfast: BreakfastItem; trip: QueryResult<'usuals'>['trip']; /** The recipe whose tab is open. */ tab?: string; /** This page's address after the `?`. */ search: string }) {
  const [isAdding, setIsAdding] = useState(false)
  const timers = useTimers()
  const { markUsedUp, isBusy } = useUsedUp()
  const recipe = b.recipes.find((r) => r.recipeId === tab) ?? b.recipes[0]
  const { measures, change: changeMeasures, isBusy: isMeasuresBusy } = useMeasures(recipe?.recipeId ?? '', recipe?.measures ?? 'loose')
  const toBuy = recipe?.ingredients.filter((i) => !i.isAtHome) ?? []
  const atHome = recipe?.ingredients.flatMap((i) => (i.stock ? [{ ...i, stock: i.stock }] : [])) ?? []
  return (
    <Screen>
      <Top title="Breakfast" parent={LIST} right={<IconButton icon={Pencil} label="Edit breakfast" href={`/breakfast/edit?id=${b.id}`} className="-mr-2.5" />} />
      <div className={cn(PAGE, 'flex items-center gap-3.5 px-5 pt-1 pb-4')}>
        <Photo id={b.photoId} alt="" className="size-24 rounded-[14px]" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <h2 className="text-[22px] leading-tight font-semibold tracking-[-0.01em]">{b.name}</h2>
          <span className="text-[15px] text-muted-foreground">{needs(b)}</span>
        </div>
      </div>
      {b.recipes.length > 1 && recipe && (
        <div className={cn(PAGE, 'flex px-5 pb-3.5')}>
          <TabLinks
            id="breakfast-recipes"
            isScrolling
            tabs={b.recipes.map((r) => [tabName(r, b.recipes), ''])}
            at={tabName(recipe, b.recipes)}
            onPick={(name) => pickTab(name, b.recipes, search)}
            dot={{ on: b.recipes.filter((r) => timers.started.some((id) => id.startsWith(`${r.recipeId}/`))).map((r) => tabName(r, b.recipes)), label: 'Timer running' }}
          />
        </div>
      )}
      {recipe && (
        <Body className="gap-[22px] wide:grid wide:grid-cols-[2fr_3fr] wide:items-start wide:gap-6">
          <div className="flex flex-col gap-[22px]">
            <div className="flex flex-col gap-1">
              <Link href={`/recipe?id=${recipe.recipeId}`} className="text-lg leading-tight font-semibold text-inherit no-underline">{recipe.name}</Link>
              <span className="text-[15px] text-muted-foreground">{`Amounts for ${formatNumber(recipe.servings)}`}</span>
              {hasSpoonAmounts(recipe.ingredients) && <MeasuresSwitch measures={measures} onChange={changeMeasures} isBusy={isMeasuresBusy} />}
            </div>
            {recipe.ingredients.length === 0 && <p className="text-muted-foreground">No ingredients yet.</p>}
            {toBuy.length > 0 && <Section title="To buy"><Ingredients list={toBuy} isSplit={false} measures={measures} /></Section>}
            {atHome.length > 0 && (
              <Section title="At home">
                <Rows>
                  {atHome.map((i) => (
                    <Row key={i.id} className="gap-2">
                      <Words title={i.food} sub={[measureText(i, measures), isLow(i) && 'Low'].filter(Boolean).join(', ')} />
                      <Button look="outline" size="small" disabled={isBusy} aria-label={`${i.food} used up`} onClick={() => void markUsedUp(i.food, i.stock)}>Used up</Button>
                    </Row>
                  ))}
                </Rows>
              </Section>
            )}
          </div>
          <Section title="Steps">
            {recipe.steps.length === 0 ? <p className="text-muted-foreground">No steps yet.</p> : <Steps steps={recipe.steps} ingredients={recipe.ingredients} timers={timersOf(timers, recipe.recipeId)} measures={measures} />}
          </Section>
        </Body>
      )}
      <Footer><Button icon={ShoppingCart} onClick={() => setIsAdding(true)}>Add to list</Button></Footer>
      <AnimatePresence>
      {isAdding && <AddBreakfast key="add" breakfast={b} trip={trip} onClose={() => setIsAdding(false)} />}
      </AnimatePresence>
    </Screen>
  )
}

/** A new breakfast, or with `id` the one to change. */
export function EditBreakfast() {
  const usualId = useRoute().get('id')
  const { data, error, refetch, isFetchedAfterMount, breakfast } = useBreakfast(usualId, { isAskedAgain: true })
  // The form keeps what it opened with, so a change from the other phone cannot wipe out typing.
  const [opened, setOpened] = useState<BreakfastItem>()
  if (breakfast && isFetchedAfterMount && !error && !opened) setOpened(breakfast)
  const isGone = data !== undefined && isFetchedAfterMount && !breakfast
  return (
    <Screen>
      <Top title={usualId ? 'Edit breakfast' : 'New breakfast'} parent={usualId ? `/breakfast?id=${usualId}` : LIST} />
      {!usualId || opened ? <BreakfastForm opened={opened} /> : isGone ? <Gone /> : <Waiting error={error} onRetry={refetch} />}
    </Screen>
  )
}

interface BreakfastDraft { usualId: string; name: string; photoId: string | null; rows: ListedRecipe[] }

function startDraft(opened?: BreakfastItem): BreakfastDraft {
  if (!opened) return { usualId: crypto.randomUUID(), name: '', photoId: null, rows: [] }
  return { usualId: opened.id, name: opened.name, photoId: opened.photoId, rows: opened.recipes.map(({ recipeId, label, name }) => ({ key: recipeId, recipeId, label, name })) }
}

function BreakfastForm({ opened }: { /** The breakfast being edited. Without it, the form makes a new one. */ opened?: BreakfastItem }) {
  const { draft, setDraft, newRecipe, drop } = useRecipeDraft(() => startDraft(opened))
  const [isPicking, setIsPicking] = useState(false)
  const save = useChange('saveUsual')
  const remove = useChange('removeUsual')
  const { usualId, name, photoId, rows } = draft
  const set = (patch: Partial<BreakfastDraft>) => setDraft({ ...draft, ...patch })
  const isComplete = name.trim() !== '' && rows.length > 0
  return (
    <form className="flex flex-1 flex-col" onSubmit={async (event) => {
      event.preventDefault()
      if (!(await save.run({ usualId, area: 'Breakfast', name, photoId, recipes: rows.map(({ label, recipeId }) => ({ label: label.trim(), recipeId })) }))) return
      drop()
      if (opened) back(`/breakfast?id=${usualId}`)
      else go(`/breakfast?id=${usualId}`, { isReplacing: true })
    }}>
      <Body className="gap-[22px]">
        <Columns>
          <Column>
            <Field label="Name"><Input required maxLength={120} value={name} onChange={(e) => set({ name: e.target.value })} /></Field>
            <Section title="Recipes">
              <RecipeRows rows={rows} onChange={(next) => set({ rows: next })} />
              <Button look="outline" size="small" icon={Plus} onClick={() => setIsPicking(true)}>Add recipe</Button>
            </Section>
          </Column>
          <Column>
            <PhotoField photoId={photoId} onPhoto={(next) => set({ photoId: next })} />
            {opened && <Button look="danger" disabled={remove.isBusy} onClick={async () => {
              const done = await remove.run({ usualId })
              if (!done) return
              drop()
              leave(2, LIST)
              toast(`${opened.name} removed`, { label: 'Undo', run: () => void undo(done.id) })
            }}>Remove breakfast</Button>}
          </Column>
        </Columns>
      </Body>
      <Footer><Button type="submit" disabled={save.isBusy || !isComplete}>Save</Button></Footer>
      <AnimatePresence>
      {isPicking && <AddRecipeSheet key="pick" rows={rows} onChange={(next) => set({ rows: next })} onNew={newRecipe} onClose={() => setIsPicking(false)} />}
      </AnimatePresence>
    </form>
  )
}
