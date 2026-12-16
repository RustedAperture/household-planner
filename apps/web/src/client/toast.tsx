'use client'

import { AnimatePresence, useIsPresent } from 'motion/react'
import * as m from 'motion/react-m'
import { useSyncExternalStore } from 'react'
import { FAST } from './motion'

interface Toast {
  text: string
  action?: { label: string; run: () => void }
}

const SHOWN_MS = 6_000
let current: Toast | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function show(next: Toast | null) {
  current = next
  for (const listener of listeners) listener()
}

/** One short message at a time, at the bottom of the screen. */
export function toast(text: string, action?: Toast['action']) {
  clearTimeout(timer)
  show({ text, action })
  timer = setTimeout(() => show(null), SHOWN_MS)
}

export function Toasts() {
  const shown = useSyncExternalStore((listener) => (listeners.add(listener), () => listeners.delete(listener)), () => current)
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-[env(safe-area-inset-right)] bottom-(--keyboard) left-[calc(var(--side)+env(safe-area-inset-left))] z-50 mx-auto max-w-lg px-4 pb-[calc(env(safe-area-inset-bottom)+96px)] band-bare:pb-[max(12px,calc(env(safe-area-inset-bottom)-10px))]">
      <AnimatePresence>
        {shown && <ToastCard key="toast" shown={shown} />}
      </AnimatePresence>
    </div>
  )
}

/** While it leaves it can't be tapped, so its action can't run twice. */
function ToastCard({ shown }: { shown: Toast }) {
  const isPresent = useIsPresent()
  return (
    <m.div role="status" inert={!isPresent} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: FAST }} className="pointer-events-auto flex min-h-14 items-center gap-2 rounded-xl bg-toast py-1.5 pr-1.5 pl-4 text-[15px] font-medium text-white shadow-[0_8px_24px_rgba(0,0,0,.22)]">
      <span className="flex-1">{shown.text}</span>
      {shown.action && (
        <button
          type="button"
          className="h-11 rounded-lg bg-toast-button px-4 font-semibold"
          onClick={() => {
            const { run } = shown.action!
            clearTimeout(timer)
            show(null)
            run()
          }}
        >
          {shown.action.label}
        </button>
      )}
    </m.div>
  )
}
