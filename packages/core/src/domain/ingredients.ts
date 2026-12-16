import { type Amount, isUnit, normalUnit, NUMBER_PATTERN, parseNumber } from './amounts'

/** Reads the amount at the start of "2 packages; check freezer". What is left over is returned, never dropped. */
export function parseQuantity(text: string): Amount & { rest: string } {
  const match = new RegExp(`^(${NUMBER_PATTERN})(?![–-]\\d)\\s*(.*)$`, 's').exec(text.trim())
  if (!match) return { amount: null, unit: '', rest: text.trim() }
  const [, word = '', after = ''] = /^([A-Za-z]+)\b\s*(.*)$/s.exec(match[2]!) ?? []
  const isKnown = word !== '' && isUnit(word)
  return { amount: parseNumber(match[1]!), unit: isKnown ? normalUnit(word) : '', rest: (isKnown ? after : match[2]!).replace(/^[;,.]\s*/, '').trim() }
}

const PREPARED = /^(?:each|of|sliced|grated|chopped|minced|diced|shredded|crushed|peeled)\s+/i

/** "300 g sliced mushrooms" is 300 g of mushrooms. Extra words such as "(or stock)" go to `detail`. */
export function parseIngredient(line: string): { food: string; amount: number | null; unit: string; isOptional: boolean; detail: string } {
  const { amount, unit, rest } = parseQuantity(line.trim().replace(/\.$/, ''))
  const details = [...rest.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]!)
  const [name = '', ...after] = rest.replace(/\([^)]*\)/g, ' ').split(/,(?!\d)/)
  const isOptional = /\boptional\b/i.test(rest)
  let food = name.replace(/\boptional\b:?/gi, ' ').replace(/\s+/g, ' ').trim()
  while (PREPARED.test(food)) food = food.replace(PREPARED, '')
  const isClove = unit === '' && amount !== null && / cloves?$/i.test(food)
  return {
    food: isClove ? food.replace(/ cloves?$/i, '') : food,
    amount,
    unit: isClove ? 'clove' : unit,
    isOptional,
    detail: [...details, ...after.map((a) => a.trim())].filter((d) => d !== '' && d.toLowerCase() !== 'optional').join(', '),
  }
}

export const listItems = (text: string) => text.split('\n').flatMap((line) => /^\s*(?:[-*]|\d+[.)])\s+(.*)$/.exec(line)?.[1] ?? [])

/** Numbered or bulleted steps stay as they are. A plain paragraph becomes one step for each sentence. */
export function parseSteps(text: string): string[] {
  const items = listItems(text)
  return (items.length > 0 ? items : text.split(/\n+|(?<=[.!?])\s+(?=[A-Z])/)).map((s) => s.trim()).filter(Boolean)
}
