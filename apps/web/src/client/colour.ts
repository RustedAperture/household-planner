type Rgb = [number, number, number]

const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
const write = (rgb: Rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
const mix = (a: string, b: string, share: number) => write(parse(a).map((v, i) => v + (parse(b)[i]! - v) * share) as Rgb)

function brightness(hex: string): number {
  const [r, g, b] = parse(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** The WCAG contrast of two colours, from 1 to 21. Normal text needs 4.5. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [brightness(a), brightness(b)].sort((x, y) => y - x) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

/** Moves a colour towards black or white, only as far as it must go to be readable. */
function until(hex: string, towards: string, isReadable: (colour: string) => boolean): string {
  for (let share = 0; share < 1; share += 0.02) {
    const colour = mix(hex, towards, share)
    if (isReadable(colour)) return colour
  }
  return towards
}

/** "c2185b", "#C2185B" and "#c25" all work. Anything else is null. */
export function parseHex(text: string): string | null {
  const digits = text.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{6}$/.test(digits)) return `#${digits}`
  return /^[0-9a-f]{3}$/.test(digits) ? `#${[...digits].map((d) => d + d).join('')}` : null
}

const WHITE = '#ffffff'
const BLACK = '#000000'

/** Every shade the app needs from one colour a person picked. */
export function shadesOf(hex: string, page: { light: string; dark: string }) {
  const soft = { light: mix(hex, WHITE, 0.9), dark: mix(hex, '#101010', 0.82) }
  const fill = until(hex, BLACK, (c) => contrast(c, WHITE) >= 4.6)
  // Still dark enough for white text: the two limits leave room for each other.
  const darkFill = until(fill, WHITE, (c) => contrast(c, page.dark) >= 2.7)
  const link = until(hex, BLACK, (c) => contrast(c, page.light) >= 4.6 && contrast(c, soft.light) >= 4.6)
  return {
    light: { fill, soft: soft.light, onSoft: until(hex, BLACK, (c) => contrast(c, soft.light) >= 7), bar: mix(fill, WHITE, 0.55), link, linkHover: mix(link, BLACK, 0.25) },
    dark: { fill: darkFill, soft: soft.dark, onSoft: until(hex, WHITE, (c) => contrast(c, soft.dark) >= 9), bar: mix(darkFill, BLACK, 0.5), link: until(hex, WHITE, (c) => contrast(c, page.dark) >= 7 && contrast(c, soft.dark) >= 7), linkHover: WHITE },
  }
}
