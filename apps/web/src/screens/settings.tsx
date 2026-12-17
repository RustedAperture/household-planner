'use client'

import type { QueryResult } from '@planner/core'
import { formatMoney, parseMoney, periodLabel } from '@planner/core/domain'
import { Bell, Check, CreditCard, House, Landmark, ListOrdered, MessageCircle, Palette, Plus, Star, Store, Utensils, Wallet, X, type LucideIcon } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useState, type ReactNode } from 'react'
import { queryClient, useChange, useRead, useSession } from '@/client/api'
import { parseHex } from '@/client/colour'
import { back } from '@/client/router'
import { showLook, THEMES, type ModeName, type ThemeName } from '@/client/themes'
import { toast } from '@/client/toast'
import { Body, Column, Columns, Footer, Nav, Screen, Top, Waiting } from '@/components/parts'
import { Badge, Bar, Button, Card, ChooseRow, cn, Confirm, Field, Forward, IconButton, Input, Row, Rows, Section, Segments, Sheet, SwitchRow, Words } from '@/components/ui'
import { useMovingReceipts } from './budget'

type SettingsData = QueryResult<'settings'>

/** Loads the settings once and hands them to a form, so a change from the other phone cannot wipe out typing. */
export function SettingsScreen({ title, children }: { title: string; children: (data: SettingsData) => ReactNode }) {
  const { data, error, refetch } = useRead('settings')
  return <Screen><Top title={title} parent="/settings" />{data ? children(data) : <Waiting error={error} onRetry={refetch} />}</Screen>
}

export function Settings() {
  const { data: me } = useSession()
  const link = (icon: LucideIcon, name: string, path: string, right?: ReactNode) => ({ icon, name, path, right })
  const groups: [string, ReturnType<typeof link>[]][] = [
    ['Money', [link(Wallet, 'Budgets', 'budgets'), link(CreditCard, 'Paid with', 'cards')]],
    ['Shopping', [link(Star, 'Preferred items', 'items'), link(Store, 'Preferred stores', 'stores'), link(ListOrdered, 'Departments', 'departments')]],
    ['Dinners', [link(Utensils, 'Weekly plan', 'weekly')]],
    ['App', [link(House, 'Household', 'household'), link(MessageCircle, 'Agent', 'agent')]],
    ['Just you', [link(Palette, 'Appearance', 'appearance', me && <span role="img" aria-label={me.theme in THEMES ? me.theme : 'Your own colour'} className="size-[22px] rounded-full bg-primary" />), link(Bell, 'Notifications', 'notifications')]],
  ]
  return (
    <Screen>
      <Top title="Settings" />
      <Body className="gap-[22px]">
        <Columns>
          {[groups.slice(0, 2), groups.slice(2)].map((side, i) => (
            <Column key={i}>
              {side.map(([title, links]) => (
                <Section key={title} title={title}>
                  <Rows>
                    {links.map(({ icon: Icon, name, path, right }) => (
                      <Row key={path} href={`/settings/${path}`} className="min-h-[54px]"><Icon aria-hidden size={20} /><span className="flex-1 font-medium">{name}</span>{right}<Forward /></Row>
                    ))}
                  </Rows>
                </Section>
              ))}
            </Column>
          ))}
        </Columns>
      </Body>
      <Nav at="Settings" />
    </Screen>
  )
}

const ordinal = (day: number) => `${day}${day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th'}`
const dayOptions = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, i) => ({ value: String(first + i), label: ordinal(first + i) }))
const asText = (cents: number | null | undefined) => (cents === null || cents === undefined ? '' : formatMoney(cents).replace('$', ''))

export const Budgets = () => <SettingsScreen title="Budgets">{(data) => <BudgetsForm data={data} />}</SettingsScreen>

function BudgetsForm({ data }: { data: SettingsData }) {
  const [from, setFrom] = useState(data.currentPeriod)
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [firstDay, setFirstDay] = useState(String(data.periodDays.first))
  const [secondDay, setSecondDay] = useState(String(data.periodDays.second))
  const [isAdding, setIsAdding] = useState(false)
  const [removing, setRemoving] = useState<SettingsData['budgets'][number]>()
  // Compared with what the screen opened on, so a reload after the other adult's change never counts as this person's edit.
  const [rolesBefore] = useState(() => rolesOf(data))
  const [roles, setRoles] = useState(rolesBefore)
  const setBudgets = useChange('setBudgets')
  const saveRoles = useChange('setBudgetRoles')
  const setPeriods = useChange('setUsualPeriods')
  const remove = useChange('removeBudget')
  const moving = useMovingReceipts()
  const shown = (b: SettingsData['budgets'][number]) => typed[b.id] ?? asText(b.amounts[from])
  // A change from the chosen period stops at the next one with its own saved amount, such as a started month's second half.
  const stopsAt = (b: SettingsData['budgets'][number]) => b.savedFrom.find((p) => p > from)
  const isReadable = (text: string) => text.trim() === '' || (parseMoney(text) ?? -1) >= 0

  const save = async (ids: string[] = []) => {
    const amounts = data.budgets.map((b) => ({ categoryId: b.id, cents: shown(b).trim() === '' ? null : parseMoney(shown(b)), before: b.amounts[from] ?? null })).filter((a) => a.cents !== a.before)
    const isPeriodChanged = Number(firstDay) !== data.periodDays.first || Number(secondDay) !== data.periodDays.second
    if (isPeriodChanged && !(await setPeriods.run({ firstDay: Number(firstDay), secondDay: Number(secondDay), moving: ids }, { onRefused: moving.ask((agreed) => void save(agreed)) }))) return
    if (JSON.stringify(roles) !== JSON.stringify(rolesBefore) && !(await saveRoles.run(roles))) return
    if (amounts.length > 0 && !(await setBudgets.run({ fromPeriod: from, amounts: amounts.map(({ categoryId, cents }) => ({ categoryId, cents })) }))) return
    back('/settings')
  }

  return (
    <>
      <Body>
        <Columns>
          <Column>
            <Section title="Each pay period">
              <Rows>
                {data.budgets.map((b) => (
                  <Row key={b.id} className="min-h-[58px] gap-2">
                    <Words className="flex-1" title={b.name} sub={stopsAt(b) && `Until ${periodLabel(stopsAt(b)!)}, which has its own amount`} />
                    <Input inputMode="decimal" aria-label={`${b.name} per pay period`} placeholder="No limit" value={shown(b)} isMissing={!isReadable(shown(b))} onChange={(e) => setTyped({ ...typed, [b.id]: e.target.value })} className="money h-11 w-28 text-right" />
                    {b.isFood ? <span className="w-8.5" /> : <IconButton icon={X} label={`Remove ${b.name}`} className="-mr-2.5 text-muted-foreground" onClick={() => setRemoving(b)} />}
                  </Row>
                ))}
              </Rows>
              <Button look="outline" icon={Plus} onClick={() => setIsAdding(true)}>Add a budget</Button>
            </Section>
          </Column>
          <Column>
            <Rows><ChooseRow label="Use from" value={from} options={data.periods.map((p) => ({ value: p.key, label: p.label }))} onChange={(next) => { setFrom(next); setTyped({}) }} /></Rows>
            <Section title="In the money plan">
              <Rows>
                {ROLE_NAMES.map(([role, label]) => <ChooseRow key={role} label={label} value={roles[role] ?? ''} options={[{ value: '', label: 'None' }, ...data.budgets.map((b) => ({ value: b.id, label: b.name }))]} onChange={(next) => setRoles({ ...roles, [role]: next || null })} />)}
                <ChooseRow label="Home charger" value={roles.homeChargerStoreId ?? ''} options={[{ value: '', label: 'None' }, ...data.stores.map((s) => ({ value: s.id, label: s.name }))]} onChange={(next) => setRoles({ ...roles, homeChargerStoreId: next || null })} />
              </Rows>
              <p className="text-sm text-muted-foreground">Groceries, leisure and pet feed the payments on the 1st and 15th. Charging at home is on the utility bill.</p>
            </Section>
            <Section title="Pay periods usually start">
              <Rows>
                <ChooseRow label="First half" value={firstDay} options={dayOptions(1, 14)} onChange={setFirstDay} />
                <ChooseRow label="Second half" value={secondDay} options={dayOptions(2, 28)} onChange={setSecondDay} />
              </Rows>
            </Section>
          </Column>
        </Columns>
      </Body>
      <Footer><Button disabled={setBudgets.isBusy || setPeriods.isBusy || saveRoles.isBusy || data.budgets.some((b) => !isReadable(shown(b)))} onClick={() => void save()}>Save</Button></Footer>
      <AnimatePresence>
      {isAdding && <AddBudget key="add" fromPeriod={from} onClose={() => setIsAdding(false)} />}
      {removing && <Confirm key="remove" title={`Remove ${removing.name}?`} text="Costs already in it stay in past pay periods." action="Remove" isOpen isBusy={remove.isBusy} onClose={() => setRemoving(undefined)} onConfirm={async () => { await remove.run({ categoryId: removing.id }); setRemoving(undefined) }} />}
      {moving.dialog}
      </AnimatePresence>
    </>
  )
}

function AddBudget({ fromPeriod, onClose }: { fromPeriod: string; onClose: () => void }) {
  const [categoryId] = useState(() => crypto.randomUUID())
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const add = useChange('addBudget')
  const cents = amount.trim() ? parseMoney(amount) : null
  const isReadable = !amount.trim() || (cents !== null && cents >= 0)
  return (
    <Sheet title="Add a budget" isOpen onClose={onClose}>
      <form className="flex flex-col gap-[18px]" onSubmit={async (event) => {
        event.preventDefault()
        if (isReadable && (await add.run({ categoryId, name, cents, fromPeriod }))) onClose()
      }}>
        <Field label="Name"><Input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Each pay period"><Input inputMode="decimal" placeholder="No limit" value={amount} isMissing={!isReadable} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Button type="submit" disabled={add.isBusy}>Save</Button>
      </form>
    </Sheet>
  )
}

const KINDS = { debit: 'Debit', credit: 'Credit' } as const
const kindText = (kind: SettingsData['cards'][number]['kind']) => (kind ? KINDS[kind] : 'Debit or credit not set')

export function Cards() {
  const [open, setOpen] = useState<string>()
  const [openLender, setOpenLender] = useState<string>()
  return (
    <SettingsScreen title="Paid with">
      {(data) => {
        const card = data.cards.find((c) => c.id === open)
        const lender = data.lenders.find((l) => l.id === openLender)
        return (
          <Body className="gap-3.5">
            {data.cards.length > 0 && (
              <Rows className="two-up">
                {data.cards.map((c) => <Row key={c.id} onClick={() => setOpen(c.id)} className="min-h-[54px]"><CreditCard aria-hidden size={20} /><Words title={c.name} sub={c.kind === 'credit' ? `Credit, paid to ${data.lenders.find((l) => l.id === c.lenderId)?.name ?? 'a removed lender'}` : kindText(c.kind)} />{c.isUsual && <Badge>Usual</Badge>}<Forward /></Row>)}
              </Rows>
            )}
            <Button look="outline" icon={Plus} onClick={() => setOpen('new')}>Add a card</Button>
            <Section title="Lenders">
              {data.lenders.length > 0 && <Rows className="two-up">{data.lenders.map((l) => <Row key={l.id} onClick={() => setOpenLender(l.id)} className="min-h-[54px]"><Landmark aria-hidden size={20} /><span className="flex-1 font-medium">{l.name}</span><Forward /></Row>)}</Rows>}
              <p className="text-sm text-muted-foreground">Cards and loans that money is paid back to.</p>
              <Button look="outline" icon={Plus} onClick={() => setOpenLender('new')}>Add a lender</Button>
            </Section>
            <AnimatePresence>
            {open && <CardSheet key={open} card={card} lenders={data.lenders} onClose={() => setOpen(undefined)} />}
            {openLender && <LenderSheet key={openLender} lender={lender} onClose={() => setOpenLender(undefined)} />}
            </AnimatePresence>
          </Body>
        )
      }}
    </SettingsScreen>
  )
}

function CardSheet({ card, lenders, onClose }: { card?: SettingsData['cards'][number]; lenders: SettingsData['lenders']; onClose: () => void }) {
  const [cardId] = useState(() => card?.id ?? crypto.randomUUID())
  const [name, setName] = useState(card?.name ?? '')
  const [isUsual, setIsUsual] = useState(card?.isUsual ?? false)
  const [kind, setKind] = useState(card?.kind ?? null)
  const [lenderId, setLenderId] = useState(card?.lenderId ?? lenders[0]?.id ?? '')
  const save = useChange('saveCard')
  const remove = useChange('removeCard')
  return (
    <Sheet title={card?.name ?? 'Add a card'} isOpen onClose={onClose}>
      <form className="flex flex-col gap-[18px]" onSubmit={async (event) => {
        event.preventDefault()
        if (await save.run({ cardId, name, isUsual, kind, lenderId: kind === 'credit' ? lenderId || null : null })) onClose()
      }}>
        <Field label="Name" hint="A name only, never the card number."><Input required maxLength={120} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Segments label="Debit or credit" options={Object.values(KINDS)} value={kind ? KINDS[kind] : ('' as never)} onChange={(shown) => setKind(shown === 'Debit' ? 'debit' : 'credit')} />
        {kind === 'credit' && (lenders.length > 0
          ? <Rows><ChooseRow label="Paid back to" value={lenderId} options={lenders.map((l) => ({ value: l.id, label: l.name }))} onChange={setLenderId} /></Rows>
          : <p className="text-sm text-muted-foreground">Add a lender below first, then choose it here.</p>)}
        {!card?.isUsual && <SwitchRow label="Usual card" isOn={isUsual} onChange={setIsUsual} />}
        <Button type="submit" disabled={save.isBusy}>Save</Button>
        {card && <Button look="danger" disabled={remove.isBusy} onClick={async () => { if (await remove.run({ cardId })) onClose() }}>Remove card</Button>}
      </form>
    </Sheet>
  )
}

function LenderSheet({ lender, onClose }: { lender?: SettingsData['lenders'][number]; onClose: () => void }) {
  const [lenderId] = useState(() => lender?.id ?? crypto.randomUUID())
  const [name, setName] = useState(lender?.name ?? '')
  const save = useChange('saveLender')
  const remove = useChange('removeLender')
  return (
    <Sheet title={lender?.name ?? 'Add a lender'} isOpen onClose={onClose}>
      <form className="flex flex-col gap-[18px]" onSubmit={async (event) => {
        event.preventDefault()
        if (await save.run({ lenderId, name })) onClose()
      }}>
        <Field label="Name" hint="Your own label, never an account number."><Input required maxLength={120} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Button type="submit" disabled={save.isBusy}>Save</Button>
        {lender && <Button look="danger" disabled={remove.isBusy} onClick={async () => { if (await remove.run({ lenderId })) onClose() }}>Remove lender</Button>}
      </form>
    </Sheet>
  )
}

const MODES: readonly ModeName[] = ['Match phone', 'Light', 'Dark']
const WEEK_STARTS = ['Shopping day', 'Sunday', 'Monday'] as const

function OwnColour({ value, isBusy, onPick }: { value: string | null; isBusy: boolean; onPick: (hex: string) => void }) {
  const [text, setText] = useState(value ?? '')
  const hex = parseHex(text)
  return (
    <form className="flex items-end gap-2.5 pt-2" onSubmit={(event) => {
      event.preventDefault()
      if (hex) onPick(hex)
      else toast('Write the colour like #c2185b')
    }}>
      <div className="min-w-0 flex-1"><Field label="Your own colour"><Input value={text} placeholder="#c2185b" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={7} onChange={(e) => setText(e.target.value)} /></Field></div>
      <span aria-hidden style={{ background: hex ?? 'transparent' }} className="size-12 shrink-0 rounded-[10px] border border-input" />
      <Button type="submit" look="outline" disabled={isBusy}>Use it</Button>
    </form>
  )
}

export function Appearance() {
  const { data: me, error, refetch } = useSession()
  const save = useChange('setAppearance')
  const saveWeekStart = useChange('setWeekStart')
  if (!me) return <Screen><Top title="Appearance" parent="/settings" /><Waiting error={error} onRetry={refetch} /></Screen>
  const look = { theme: me.theme, mode: me.mode as ModeName }
  const own = look.theme.startsWith('#') ? look.theme : null
  const pick = async (patch: Partial<typeof look>) => {
    const next = { ...look, ...patch }
    queryClient.setQueryData(['session', {}], { ...me, ...next })
    showLook(next)
    if (!(await save.run(next))) {
      queryClient.setQueryData(['session', {}], me)
      showLook(look)
    }
  }
  const pickWeekStart = async (weekStart: (typeof WEEK_STARTS)[number]) => {
    queryClient.setQueryData(['session', {}], { ...me, weekStart })
    if (!(await saveWeekStart.run({ weekStart }))) {
      queryClient.setQueryData(['session', {}], me)
      // Two quick picks that both fail would leave the first one showing, so ask the server what was saved.
      void queryClient.invalidateQueries({ queryKey: ['session'] })
    }
  }
  return (
    <Screen>
      <Top title="Appearance" parent="/settings" />
      <Body>
        <Columns>
          <Column>
            <Segments label="Mode" options={MODES} value={look.mode} onChange={(mode) => void pick({ mode })} />
            <Section title="Colour">
              <div role="radiogroup" aria-label="Colour" className="grid grid-cols-3 gap-x-2.5 gap-y-4">
                {(Object.keys(THEMES) as ThemeName[]).map((theme) => (
                  <button key={theme} type="button" role="radio" aria-checked={theme === look.theme} onClick={() => void pick({ theme })} className={cn('flex flex-col items-center gap-2.5 py-2 text-[15px] font-medium', theme === look.theme && 'font-semibold')}>
                    <span style={{ background: THEMES[theme].light.fill }} className={cn('flex size-14 items-center justify-center rounded-full text-white', theme === look.theme && 'ring-2 ring-foreground ring-offset-3 ring-offset-background')}>{theme === look.theme && <Check aria-hidden size={24} />}</span>
                    {theme}
                  </button>
                ))}
              </div>
              <OwnColour key={own} value={own} isBusy={save.isBusy} onPick={(theme) => void pick({ theme })} />
            </Section>
            <Section title="Week starts on">
              <Segments label="Week starts on" options={WEEK_STARTS} value={me.weekStart as (typeof WEEK_STARTS)[number]} onChange={(weekStart) => void pickWeekStart(weekStart)} />
            </Section>
          </Column>
          <Column className="wide:sticky wide:top-4">
            <Section title="Preview">
              <Card className="gap-3 p-4">
                <span className="font-medium">Groceries</span>
                <Bar parts={[{ share: 0.7, tone: 'fill' }]} />
                <Button href="/trips">Open list</Button>
              </Card>
            </Section>
          </Column>
        </Columns>
      </Body>
    </Screen>
  )
}


const ROLE_NAMES = [['grocery', 'Groceries'], ['leisure', 'Leisure'], ['pet', 'Pet'], ['charging', 'Car charging']] as const

function rolesOf(data: SettingsData) {
  const roleOf = (role: string) => data.budgets.find((b) => b.role === role)?.id ?? null
  return { grocery: roleOf('grocery'), leisure: roleOf('leisure'), pet: roleOf('pet'), charging: roleOf('charging'), homeChargerStoreId: data.homeChargerStoreId }
}
