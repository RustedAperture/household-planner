'use client'

import { domMax, LazyMotion, MotionConfig } from 'motion/react'
import type { ReactNode } from 'react'

export const EASE = [0.2, 0.8, 0.2, 1] as const
/** Seconds. Small things, most things, and a highlight sliding between tabs. */
export const FAST = 0.15
export const NORMAL = 0.22
export const SLIDE = 0.28

/** Every animation in the app runs inside this. Reduce Motion keeps fades and drops slides and size changes. */
export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion="user" transition={{ duration: NORMAL, ease: EASE }}>
        {children}
      </MotionConfig>
    </LazyMotion>
  )
}
