'use client'

import type { QueryResult } from '@planner/core'
import { Link2, Plus, RefreshCw } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import QRCode from 'qrcode'
import { useEffect, useMemo, useRef, useState } from 'react'
import { sendAllWaiting } from '@/client/shopping-store'
import { clearEverything } from '@/client/saved'
import { queryClient, useChange, useRead } from '@/client/api'
import { authClient } from '@/client/auth'
import { go, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { Avatar, Body, Column, Columns, Screen, Top, Waiting } from '@/components/parts'
import { Button, Confirm, Field, Forward, Input, Row, Rows, Section, Sheet, Words } from '@/components/ui'

type Person = QueryResult<'householdPeople'>['people'][number]

export function Household() {
  const { data, error, refetch } = useRead('householdPeople')
  const [openId, setOpenId] = useState<string>()
  if (!data) return <Screen><Top title="Household" parent="/settings" /><Waiting error={error} onRetry={refetch} /></Screen>
  const open = data.people.find((p) => p.memberId === openId)
  return (
    <Screen>
      <Top title="Household" parent="/settings" />
      <Body>
        <Columns className="wide:grid-cols-[2fr_3fr]">
          <Column>
            <NameField key={data.name} change="setHouseholdName" label="Name" name={data.name} />
          </Column>
          <Column>
            <Section title="People">
              <Rows>
                {data.people.map((p) => <Row key={p.memberId} onClick={() => setOpenId(p.memberId)} className="min-h-15"><Avatar name={p.name} position={p.position} /><span className="flex-1 font-medium">{p.isMe ? `${p.name} (you)` : p.name}</span><Forward /></Row>)}
              </Rows>
              <Button look="outline" icon={Plus} href="/settings/invite">Invite someone</Button>
            </Section>
          </Column>
        </Columns>
      </Body>
      <AnimatePresence>
      {open && <PersonSheet key="person" person={open} onClose={() => setOpenId(undefined)} />}
      </AnimatePresence>
    </Screen>
  )
}

/** Saves when the person leaves the field. */
function NameField({ change, label, name }: { change: 'setHouseholdName' | 'setMyName'; label: string; name: string }) {
  const [text, setText] = useState(name)
  const rename = useChange(change)
  const save = async () => {
    if (!text.trim()) return setText(name)
    if (text.trim() !== name && (await rename.run({ name: text }))) toast('Saved')
  }
  return (
    <form onSubmit={(event) => { event.preventDefault(); (document.activeElement as HTMLElement).blur() }}>
      <Field label={label}><Input value={text} maxLength={60} onChange={(e) => setText(e.target.value)} onBlur={() => void save()} /></Field>
    </form>
  )
}

const usedOn = (at: number) => `Used ${new Date(at).toLocaleDateString('en-CA', { month: 'long', day: 'numeric' })}`

function PersonSheet({ person, onClose }: { person: Person; onClose: () => void }) {
  const [isRemoving, setIsRemoving] = useState(false)
  const [isLosingChanges, setIsLosingChanges] = useState(false)
  const signOut = useChange('signOutDevice')
  const remove = useChange('removeMember')
  if (isRemoving) {
    return <Confirm title={`Remove ${person.name}?`} text="Their phones are signed out and cleared, and their agents are disconnected. What they added stays." action="Remove" isOpen isBusy={remove.isBusy} onClose={onClose} onConfirm={async () => { await remove.run({ memberId: person.memberId }); onClose() }} />
  }
  if (isLosingChanges) {
    return <Confirm title="Sign out anyway?" text="Some changes or receipt photos on this phone are not saved yet. Signing out deletes them." action="Sign out" isOpen onClose={onClose} onConfirm={() => void leaveThisPhone()} />
  }
  return (
    <Sheet title={person.name} isOpen onClose={onClose}>
      {person.isMe && <NameField change="setMyName" label="Your name" name={person.name} />}
      <div className="flex items-center gap-3"><span className="flex-1 font-medium">Email</span><span className="min-w-0 truncate text-[15px] text-muted-foreground">{person.email}</span></div>
      <div className="flex flex-col gap-2">
        <span className="font-medium">Signed in on</span>
        {person.devices.length === 0 ? <span className="text-muted-foreground">No phones</span> : (
          <Rows>
            {person.devices.map((d) => (
              <Row key={d.id} className="min-h-15"><Words title={d.name} sub={usedOn(d.usedAt)} /><Button look="outline" size="small" disabled={signOut.isBusy} onClick={() => void signOut.run({ memberId: person.memberId, sessionId: d.id })}>Sign out</Button></Row>
            ))}
          </Rows>
        )}
      </div>
      {person.isMe && <Button look="outline" onClick={async () => ((await sendAllWaiting()) ? void leaveThisPhone() : setIsLosingChanges(true))}>Sign out of this phone</Button>}
      <Button look="outline" icon={Plus} href={`/settings/phone?member=${person.memberId}`}>Add or replace a phone</Button>
      <Button look="danger" onClick={() => setIsRemoving(true)}>Remove from household</Button>
    </Sheet>
  )
}

async function leaveThisPhone() {
  const { error } = await authClient.signOut()
  if (error) return toast('No signal. Try again when you’re back online.')
  await clearEverything()
  queryClient.clear()
  go('/sign-in', { isReplacing: true })
}

const shown = (code: string) => (code.includes(' ') || code.includes('-') ? code : `${code.slice(0, 4)} ${code.slice(4)}`)

export function Invite() {
  return <CodeScreen title="Invite someone" change="createInvite" canShare />
}

export function NewPhone() {
  const memberId = useRoute().get('member') ?? ''
  const { data } = useRead('householdPeople')
  const person = data?.people.find((p) => p.memberId === memberId)
  return <CodeScreen title={person && !person.isMe ? `New phone for ${person.name}` : 'New phone'} change="createPhoneCode" memberId={memberId} />
}

function CodeScreen({ title, change, memberId, canShare }: { title: string; change: 'createInvite' | 'createPhoneCode'; memberId?: string; canShare?: boolean }) {
  const [code, setCode] = useState<string>()
  const [isFailed, setIsFailed] = useState(false)
  const create = useChange(change)
  const isAsked = useRef(false)
  const link = code ? `${location.origin}/join#${encodeURIComponent(code)}` : ''
  const make = async () => {
    const done = await create.run(memberId === undefined ? {} : ({ memberId } as never))
    setIsFailed(!done)
    if (done) setCode(done.value.code)
  }
  useEffect(() => {
    if (isAsked.current) return
    isAsked.current = true
    void make()
    // One code per visit. "New code" asks for another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const share = async () => {
    if (!navigator.share) return void navigator.clipboard.writeText(link).then(() => toast('Link copied'), () => toast('This browser would not copy. Read the code out instead.'))
    await navigator.share({ title: 'Join the household', url: link }).catch(() => {})
  }
  return (
    <Screen>
      <Top title={title} parent="/settings/household" />
      <Body className="gap-4 wide:[--page:32rem]">
        {code ? (
          <>
            <div className="flex flex-col items-center gap-4 rounded-[14px] border px-4 pt-4 pb-6">
              <Qr text={link} />
              <div className="flex flex-col items-center gap-1"><span className="text-[15px] text-muted-foreground">Or enter this code</span><span className="money text-3xl font-semibold tracking-[0.06em]">{shown(code)}</span></div>
            </div>
            <p className="text-center text-[15px] text-muted-foreground">Works once, for 10 minutes</p>
          </>
        ) : <div className="min-h-80" aria-busy={!isFailed} />}
        <div className="flex gap-2.5">
          {canShare && <Button look="outline" icon={Link2} className="flex-1" disabled={!code} onClick={() => void share()}>Share link</Button>}
          <Button look="outline" icon={RefreshCw} className="flex-1" disabled={create.isBusy} onClick={() => void make()}>New code</Button>
        </div>
      </Body>
    </Screen>
  )
}

/** Always black on white, because many cameras cannot read a light code on a dark page. */
function Qr({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' })
    const cells = Array.from(modules.data, (isDark, i) => (isDark ? `M${i % modules.size} ${Math.floor(i / modules.size)}h1v1h-1z` : ''))
    return { size: modules.size, path: cells.join('') }
  }, [text])
  return <span className="rounded-[10px] bg-white p-4 leading-none"><svg role="img" aria-label="QR code" viewBox={`0 0 ${size} ${size}`} width="232" height="232" shapeRendering="crispEdges"><path fill="black" d={path} /></svg></span>
}
