'use client'

import { QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react'
import { SideNav, Waiting } from '@/components/parts'
import { ApiError, fetchRead, queryClient, useSession } from './api'
import { watchBand } from './band'
import { watchKeyboard } from './keyboard'
import { useLive, useRev } from './live'
import { MotionProvider } from './motion'
import type { Path } from './paths'
import { go, useRoute } from './router'
import { savedMember, savedTripIds } from './saved'
import { sendAllWaiting, shoppingStore } from './shopping-store'
import { toast, Toasts } from './toast'
import { ShoppingList } from '@/screens/shopping-list'
import { Home } from '@/screens/home'

const from = <M extends Record<string, unknown>>(load: () => Promise<M>, name: keyof M) => lazy(() => load().then((m) => ({ default: m[name] as ComponentType })))

const SCREENS: Record<Path, ComponentType> = {
  '/': Home,
  '/trip': ShoppingList,
  '/pick': from(() => import('@/screens/dinners'), 'PickDinner'),
  '/dinners': from(() => import('@/screens/dinners'), 'Food'),
  '/dinners/new': from(() => import('@/screens/dinner-forms'), 'NewDinner'),
  '/dinner': from(() => import('@/screens/dinner'), 'Dinner'),
  '/dinner/edit': from(() => import('@/screens/dinner-forms'), 'EditDinner'),
  '/breakfast': from(() => import('@/screens/breakfast'), 'Breakfast'),
  '/breakfast/edit': from(() => import('@/screens/breakfast'), 'EditBreakfast'),
  '/recipe': from(() => import('@/screens/recipe'), 'Recipe'),
  '/recipe/edit': from(() => import('@/screens/dinner-forms'), 'EditRecipe'),
  '/recipes/new': from(() => import('@/screens/dinner-forms'), 'NewRecipe'),
  '/rate': from(() => import('@/screens/dinner'), 'RateDinner'),
  '/pantry': from(() => import('@/screens/pantry'), 'Pantry'),
  '/trips': from(() => import('@/screens/trips'), 'Trips'),
  '/trips/new': from(() => import('@/screens/trips'), 'NewTrip'),
  '/trips/plan': from(() => import('@/screens/plan-trip'), 'PlanTrip'),
  '/receipts': from(() => import('@/screens/receipts'), 'Receipts'),
  '/receipt': from(() => import('@/screens/receipts'), 'ReviewReceipt'),
  '/receipt/edit': from(() => import('@/screens/receipt-form'), 'EditReceipt'),
  '/summary': from(() => import('@/screens/summary'), 'Summary'),
  '/budget': from(() => import('@/screens/budget'), 'Budget'),
  '/budget/settle': from(() => import('@/screens/budget-plan'), 'SettleUp'),
  '/budget/setup': from(() => import('@/screens/budget-plan'), 'SetUpMonth'),
  '/settings': from(() => import('@/screens/settings'), 'Settings'),
  '/settings/budgets': from(() => import('@/screens/settings'), 'Budgets'),
  '/settings/cards': from(() => import('@/screens/settings'), 'Cards'),
  '/settings/items': from(() => import('@/screens/settings-shopping'), 'PreferredItems'),
  '/settings/stores': from(() => import('@/screens/settings-shopping'), 'PreferredStores'),
  '/settings/departments': from(() => import('@/screens/settings-shopping'), 'Departments'),
  '/settings/weekly': from(() => import('@/screens/settings-shopping'), 'WeeklyPlan'),
  '/settings/household': from(() => import('@/screens/household'), 'Household'),
  '/settings/invite': from(() => import('@/screens/household'), 'Invite'),
  '/settings/phone': from(() => import('@/screens/household'), 'NewPhone'),
  '/settings/agent': from(() => import('@/screens/agent'), 'Agent'),
  '/settings/appearance': from(() => import('@/screens/settings'), 'Appearance'),
  '/settings/notifications': from(() => import('@/screens/notifications'), 'Notifications'),
  '/join': from(() => import('@/screens/sign-in'), 'Join'),
  '/sign-in': from(() => import('@/screens/sign-in'), 'SignIn'),
  '/welcome': from(() => import('@/screens/sign-in'), 'Welcome'),
  '/consent': from(() => import('@/screens/agent'), 'Consent'),
}

const SIGNED_OUT: readonly string[] = ['/join', '/sign-in']
/** One question to answer, with no menu beside it. */
const ALONE: readonly string[] = ['/welcome', '/consent']

/** A screen's address without its open tab: picking a tab keeps the screen, so a dinner's timers keep running. */
function withoutTab(search: string) {
  const params = new URLSearchParams(search)
  params.delete('tab')
  return params.toString()
}

export function App() {
  useEffect(watchKeyboard, [])
  useEffect(watchBand, [])
  return (
    <QueryClientProvider client={queryClient}>
      <MotionProvider>
        <Frame />
        <Toasts />
      </MotionProvider>
    </QueryClientProvider>
  )
}

function Frame() {
  const { path, search } = useRoute()
  useNewVersion()
  const CurrentScreen = SCREENS[path as Path]
  if (!CurrentScreen) return <Waiting error={new Error('There is nothing here.')} />
  const screen = <Suspense fallback={null}><CurrentScreen key={path === '/trip' || path === '/' ? path : `${path}?${withoutTab(search)}`} /></Suspense>
  return SIGNED_OUT.includes(path) ? screen : <SignedIn path={path} search={search}>{screen}</SignedIn>
}

function SignedIn({ path, search, children }: { path: string; search: string; children: React.ReactNode }) {
  const session = useSession()
  const isSignedOut = session.error instanceof ApiError && session.error.status === 401
  // A list on this phone stays open when the login expires, so nobody loses it in the middle of a store.
  const isKeepingList = path === '/trip' && savedMember() !== null
  useEffect(() => {
    if (isSignedOut && !isKeepingList) go(`/sign-in?next=${encodeURIComponent(path + (search && `?${search}`))}`, { isReplacing: true })
  }, [isSignedOut, isKeepingList, path, search])

  useLive(session.isSuccess)
  useKeepListSaved(session.isSuccess)
  if (session.isPending && !savedMember()) return null
  if (isSignedOut && !isKeepingList) return null
  return <>{!ALONE.includes(path) && <SideNav path={path} />}{children}</>
}

/**
 * Sends what is waiting on any list, and saves the next open list on this phone before anyone gets to
 * the store, even if they never opened it.
 */
function useKeepListSaved(isOn: boolean) {
  const rev = useRev()
  useEffect(() => {
    if (!isOn) return
    let timer: ReturnType<typeof setTimeout>
    let isStopped = false
    const run = async () => {
      clearTimeout(timer)
      // Photos can take minutes, and the list must not wait for them.
      const sending = sendAllWaiting()
      const [trips, saved] = await Promise.all([fetchRead('trips').catch(() => null), savedTripIds()])
      const lists = trips?.open.filter((t, i) => i === 0 || saved.has(t.id)) ?? []
      await Promise.all(lists.map((t) => shoppingStore(t.id).sync()))
      if (!(await sending) && !isStopped) timer = setTimeout(run, 15_000)
    }
    timer = setTimeout(run, 1_500)
    window.addEventListener('online', run)
    return () => {
      isStopped = true
      clearTimeout(timer)
      window.removeEventListener('online', run)
    }
  }, [isOn, rev])
}

/** Saves the app itself on the phone, and offers a new version instead of changing screens under someone. */
function useNewVersion() {
  const [isStarted] = useState(() => ({ current: false }))
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator) || isStarted.current) return
    isStarted.current = true
    const hadWorker = navigator.serviceWorker.controller !== null
    const offer = (worker: ServiceWorker | null) => {
      if (worker && navigator.serviceWorker.controller) toast('A new version is ready', { label: 'Update', run: () => worker.postMessage({ type: 'SKIP_WAITING' }) })
    }
    navigator.serviceWorker.addEventListener('controllerchange', () => hadWorker && location.reload())
    void navigator.serviceWorker.register('/serwist/sw.js', { scope: '/', updateViaCache: 'none' }).then((registration) => {
      offer(registration.waiting)
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing
        worker?.addEventListener('statechange', () => worker.state === 'installed' && offer(worker))
      })
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void registration.update().catch(() => {}))
    })
  }, [isStarted])
}
