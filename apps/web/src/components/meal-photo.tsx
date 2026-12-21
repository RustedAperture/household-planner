'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import { cn } from './ui'

// A diagonal cut encloses a triangle first, then a trapezoid as it crosses the short edge.
function cut(width: number, height: number, share: number): number {
  if (share > 0.5) return width + height - cut(width, height, 1 - share)
  const short = Math.min(width, height)
  const area = width * height * share
  return area < short * short / 2 ? Math.sqrt(2 * area) : area / short + short / 2
}

export function MealPhoto({ photoIds, className }: { photoIds: string[]; className?: string }) {
  const frame = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [missing, setMissing] = useState<string[]>([])
  useLayoutEffect(() => {
    const node = frame.current!
    const measure = () => setSize({ width: node.clientWidth, height: node.clientHeight })
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    measure()
    return () => observer.disconnect()
  }, [])
  const photos = photoIds.filter((id) => !missing.includes(id))
  const { width, height } = size
  // Scaling the height lets the 60° dividers reuse the equal-area calculation for 45°.
  const projectedHeight = height / Math.tan(60 * Math.PI / 180)
  return (
    <div ref={frame} aria-hidden className={cn('pointer-events-none overflow-hidden', className)}>
      {photos.map((id, i) => {
        const start = cut(width, projectedHeight, i / photos.length)
        const end = cut(width, projectedHeight, (i + 1) / photos.length)
        return <img key={i} src={`/api/photos/${id}`} alt="" className="absolute inset-0 size-full object-cover"
          onError={() => setMissing((ids) => [...ids, id])}
          style={photos.length > 1 && width && height ? {
            clipPath: `polygon(${start}px 0,${end}px 0,${end - projectedHeight}px 100%,${start - projectedHeight}px 100%)`,
            objectPosition: `${100 * (i + 0.5) / photos.length}% center`,
          } : undefined}
        />
      })}
    </div>
  )
}
