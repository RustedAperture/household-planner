'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { post, useSession } from '@/client/api'
import { authClient, passkeyProblem } from '@/client/auth'
import { go, useRoute } from '@/client/router'
import { toast } from '@/client/toast'
import { PAGE, Screen } from '@/components/parts'
import { Button, cn, Field, Input } from '@/components/ui'

/** Only paths inside this app, so a crafted link cannot send someone elsewhere after signing in. */
const safeNext = (next: string | undefined) => (next && /^\/(?![/\\])/.test(next) ? next : '/')

/** An agent asking for access sends its signed request in the address. Signing in has to continue it. */
const isAgentRequest = () => new URLSearchParams(location.search).has('client_id')

function useEnter() {
  const queryClient = useQueryClient()
  return async (path: string) => {
    queryClient.clear()
    go(path, { isReplacing: true })
  }
}

const Title = ({ children }: { children: string }) => {
  useEffect(() => void (document.title = children), [children])
  return <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.02em]">{children}</h1>
}

export function SignIn() {
  const { get } = useRoute()
  const enter = useEnter()
  const [email, setEmail] = useState('')
  const [isBusy, setIsBusy] = useState(false)
  const [isSent, setIsSent] = useState(false)
  const token = get('token')

  const signIn = async () => {
    setIsBusy(true)
    const { data, error } = await authClient.signIn.passkey()
    setIsBusy(false)
    if (error) return toast(passkeyProblem(error))
    // The library itself sends the browser on to the agent's approval page when one is waiting.
    if (isAgentRequest()) {
      const url = (data as { url?: string } | null)?.url
      return void location.assign(url ?? `/api/auth/oauth2/authorize${location.search}`)
    }
    await enter(safeNext(get('next')))
  }

  const useLink = async () => {
    setIsBusy(true)
    const { data, error } = await authClient.magicLink.verify({ query: { token: token! } })
    setIsBusy(false)
    // A used link is answered with a redirect to a page, so only a token means it worked.
    if (error || !data?.token) return toast('That link has expired or was already used.')
    await enter('/welcome')
  }

  if (token) {
    return (
      <Screen isNarrow>
        <div className={cn(PAGE, 'flex flex-col gap-6 px-5 pt-18 pb-6')}>
          <Title>Welcome back</Title>
          <Button onClick={useLink} disabled={isBusy}>Sign in on this phone</Button>
        </div>
      </Screen>
    )
  }
  return (
    <Screen isNarrow>
      <div className={cn(PAGE, 'flex flex-col gap-6 px-5 pt-18 pb-6')}>
        <Title>Welcome back</Title>
        {get('removed') && <p role="status" className="text-muted-foreground">You are not in this household any more. What this phone saved has been cleared.</p>}
        <Button onClick={signIn} disabled={isBusy}>Sign in</Button>
        <Button look="outline" href="/join">I have a code</Button>
      </div>
      <form className={cn(PAGE, 'mt-auto flex flex-col gap-3.5 border-t p-5 pb-[calc(env(safe-area-inset-bottom)+20px)]')} onSubmit={async (event) => {
        event.preventDefault()
        setIsBusy(true)
        const { error } = await authClient.signIn.magicLink({ email })
        setIsBusy(false)
        if (error) return toast(error.status === 429 ? 'Too many tries. Wait ten minutes.' : 'The email could not be sent. Try again.')
        setIsSent(true)
      }}>
        <h2 className="text-base font-semibold">Locked out?</h2>
        {isSent ? <p role="status">If that email belongs to someone here, a link is on its way. It works once, for 10 minutes.</p> : (
          <>
            <Field label="Email"><Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Button type="submit" look="outline" disabled={isBusy}>Email me a sign-in link</Button>
          </>
        )}
      </form>
    </Screen>
  )
}

export function Join() {
  const { get } = useRoute()
  const enter = useEnter()
  // The code is after the "#" in a shared link, so it never reaches a server log.
  const [code, setCode] = useState(() => get('code') ?? decodeURIComponent(location.hash.slice(1)))
  const [invite, setInvite] = useState<{ kind: 'person' | 'phone'; name: string | null } | null>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [isBusy, setIsBusy] = useState(false)

  const check = async () => {
    setIsBusy(true)
    try {
      setInvite(await post('/api/invite', { code }))
    } catch (error) {
      toast((error as Error).message)
    }
    setIsBusy(false)
  }
  useEffect(() => {
    if (code) void check()
    // Only a code that came with the link is checked by itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const join = async () => {
    setIsBusy(true)
    const { error } = await authClient.passkey.addPasskey({
      name: invite?.kind === 'phone' ? `${invite.name}’s phone` : `${name.trim()}’s phone`,
      context: JSON.stringify({ code, ...(invite?.kind === 'person' && { name: name.trim(), email: email.trim() }) }),
      createSession: true,
    })
    setIsBusy(false)
    if (error) return toast(passkeyProblem(error))
    await enter('/')
  }

  return (
    <Screen isNarrow>
      <form className="flex flex-1 flex-col" onSubmit={(event) => {
        event.preventDefault()
        void (invite ? join() : check())
      }}>
        <div className={cn(PAGE, 'flex flex-col gap-6 px-5 pt-18 pb-6')}>
          <Title>{invite?.kind === 'phone' ? `Welcome back, ${invite.name}` : 'Join the household'}</Title>
          <Field label="Invite code">
            <Input value={code} required autoCapitalize="characters" autoComplete="one-time-code" spellCheck={false} readOnly={invite !== null} onChange={(e) => setCode(e.target.value)} />
          </Field>
          {invite?.kind === 'person' && (
            <>
              <Field label="Your name"><Input value={name} required maxLength={60} autoComplete="given-name" onChange={(e) => setName(e.target.value)} /></Field>
              <Field label="Email" hint="Only used if you get locked out."><Input type="email" required value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} /></Field>
            </>
          )}
        </div>
        <div className={cn(PAGE, 'mt-auto flex flex-col gap-3 px-5 pt-3.5 pb-[calc(env(safe-area-inset-bottom)+20px)]')}>
          {invite && <p className="text-center text-[15px] text-muted-foreground">Your phone will ask for your face, fingerprint or PIN.</p>}
          <Button type="submit" disabled={isBusy}>{!invite ? 'Continue' : invite.kind === 'phone' ? 'Set up this phone' : 'Join'}</Button>
        </div>
      </form>
    </Screen>
  )
}

/** After an emailed link, so the next sign-in does not need another email. */
export function Welcome() {
  const session = useSession()
  const enter = useEnter()
  const [isBusy, setIsBusy] = useState(false)
  if (!session.data) return null
  return (
    <Screen isNarrow>
      <div className={cn(PAGE, 'flex flex-col gap-6 px-5 pt-18 pb-6')}>
        <Title>You’re signed in</Title>
        <p className="text-muted-foreground">Set up your face, fingerprint or PIN so you can sign in without an email next time.</p>
        <Button disabled={isBusy} onClick={async () => {
          setIsBusy(true)
          const { error } = await authClient.passkey.addPasskey({ name: `${session.data.name}’s phone` })
          setIsBusy(false)
          if (error) return toast(passkeyProblem(error))
          await enter('/')
        }}>Set up this phone</Button>
        <Button look="outline" onClick={() => void enter('/')}>Not now</Button>
      </div>
    </Screen>
  )
}
