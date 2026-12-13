'use client'

import type { LucideIcon } from 'lucide-react'
import { useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { cn } from './ui'

interface Action {
  label: string
  icon: LucideIcon
  className: string
  run: () => void
}

/** How far a row has to move before letting go does something. */
const FAR_ENOUGH = 88
const START = 10

/** A row that slides under a finger. Right and left each do one thing. A mouse uses the row's buttons instead. */
export function SwipeRow({ right, left, children }: { right: Action; left: Action; children: ReactNode }) {
  const start = useRef<{ id: number; x: number; y: number } | null>(null)
  const isSliding = useRef(false)
  const [offset, setOffset] = useState(0)
  const side = offset > 0 ? right : left
  const isReady = Math.abs(offset) >= FAR_ENOUGH

  const end = (event: PointerEvent, isCancelled = false) => {
    if (event.pointerId !== start.current?.id) return
    start.current = null
    setOffset(0)
    if (!isCancelled && isSliding.current && isReady) side.run()
  }
  return (
    <div className="relative overflow-hidden">
      {offset !== 0 && (
        <div aria-hidden className={cn('absolute inset-0 flex items-center gap-2 px-4 text-[15px] font-semibold', offset < 0 && 'justify-end', isReady ? side.className : 'bg-track text-muted-foreground')}>
          <side.icon size={20} />{side.label}
        </div>
      )}
      <div
        data-slides
        className={cn('relative touch-pan-y bg-card px-4', offset === 0 && 'transition-transform duration-150')}
        style={offset === 0 ? undefined : { transform: `translateX(${offset}px)` }}
        onPointerDown={(e) => {
          isSliding.current = false
          start.current = e.pointerType === 'mouse' ? null : { id: e.pointerId, x: e.clientX, y: e.clientY }
        }}
        onPointerMove={(e) => {
          if (e.pointerId !== start.current?.id) return
          const [x, y] = [e.clientX - start.current.x, e.clientY - start.current.y]
          if (!isSliding.current && (Math.abs(x) < START || Math.abs(x) < Math.abs(y))) return
          if (!isSliding.current) e.currentTarget.setPointerCapture(e.pointerId)
          isSliding.current = true
          setOffset(x)
        }}
        onPointerUp={(e) => end(e)}
        onPointerCancel={(e) => end(e, true)}
        onClickCapture={(e) => {
          if (!isSliding.current) return
          // Letting go of a slide must not also open or tick the row.
          e.preventDefault()
          e.stopPropagation()
          isSliding.current = false
        }}
      >
        {children}
      </div>
    </div>
  )
}
