'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { queryClient } from './api'
import { savedMember } from './saved'
import { shoppingStore, type ShoppingState, type ShoppingStore } from './shopping-store'

let rev = 0
let openTripId: string | null = null
const listeners = new Set<() => void>()

/** The list on screen follows live changes through its own store. */
export function useList(store: ShoppingStore): ShoppingState {
  useEffect(() => {
    openTripId = store.tripId
    return () => void (openTripId = null)
  }, [store])
  return useSyncExternalStore(store.subscribe, store.getState)
}

export const useRev = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => rev)

function changed(next: number) {
  if (next === rev) return
  const isFirst = rev === 0
  rev = next
  for (const listener of listeners) listener()
  if (!isFirst) void queryClient.invalidateQueries()
  if (openTripId) void shoppingStore(openTripId).sync()
}

/** Keeps one connection open that says when anything in the household changes. */
export function useLive(isOn: boolean) {
  useEffect(() => {
    if (!isOn) return
    let source: EventSource | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      clearTimeout(timer)
      source?.close()
      source = new EventSource(`/api/live?member=${savedMember() ?? ''}`)
      source.onmessage = (event) => changed(Number(event.data))
      source.onerror = () => {
        // The browser tries again by itself unless the server refused, such as after signing out.
        if (source?.readyState !== EventSource.CLOSED) return
        void queryClient.invalidateQueries({ queryKey: ['session'] })
        timer = setTimeout(connect, 5_000)
      }
    }
    // Phones cut connections while the screen is off, often without saying so.
    const whenShown = () => {
      if (document.visibilityState === 'visible') connect()
    }
    connect()
    document.addEventListener('visibilitychange', whenShown)
    window.addEventListener('online', connect)
    return () => {
      clearTimeout(timer)
      source?.close()
      document.removeEventListener('visibilitychange', whenShown)
      window.removeEventListener('online', connect)
    }
  }, [isOn])
}
