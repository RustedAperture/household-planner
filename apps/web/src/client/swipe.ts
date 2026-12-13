import { useEffect } from 'react'

/** The phone's own Back starts at the edge of the screen. */
const EDGE = 28

/** Runs when a finger moves clearly sideways across the page. Things that slide by themselves keep their own swipe. */
export function usePageSwipe(onSwipe: (by: 1 | -1) => void, isOn = true) {
  useEffect(() => {
    if (!isOn) return
    let start: { x: number; y: number } | null = null
    const down = (e: TouchEvent) => {
      const touch = e.touches[0]!
      const isOwn = (e.target as Element).closest('[data-slides], [role=dialog], input, textarea, select')
      const isAtEdge = touch.clientX < EDGE || touch.clientX > window.innerWidth - EDGE
      start = e.touches.length > 1 || isOwn || isAtEdge ? null : { x: touch.clientX, y: touch.clientY }
    }
    const up = (e: TouchEvent) => {
      if (!start) return
      const touch = e.changedTouches[0]!
      const x = touch.clientX - start.x
      const y = touch.clientY - start.y
      start = null
      if (Math.abs(x) > 70 && Math.abs(x) > Math.abs(y) * 2) onSwipe(x < 0 ? 1 : -1)
    }
    document.addEventListener('touchstart', down, { passive: true })
    document.addEventListener('touchend', up, { passive: true })
    return () => {
      document.removeEventListener('touchstart', down)
      document.removeEventListener('touchend', up)
    }
  }, [onSwipe, isOn])
}
