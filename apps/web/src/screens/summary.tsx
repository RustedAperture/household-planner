'use client'

import type { QueryResult } from '@planner/core'
import { formatMoney, formatSigned, monthDay } from '@planner/core/domain'
import { AnimatePresence } from 'motion/react'
import { useState } from 'react'
import { useChange, useRead } from '@/client/api'
import { Link, useRoute } from '@/client/router'
import { Body, Column, Columns, Nav, Screen, Top, Waiting } from '@/components/parts'
import { Button, CheckBox, cn, Row, Rows, Section, Stepper, Words } from '@/components/ui'
import { SplitSheet } from './receipts'

type SummaryData = QueryResult<'tripSummary'>
type Group = SummaryData['groups'][number]
type Entry = Group['entries'][number]

const TITLES: Record<Group['kind'], string> = {
  unplanned: 'Not on the plan',
  'stock-up': 'Stock-up',
  extra: 'Extra',
  substitution: 'Substitutions',
  tax: 'Sales tax',
  price: 'Prices',
  'no-quote': 'No price on the list',
  'not-bought': 'Not bought',
}

function titleOf(group: Group) {
  if (group.kind === 'price') return group.cents < 0 ? 'Cheaper than quoted' : 'More than quoted'
  if (group.kind === 'stock-up' && group.entries.length === 1) return `${group.entries[0]!.name} stock-up`
  return TITLES[group.kind]
}

export function Summary() {
  const tripId = useRoute().get('trip') ?? ''
  const { data, error, refetch } = useRead('tripSummary', { tripId })
  const [splitting, setSplitting] = useState<Entry>()
  if (!data) return <Screen><Top title="Trip summary" parent="/receipts" /><Waiting error={error} onRetry={refetch} /><Nav at="Trip" /></Screen>
  const substitutions = data.groups.find((g) => g.kind === 'substitution')?.entries ?? []
  return (
    <Screen>
      <Top title={`${monthDay(data.trip.shopOn)} trip`} parent="/receipts" />
      <Body>
        <Columns className="wide:grid-cols-[2fr_3fr]">
          <Column>
            <div className="flex flex-col gap-1">
              <span className="text-[15px] text-muted-foreground">Groceries</span>
              <p className="flex items-baseline gap-2">
                <span className="money text-[40px] leading-tight font-semibold tracking-[-0.03em]">{formatMoney(data.spentCents)}</span>
                {data.budgetCents !== null && <span className="text-muted-foreground">of {formatMoney(data.budgetCents).replace('.00', '')}</span>}
              </p>
              {data.waiting > 0 && <Link href="/receipts" className="flex min-h-11 items-center font-medium text-link no-underline">{data.waiting} receipt{data.waiting === 1 ? '' : 's'} still to review</Link>}
            </div>
          </Column>
          <Column>
            <Section title={`Planned ${formatMoney(data.plannedCents)}`} side={<span className="money font-semibold">{formatSigned(data.spentCents - data.plannedCents)}</span>}>
              {data.groups.length > 0 && <Rows>{data.groups.map((g) => <GroupRow key={g.kind} group={g} onSplit={setSplitting} />)}</Rows>}
            </Section>
            {data.choices.map((c) => <Extras key={`${c.itemId}:${c.lines.map((l) => l.extraCount)}`} choice={c} />)}
            {substitutions.length > 0 && (
              <Section title="Substitutions">
                <Rows>
                  {substitutions.map((s) => (
                    <Row key={s.lineId}><Words title={s.name} sub={`Instead of ${s.insteadOf?.toLowerCase()}`} /><span className="money font-medium">{formatMoney(s.split?.totalCents ?? s.cents)}</span></Row>
                  ))}
                </Rows>
              </Section>
            )}
          </Column>
        </Columns>
      </Body>
      <Nav at="Trip" />
      <AnimatePresence>
      {splitting?.split && <SplitSheet key="split" line={{ lineId: splitting.lineId!, name: splitting.name, totalCents: splitting.split.totalCents, periods: splitting.split.periods }} firstPeriod={splitting.split.firstPeriod} onClose={() => setSplitting(undefined)} />}
      </AnimatePresence>
    </Screen>
  )
}

function GroupRow({ group, onSplit }: { group: Group; onSplit: (entry: Entry) => void }) {
  const [isOpen, setIsOpen] = useState(false)
  const only = group.entries.length === 1 ? group.entries[0]! : null
  const canOpen = group.kind !== 'tax' && group.kind !== 'substitution' && !(group.kind === 'stock-up' && only)
  const names = group.entries.slice(0, 3).map((e) => e.name).join(', ') + (group.entries.length > 3 ? ` and ${group.entries.length - 3} more` : '')
  const words = <Words title={titleOf(group)} sub={group.kind === 'tax' || (group.kind === 'stock-up' && only) ? undefined : names} />
  const total = <span className={cn('money font-medium', group.cents < 0 && 'text-link')}>{formatSigned(group.cents)}</span>
  return (
    <div>
      <Row onClick={canOpen ? () => setIsOpen(!isOpen) : undefined}>
        {words}
        {group.kind === 'stock-up' && only?.split && <SplitButton entry={only} onSplit={onSplit} />}
        {total}
      </Row>
      {isOpen && (
        <ul className="pb-2">
          {group.entries.map((e) => (
            <li key={e.lineId ?? e.itemId} className="flex min-h-11 items-center gap-3 pl-3 text-[15px]">
              <span className="flex-1">{e.name}</span>
              {e.split && e.split.totalCents >= 10_00 && <SplitButton entry={e} onSplit={onSplit} />}
              <span className="money">{formatSigned(e.cents)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const SplitButton = ({ entry, onSplit }: { entry: Entry; onSplit: (entry: Entry) => void }) => (
  <Button look="outline" size="small" aria-label={`Split ${entry.name}`} onClick={() => onSplit(entry)}>{entry.split!.periods > 1 ? `Split in ${entry.split!.periods}` : 'Split'}</Button>
)

/** More was bought than planned, so someone says which ones were the extras. */
function Extras({ choice }: { choice: SummaryData['choices'][number] }) {
  const [counts, setCounts] = useState(() => new Map(choice.lines.map((l) => [l.id, l.extraCount])))
  const pick = useChange('pickExtras')
  const picked = [...counts.values()].reduce((a, b) => a + b, 0)
  const isChanged = choice.lines.some((l) => counts.get(l.id) !== l.extraCount)
  const isSingles = choice.lines.every((l) => l.count === 1)
  if (choice.lines.length < 2) return null
  return (
    <Section title={`Which ${choice.extra === 1 ? '' : `${choice.extra} `}${choice.name.toLowerCase()} ${choice.extra === 1 ? 'was' : 'were'} extra?`}>
      <Rows>
        {choice.lines.map((l) => {
          const count = counts.get(l.id)!
          const set = (next: number) => setCounts(new Map(counts).set(l.id, next))
          return (
            <Row key={l.id} className="gap-2">
              {isSingles && <CheckBox label={l.name} isOn={count > 0} onChange={() => set(count > 0 ? 0 : 1)} />}
              <Words title={l.name} sub={l.count > 1 ? `${l.store}, ${l.count} bought` : l.store} />
              <span className="money font-medium">{formatMoney(l.cents)}</span>
              {!isSingles && <Stepper isSmall label={`Extra ${l.name}`} value={count} max={Math.floor(l.count)} onChange={set} />}
            </Row>
          )
        })}
      </Rows>
      {isChanged && <Button disabled={pick.isBusy || picked !== choice.extra} onClick={() => void pick.run({ extras: [...counts].map(([lineId, extraCount]) => ({ lineId, extraCount })) })}>{picked === choice.extra ? 'Save' : `Pick ${choice.extra}`}</Button>}
    </Section>
  )
}
