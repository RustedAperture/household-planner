export type Level = 'in' | 'low' | 'out'

export interface Movement {
  kind: 'bought' | 'cooked' | 'counted' | 'level'
  amount: number
  level: Level | null
  at: number
}

export interface Stock {
  dinnersLeft: number | null
  level: Level | null
}

/** Food someone marked "use soon" stays marked until it runs out or more is bought. */
export function isStillUseSoon(movements: readonly Movement[], since: number, trackBy: 'dinners' | 'level'): boolean {
  return !movements.some((m) => {
    if (m.at <= since) return false
    const stock = replayStock(movements.filter((o) => o.at <= m.at))
    return m.kind === 'bought' || (trackBy === 'level' ? stock.level === 'out' : stock.dinnersLeft === 0)
  })
}

/**
 * Replays what happened in the order it happened. A tick that syncs late lands before the count or
 * the dinner that came after it, so it can never be added on top of them.
 */
export function replayStock(movements: readonly Movement[]): Stock {
  let dinnersLeft: number | null = null
  let level: Level | null = null
  for (const m of [...movements].sort((a, b) => a.at - b.at)) {
    if (m.kind === 'bought' && m.amount >= 0) {
      dinnersLeft = (dinnersLeft ?? 0) + m.amount
      level = 'in'
    }
    if (m.kind === 'cooked' && dinnersLeft !== null) dinnersLeft = Math.max(0, dinnersLeft - m.amount)
    if (m.kind === 'counted') dinnersLeft = m.amount
    if (m.kind === 'level') level = m.level
  }
  return { dinnersLeft, level }
}
