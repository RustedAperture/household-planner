'use client'

import type { QueryResult } from '@planner/core'
import { Copy } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useEffect, useState } from 'react'
import { accessGoesTo } from '@/client/access'
import { useChange, useRead } from '@/client/api'
import { authClient } from '@/client/auth'
import { back, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Body, Column, Columns, Footer, PAGE, Screen, Top, Waiting } from '@/components/parts'
import { Button, cn, Confirm, Field, Input, Row, Rows, Section, SwitchRow, TextArea, Words } from '@/components/ui'

type Access = QueryResult<'settings'>['agentAccess']

const AREAS: [keyof Access, string][] = [
  ['dinners', 'Dinners and plan'],
  ['shopping', 'Shopping list'],
  ['receipts', 'Receipts to review'],
  ['pantry', 'Pantry'],
  ['settings', 'Settings'],
]

export function Agent() {
  const settings = useRead('settings')
  return (
    <Screen>
      <Top title="Agent" parent="/settings" />
      {settings.data ? <AgentForm data={settings.data} /> : <Waiting error={settings.error} onRetry={() => void settings.refetch()} />}
    </Screen>
  )
}

function AgentForm({ data }: { data: QueryResult<'settings'> }) {
  const agents = useRead('agents')
  const [access, setAccess] = useState(data.agentAccess)
  const [note, setNote] = useState(data.agentNote)
  const [leaving, setLeaving] = useState<QueryResult<'agents'>[number]>()
  const saveAccess = useChange('setAgentAccess')
  const saveNote = useChange('setAgentNote')
  const disconnect = useChange('disconnectAgent')
  const budgetAccess = useChange('setAgentBudgetAccess')
  const address = `${location.origin}/mcp`
  return (
    <>
      <Body>
        <Columns>
          <Column>
            <Section title="MCP address">
              <Input readOnly aria-label="MCP address" value={address} onFocus={(e) => e.currentTarget.select()} />
              <Button look="outline" icon={Copy} onClick={() => void navigator.clipboard.writeText(address).then(() => toast('Address copied'), () => toast('This browser would not copy. Select the address instead.'))}>Copy address</Button>
              <p className="text-sm text-muted-foreground">Add this to your agent, then approve it here.</p>
            </Section>
            {agents.data && agents.data.length > 0 && (
              <Section title="Connected">
                <Rows>
                  {agents.data.map((a) => (
                    <div key={`${a.userId}:${a.clientId}`}>
                      <Row className="min-h-15"><Words title={a.name} sub={`Approved by ${a.person}`} /><Button look="outline" size="small" onClick={() => setLeaving(a)}>Disconnect</Button></Row>
                      {a.isMine || a.hasBudgetAccess
                        ? <SwitchRow label={`Full budget access for ${a.name}`} isOn={a.hasBudgetAccess} onChange={(isGranted) => void budgetAccess.run({ userId: a.userId, clientId: a.clientId, isGranted })} />
                        : <p className="pb-3 text-sm text-muted-foreground">Only {a.person} can give it full budget access.</p>}
                    </div>
                  ))}
                </Rows>
                <p className="text-sm text-muted-foreground">Full budget access lets it read income, balances and debt, and preview a change. It can’t change the budget.</p>
              </Section>
            )}
          </Column>
          <Column>
            <Section title="It can change">
              <Rows>{AREAS.map(([area, label]) => <SwitchRow key={area} label={label} isOn={access[area]} onChange={(isOn) => setAccess({ ...access, [area]: isOn })} />)}</Rows>
            </Section>
            <Field label="What else should it know?"><TextArea value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)} className="min-h-31" /></Field>
          </Column>
        </Columns>
      </Body>
      <Footer>
        <Button disabled={saveAccess.isBusy || saveNote.isBusy} onClick={async () => {
          if (AREAS.some(([area]) => access[area] !== data.agentAccess[area]) && !(await saveAccess.run({ access }))) return
          if (note !== data.agentNote && !(await saveNote.run({ note }))) return
          back('/settings')
        }}>Save</Button>
      </Footer>
      <AnimatePresence>
      {leaving && <Confirm key="leave" title={`Disconnect ${leaving.name}?`} text="It stops working right away. What it added stays." action="Disconnect" isOpen isBusy={disconnect.isBusy} onClose={() => setLeaving(undefined)} onConfirm={async () => { await disconnect.run({ userId: leaving.userId, clientId: leaving.clientId }); setLeaving(undefined) }} />}
      </AnimatePresence>
    </>
  )
}

/** Where an agent sends the person to ask for access. Nothing is shared until they tap Allow. */
export function Consent() {
  const { get } = useRoute()
  const clientId = get('client_id')
  // The address is signed, and the server refuses an answer to a changed one. So this is where access really goes.
  const goesTo = accessGoesTo(get('redirect_uri'))
  const settings = useRead('settings')
  const [client, setClient] = useState<{ name: string }>()
  const [problem, setProblem] = useState<Error | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  useEffect(() => {
    void authClient.oauth2.publicClient({ query: { client_id: clientId ?? '' } }).then(({ data, error }) => {
      if (!data || error || !goesTo) return setProblem(new Error('This request has expired. Start again from your agent.'))
      setClient({ name: data.client_name || 'An agent' })
    })
  }, [clientId, goesTo])
  if (!client || !settings.data) return <Screen isNarrow><Top title="Connect an agent" /><Waiting error={problem ?? settings.error} /></Screen>

  const answer = async (accept: boolean) => {
    setIsBusy(true)
    const { data, error } = await authClient.oauth2.consent({ accept })
    if (data?.url) return location.assign(data.url)
    setIsBusy(false)
    toast(error?.message ?? 'That did not work. Start again from your agent.')
  }
  const can = AREAS.filter(([area]) => settings.data.agentAccess[area])
  return (
    <Screen isNarrow>
      <div className={cn(PAGE, 'flex flex-col gap-6 px-5 pt-18 pb-6')}>
        <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.02em]">Let {client.name} help?</h1>
        <p>Access goes to <strong className="break-all">{goesTo}</strong>. Only allow it if you just started this there.</p>
        <Section title="It can see"><p>Your dinners, plan, shopping, pantry, receipts and budget totals.</p></Section>
        <Section title="It can change">{can.length > 0 ? <ul className="flex flex-col gap-1">{can.map(([area, label]) => <li key={area}>{label}</li>)}</ul> : <p>Nothing. You can change this in Settings.</p>}</Section>
      </div>
      <Footer>
        <Button disabled={isBusy} onClick={() => void answer(true)}>Allow</Button>
        <Button look="outline" disabled={isBusy} onClick={() => void answer(false)}>Don’t allow</Button>
      </Footer>
    </Screen>
  )
}
