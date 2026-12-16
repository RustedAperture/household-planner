import { isUnit, NUMBER_PATTERN } from './amounts'
import { parseIngredient } from './ingredients'

const N = NUMBER_PATTERN
const RANGE = `\\s*(?:[-–—‐‑]|to|or)\\s*`

/** Italian and French spoon and clove words, as the units this app knows. */
const UNIT_WORDS: [RegExp, string][] = [
  [/\bc(?:\.|uill[eè]res?)\s*à\s*soupe\b/gi, 'tbsp'],
  [/\bc(?:\.|uill[eè]res?)\s*à\s*caf[eé]\b/gi, 'tsp'],
  [/\bcucchiai[o]?\b/gi, 'tbsp'],
  [/\bcucchiain[oi]\b/gi, 'tsp'],
  [/\bgousses?\b/gi, 'cloves'],
  [/\bspicchi[o]?\b/gi, 'cloves'],
]

/** Drops a ")" that closes nothing and closes a "(" left open, which recipe sites leave after nesting notes. */
function balanced(text: string): string {
  let depth = 0
  let out = ''
  for (const char of text) {
    if (char === ')' && depth === 0) continue
    if (char === '(') depth++
    if (char === ')') depth--
    out += char
  }
  return out + ')'.repeat(depth)
}

/**
 * Reads one ingredient line from a recipe page or pasted text. Before the usual reading, it drops note
 * markers, keeps the first number of a range, and reads Italian and French amounts. Only imports use it,
 * so the Notion import still reads "2–3 carrots" as having no amount.
 */
export function readIngredientLine(line: string) {
  let text = line
    .replace(/\(\s*\*?\s*(?:see|read)\s+notes?\s*\)/gi, '')
    .replace(/\(\s*\*?\s*(?:foot)?notes?\s*\d*\s*\)/gi, '')
    .replace(/\*+/g, '')
    .replace(/\(\(/g, '(')
    .replace(/\)\)/g, ')')
    .replace(/\(\s*,\s*/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\(\s*\)/g, '')
    .replace(/(\d),(\d{3})(?!\d)/g, '$1$2')
    .replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2')
    .replace(/\s*\bq\.\s*b\.?/gi, '')
  text = balanced(text).replace(/\s+/g, ' ').trim()
  for (const [word, unit] of UNIT_WORDS) text = text.replace(word, unit)

  text = text.replace(new RegExp(`^(${N})${RANGE}${N}`), '$1')
  text = text.replace(new RegExp(`^(${N}\\s*[A-Za-z]+\\.?)\\s*/\\s*${N}(?:${RANGE}${N})?\\s*[A-Za-z]+\\.?`), '$1')

  const trailing = new RegExp(`^(.*?\\S)\\s+(${N})\\s*([A-Za-z]+\\.?)?$`).exec(text)
  if (trailing && !new RegExp(`^${N}`).test(text) && (!trailing[3] || isUnit(trailing[3]))) {
    text = `${trailing[2]} ${trailing[3] ?? ''} ${trailing[1]}`
  }

  text = text.replace(new RegExp(`^(${N}\\s*([A-Za-z]+)\\.?)\\s+(?:de\\s+|di\\s+|d['’]\\s*)`), (match, amount: string, unit: string) => (isUnit(unit) ? `${amount} ` : match))
  return parseIngredient(text)
}
