'use client'

import { usePathname, useSearchParams } from 'next/navigation'
import type { AnchorHTMLAttributes, MouseEvent } from 'react'

export function useRoute() {
  const path = usePathname()
  const params = useSearchParams()
  return { path, get: (name: string) => params.get(name) ?? undefined, search: params.toString() }
}

const depth = (): number => (history.state as { plannerDepth?: number } | null)?.plannerDepth ?? 0

/** Screens change without asking the server, so moving around works the same with no signal. */
export function go(href: string, options: { isReplacing?: boolean } = {}) {
  if (options.isReplacing) history.replaceState({ plannerDepth: depth() }, '', href)
  else history.pushState({ plannerDepth: depth() + 1 }, '', href)
  if (!href.startsWith('?')) window.scrollTo(0, 0)
}

/** Goes back if the person came from inside the app, and to the parent screen if they opened a link. */
export function back(parent: string) {
  if (depth() > 0) history.back()
  else go(parent, { isReplacing: true })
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
