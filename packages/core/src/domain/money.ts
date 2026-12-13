/** Money is always an integer number of cents. */
export type Cents = number

export function formatMoney(cents: Cents): string {
  const sign = cents < 0 ? '-' : ''
  const value = Math.abs(cents)
  const dollars = Math.floor(value / 100).toLocaleString('en-CA')
  return `${sign}$${dollars}.${String(value % 100).padStart(2, '0')}`
}

/** A difference, always with its sign: +$5.50 or −$1.00. */
export function formatSigned(cents: Cents): string {
  if (cents === 0) return formatMoney(0)
  return `${cents > 0 ? '+' : '−'}${formatMoney(Math.abs(cents))}`
}

/** Reads "$1,234.50", "12.5" or "12". Returns null for anything else, never a guess. */
export function parseMoney(text: string): Cents | null {
  const match = /^\s*(-)?\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{1,2}))?\s*$/.exec(text)
  if (!match || (match[2] === undefined && match[3] === undefined)) return null
  const dollars = Number((match[2] ?? '0').replaceAll(',', ''))
  const cents = Number((match[3] ?? '0').padEnd(2, '0'))
  return (match[1] ? -1 : 1) * (dollars * 100 + cents)
}

/**
 * Shares a total by weight so the parts add up to it exactly. Leftover cents go to the
 * largest remainders, earliest first. All-zero weights share equally.
 */
export function allocate(total: Cents, weights: readonly number[]): Cents[] {
  if (weights.length === 0) return []
  const sign = total < 0 ? -1 : 1
  const amount = Math.abs(total)
  const sum = weights.reduce((a, b) => a + b, 0)
  const exact = weights.map((w) => (sum === 0 ? amount / weights.length : (amount * w) / sum))
  const parts = exact.map(Math.floor)
  let left = amount - parts.reduce((a, b) => a + b, 0)
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index)
  for (const { index } of order) {
    if (left === 0) break
    parts[index]! += 1
    left -= 1
  }
  return parts.map((p) => (p === 0 ? 0 : p * sign))
}

/** Equal shares with the extra cents first: $10 over three is $3.34, $3.33 and $3.33. */
export function splitEqually(total: Cents, shares: number): Cents[] {
  return allocate(total, Array.from({ length: shares }, () => 1))
}
