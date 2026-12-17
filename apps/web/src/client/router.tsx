'use client'

import { usePathname, useSearchParams } from 'next/navigation'
import type { AnchorHTMLAttributes, MouseEvent } from 'react'

export function useRoute() {
  const path = usePathname()
  const params = useSearchParams()
  return { path, get: (name: string) => params.get(name) ?? undefined, search: params.toString() }
}

const depth = (): number => (history.state as { plannerDepth?: number } | null)?.plannerDepth ?? 0

const places = new Map<number, number>()
/** How far down this page was scrolled before, and a way to remember it, so Back returns to the same spot. */
export function pagePlace() {
  let at = depth()
  return {
    top: places.get(at) ?? 0,
    keep: (top: number) => void places.set(at, top),
    /** The address changed but the page stayed, as when an item opens over a list. Back may return to either one. */
    follow: (top: number) => {
      if (depth() === at) return
      at = depth()
      places.set(at, top)
    },
  }
}

/** Screens change without asking the server, so moving around works the same with no signal. */
export function go(href: string, options: { isReplacing?: boolean } = {}) {
  const next = depth() + (options.isReplacing ? 0 : 1)
  if (!href.startsWith('?')) {
    for (const at of [...places.keys()]) if (at >= next) places.delete(at)
  }
  if (options.isReplacing) history.replaceState({ plannerDepth: next }, '', href)
  else history.pushState({ plannerDepth: next }, '', href)
}

/** Goes back if the person came from inside the app, and to the parent screen if they opened a link. */
export function back(parent: string) {
  if (depth() > 0) history.back()
  else go(parent, { isReplacing: true })
}

/** Takes the last `count` screens out of history and lands on `href`, so Back cannot return to something just removed. */
export function leave(count: number, href: string) {
  const steps = Math.min(count, depth())
  const land = () => {
    // Opened from a link, the first screen left is one of those removed, so it is replaced.
    if (steps < count) go(href, { isReplacing: true })
    else if (location.pathname + location.search !== href) go(href)
  }
  if (steps === 0) return land()
  addEventListener('popstate', land, { once: true })
  history.go(-steps)
}

export function Link({ href, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
    event.preventDefault()
    go(href)
  }
  return <a href={href} onClick={follow} {...props} />
}
