/// <reference lib="webworker" />
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist'
import { Serwist } from 'serwist'

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined
  }
}
declare const self: ServiceWorkerGlobalScope

// Only pages, scripts and fonts are saved here. Household data is saved by the shopping list itself,
// so signing out or being removed can clear it.
const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  precacheOptions: { cleanupOutdatedCaches: true, ignoreURLParametersMatching: [/.*/] },
  skipWaiting: false,
  clientsClaim: true,
  navigationPreload: false,
})

serwist.addEventListeners()

interface PushMessage {
  title: string
  body: string
  url: string
}

self.addEventListener('push', (event) => {
  if (!event.data) return
  const { title, body, url } = event.data.json() as PushMessage
  event.waitUntil(self.registration.showNotification(title, { body, data: { url }, icon: '/icon-192.png' }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const { url } = event.notification.data as { url: string }
  event.waitUntil(
    // Without includeUncontrolled only windows this worker controls are listed, and navigate() rejects on any other.
    self.clients.matchAll({ type: 'window' }).then(async (windows) => {
      try {
        const open = windows[0]
        if (!open) throw new Error('no controlled window')
        await open.focus()
        await open.navigate(url)
      } catch {
        await self.clients.openWindow(url)
      }
    }),
  )
})
