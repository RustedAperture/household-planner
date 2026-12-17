'use client'

import { useEffect, useState } from 'react'
import { ApiError, call } from '@/client/api'
import { toast } from '@/client/toast'
import { Body, Screen, Top } from '@/components/parts'
import { Button } from '@/components/ui'

type Status = 'checking' | 'unsupported' | 'blocked' | 'off' | 'on'

const JSON_HEADERS = { 'content-type': 'application/json' }

const isSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

/** The push service wants its key as bytes, and the server sends it as URL-safe base64. */
function keyBytes(key: string) {
  const base64 = key.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(key.length / 4) * 4, '=')
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
}

const saveSubscription = (subscription: PushSubscription) => {
  const { endpoint, keys } = subscription.toJSON()
  return call('/api/push', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ endpoint, keys }) })
}

const subscriptionOf = async () => (await navigator.serviceWorker.ready).pushManager.getSubscription()

export function Notifications() {
  const [status, setStatus] = useState<Status>('checking')
  const [isBusy, setIsBusy] = useState(false)

  useEffect(() => {
    if (!isSupported()) return setStatus('unsupported')
    if (Notification.permission === 'denied') return setStatus('blocked')
    let isCurrent = true
    void navigator.serviceWorker
      .getRegistration()
      .then((registration) => (registration ? registration.pushManager.getSubscription() : undefined))
      .then(async (subscription) => {
        if (subscription === undefined) return isCurrent && setStatus('unsupported')
        if (!subscription) return isCurrent && setStatus('off')
        // Saved again so the screen says on only when the server knows this phone, under whoever is signed in now.
        const isSaved = await saveSubscription(subscription).then(() => true, () => false)
        if (isCurrent) setStatus(isSaved ? 'on' : 'off')
      })
      .catch(() => isCurrent && setStatus('unsupported'))
    return () => {
      isCurrent = false
    }
  }, [])

  const attempt = async (failure: string, run: () => Promise<void>) => {
    setIsBusy(true)
    try {
      await run()
    } catch (error) {
      toast(error instanceof ApiError ? error.message : failure)
    } finally {
      setIsBusy(false)
    }
  }

  const turnOn = () =>
    attempt('Notifications couldn’t be turned on on this phone.', async () => {
      // Asked first, straight from the tap: iPhone only shows the question for a tap.
      if ((await Notification.requestPermission()) !== 'granted') return setStatus(Notification.permission === 'denied' ? 'blocked' : 'off')
      const { publicKey } = await call('/api/push')
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) })
      try {
        await saveSubscription(subscription)
      } catch (error) {
        await subscription.unsubscribe().catch(() => false)
        throw error
      }
      setStatus('on')
    })

  const turnOff = () =>
    attempt('Notifications couldn’t be turned off on this phone.', async () => {
      const subscription = await subscriptionOf()
      if (!subscription) return setStatus('off')
      const { endpoint } = subscription
      await call('/api/push', { method: 'DELETE', headers: JSON_HEADERS, body: JSON.stringify({ endpoint }) })
      await subscription.unsubscribe()
      setStatus('off')
    })

  const sendTest = () =>
    attempt('The test couldn’t be sent.', async () => {
      const subscription = await subscriptionOf()
      if (!subscription) return setStatus('off')
      const { result } = await call('/api/push/test', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ endpoint: subscription.endpoint }) })
      if (result === 'sent') return toast('Test sent')
      if (result === 'gone') {
        await subscription.unsubscribe()
        setStatus('off')
      }
      toast(result === 'gone' ? 'This phone was signed out of notifications. Turn them on again.' : 'The test did not go through. Try again.')
    })

  return (
    <Screen>
      <Top title="Notifications" parent="/settings" />
      <Body className="gap-3.5">
        <p className="text-muted-foreground">Get a notification when a dinner needs prep ahead, like marinating overnight.</p>
        {status === 'unsupported' && <p>This phone can’t get notifications here. On iPhone, add the app to the Home Screen first.</p>}
        {status === 'blocked' && <p>Notifications are blocked for this app. Allow them in the phone’s settings.</p>}
        {status === 'off' && <Button disabled={isBusy} onClick={() => void turnOn()}>Turn on</Button>}
        {status === 'on' && (
          <>
            <Button disabled={isBusy} onClick={() => void sendTest()}>Send a test</Button>
            <Button look="outline" disabled={isBusy} onClick={() => void turnOff()}>Turn off</Button>
          </>
        )}
      </Body>
    </Screen>
  )
}
