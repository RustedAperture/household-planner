'use client'

import { GripVertical } from 'lucide-react'
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import { cn } from './ui'

/** How close to the edge of the page a finger starts to scroll it. The bar with Save covers part of the bottom. */
const EDGE = { top: 70, bottom: 130 }
const SCROLL = 7

interface Drag {
  from: number
  by: number
  rows: { top: number; bottom: number }[]
}

/** Puts the item at `from` in another place. */
export const moved = <T,>(items: readonly T[], from: number, to: number): T[] => items.toSpliced(from, 1).toSpliced(to, 0, items[from]!)

/**
 * Lets the rows of a list be dragged by a handle, or moved with the arrow keys. The list may hold nothing
 * but its rows, and they can differ in height.
 */
export function useReorder<List extends HTMLElement>(count: number, onMove: (from: number, to: number) => void) {
  const list = useRef<List>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const finger = useRef({ y: 0, startY: 0, startScroll: 0, least: 0, most: 0 })
  const isDragging = drag !== null

  const frame = () => list.current!.closest('[data-frame]')!
  const follow = () => {
    const { y, startY, startScroll, least, most } = finger.current
    const by = Math.min(most, Math.max(least, y - startY + frame().scrollTop - startScroll))
    setDrag((d) => (d && d.by !== by ? { ...d, by } : d))
    return by
  }
  useEffect(() => {
    if (!isDragging) return
    let next = requestAnimationFrame(function scroll() {
      const { top, bottom } = frame().getBoundingClientRect()
      const { y, startY, least, most } = finger.current
      const by = follow()
      if (y < top + EDGE.top && y < startY && by > least) frame().scrollTop -= SCROLL
      if (y > bottom - EDGE.bottom && y > startY && by < most) frame().scrollTop += SCROLL
      next = requestAnimationFrame(scroll)
    })
    return () => cancelAnimationFrame(next)
  }, [isDragging])

  let to = drag?.from ?? 0
  if (drag) {
    const { top, bottom } = drag.rows[drag.from]!
    drag.rows.forEach((row, i) => {
      const middle = (row.top + row.bottom) / 2
      if (i > drag.from && bottom + drag.by > middle) to = i
      if (i < drag.from && top + drag.by < middle) to = Math.min(to, i)
    })
  }
  // The rows only look moved until the finger lifts. Moving the one under a finger in the page itself would end the drag.
  const shift = (i: number) => {
    if (!drag) return 0
    if (i === drag.from) return drag.by
    const { top, bottom } = drag.rows[drag.from]!
    const gap = drag.rows[1] ? drag.rows[1].top - drag.rows[0]!.bottom : 0
    if (i > drag.from && i <= to) return top - bottom - gap
    return i < drag.from && i >= to ? bottom - top + gap : 0
  }

  return {
    list,
    row: (i: number): { style: CSSProperties; className?: string } => ({
      style: { transform: drag ? `translateY(${shift(i)}px)` : undefined },
      className: drag ? (i === drag.from ? 'relative z-10 rounded-[14px] bg-background shadow-lg ring-2 ring-link' : 'transition-transform') : undefined,
    }),
    grip: (i: number): ButtonHTMLAttributes<HTMLButtonElement> => ({
      onPointerDown(e) {
        e.currentTarget.setPointerCapture(e.pointerId)
        const rows = [...list.current!.children].map((row) => row.getBoundingClientRect()).map(({ top, bottom }) => ({ top, bottom }))
        finger.current = { y: e.clientY, startY: e.clientY, startScroll: frame().scrollTop, least: rows[0]!.top - rows[i]!.top, most: rows.at(-1)!.bottom - rows[i]!.bottom }
        setDrag({ from: i, by: 0, rows })
      },
      onPointerMove(e) {
        finger.current.y = e.clientY
        if (drag) follow()
      },
      onPointerUp() {
        setDrag(null)
        if (drag && to !== drag.from) onMove(drag.from, to)
      },
      onPointerCancel: () => setDrag(null),
      onKeyDown(e) {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
        e.preventDefault()
        const place = Math.min(count - 1, Math.max(0, i + (e.key === 'ArrowUp' ? -1 : 1)))
        flushSync(() => onMove(i, place))
        list.current!.children[place]!.querySelector<HTMLElement>('[data-grip]')!.focus()
      },
    }),
  }
}

export const Grip = ({ label, className, ...props }: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" data-grip aria-label={label} className={cn('flex shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground select-none', className)} {...props}><GripVertical aria-hidden size={20} /></button>
)
