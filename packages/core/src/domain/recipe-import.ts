import { isUnit, NUMBER_PATTERN, parseNumber } from './amounts'
import { parseIngredient, parseSteps } from './ingredients'

const N = NUMBER_PATTERN
const RANGE = `\\s*(?:[-–—‐‑]|to|or)\\s*`

/** Italian and French spoon and clove words, as the units this app knows. */
const UNIT_WORDS: [RegExp, string][] = [
  [/\bc(?:\.|uill[eè]res?)\s*à\s*soupe(?!\p{L})/giu, 'tbsp'],
  // \b only knows ASCII letters, so it finds no word end after "é".
  [/\bc(?:\.|uill[eè]res?)\s*à\s*caf[eé](?!\p{L})/giu, 'tsp'],
  [/\bc\.\s*à\s*s\./gi, 'tbsp'],
  [/\bc\.\s*à\s*c\./gi, 'tsp'],
  [/\bcucchiai[o]?\b/gi, 'tbsp'],
  [/\bcucchiain[oi]\b/gi, 'tsp'],
  [/\bgousses?\b/gi, 'cloves'],
  [/\bspicchi[o]?\b/gi, 'cloves'],
]

/**
 * Brackets inside brackets become one level, "(chopped (finely))" as "(chopped, finely)", because recipe sites
 * wrap their notes in another pair. A ")" that closes nothing is dropped and a "(" left open is closed.
 */
function flattened(text: string): string {
  let depth = 0
  let out = ''
  for (const char of text) {
    if (char === '(') out += depth++ === 0 ? '(' : ', '
    else if (char === ')') {
      if (depth === 0) continue
      if (--depth === 0) out += ')'
    } else out += char
  }
  return depth > 0 ? `${out})` : out
}

/**
 * Reads one ingredient line from a recipe page or pasted text. Before the usual reading, it drops note
 * markers and prices, keeps the first number of a range, and reads Italian and French amounts. Only imports
 * use it, so the Notion import still reads "2–3 carrots" as having no amount.
 */
export function readIngredientLine(line: string) {
  const isToTaste = /\bq\.\s*b\b/i.test(line)
  let text = line
    .replace(/\(\s*\*?\s*(?:see|read|refer to)\s+(?:the\s+)?(?:foot)?notes?\s*\d*\s*\)/gi, '')
    .replace(/\(\s*\*?\s*(?:foot)?notes?\s*\d*\s*\)/gi, '')
    .replace(/\*+\s*(?:see|read|refer to)\s+(?:the\s+)?(?:foot)?notes?\s*\d*/gi, '')
    .replace(/,?\s*\$\d+(?:\.\d+)?/g, '')
    .replace(/\*+/g, '')
  text = flattened(text)
    .replace(/\(\s*,\s*/g, '(')
    .replace(/\s+([,)])/g, '$1')
    .replace(/\(\s*\)/g, '')
    .replace(/(\d),(\d{3})(?!\d)/g, '$1$2')
    .replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2')
    .replace(/(\d)\s+and\s+(\d+\/\d+)/g, '$1 $2')
    .replace(/\s*\bq\.\s*b\.?/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  for (const [word, unit] of UNIT_WORDS) text = text.replace(word, unit)

  text = text.replace(new RegExp(`^(${N})${RANGE}${N}`), '$1')
  text = text.replace(new RegExp(`^(${N}\\s*[A-Za-z]+\\.?)\\s*/\\s*${N}(?:${RANGE}${N})?\\s*[A-Za-z]+\\.?`), '$1')

  const trailing = new RegExp(`^(.*?\\S)\\s+(${N})\\s*([A-Za-z]+\\.?)?$`).exec(text)
  if (trailing && !isToTaste && !new RegExp(`^${N}`).test(text) && (!trailing[3] || isUnit(trailing[3]))) {
    text = `${trailing[2]} ${trailing[3] ?? ''} ${trailing[1]}`
  }

  // Units are known in lower case, so "1 Tbsp" would otherwise make "Tbsp" part of the food.
  text = text.replace(new RegExp(`^(${N}\\s*)([A-Za-z]+)`), (match, amount: string, word: string) => (!isUnit(word) && isUnit(word.toLowerCase()) ? amount + word.toLowerCase() : match))
  text = text.replace(new RegExp(`^(${N}\\s*([A-Za-z]+)\\.?)\\s+(?:de\\s+|di\\s+|d['’]\\s*)`), (match, amount: string, unit: string) => (isUnit(unit) ? `${amount} ` : match))
  return parseIngredient(text)
}

export interface ImportedRecipe {
  name: string
  servings: number | null
  ingredients: { food: string; amount: number | null; unit: string; isOptional: boolean }[]
  steps: string[]
  /** One "food: detail" line for each ingredient with extra words. */
  note: string
  source: string
  imageUrl: string | null
}

type Data = Record<string, unknown>

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)
const firstOf = (value: unknown): unknown => [value].flat()[0]

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Recipe data is often written as HTML, with tags and entities inside its strings. */
function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>|<\/p>|<\/li>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (entity, code: string) => {
      if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? entity
      const point = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity
    })
    .replace(/\s+/g, ' ')
    .trim()
}

const textOf = (value: unknown) => (typeof value === 'string' ? plainText(value) : typeof value === 'number' ? String(value) : '')

export function servingsOf(recipeYield: unknown): number | null {
  const found = new RegExp(N).exec(textOf(firstOf(recipeYield)))
  const servings = found ? parseNumber(found[0]) : null
  return servings !== null && servings >= 0.5 && servings <= 50 ? servings : null
}

export const siteName = (url: URL) => url.hostname.replace(/^www\./, '')

function findRecipe(value: unknown): Data | null {
  if (Array.isArray(value)) return value.map(findRecipe).find((found) => found !== null) ?? null
  if (!isData(value)) return null
  return [value['@type']].flat().includes('Recipe') ? value : (findRecipe(value['@graph']) ?? findRecipe(value.mainEntity))
}

function stepsOf(value: unknown): string[] {
  if (typeof value === 'string') return parseSteps(plainText(value))
  return [value].flat().flatMap((item): string[] => {
    if (typeof item === 'string') return [plainText(item)].filter(Boolean)
    if (!isData(item)) return []
    if (item.itemListElement !== undefined) {
      const [first, ...rest] = stepsOf(item.itemListElement)
      const name = textOf(item.name)
      return first === undefined ? [] : [name ? `${name}: ${first}` : first, ...rest]
    }
    return [textOf(item.text) || textOf(item.name)].filter(Boolean)
  })
}

function imageOf(value: unknown, pageUrl: URL): string | null {
  const first = firstOf(value)
  const address = isData(first) ? first.url : first
  if (typeof address !== 'string' || !URL.canParse(address, pageUrl)) return null
  return new URL(address, pageUrl).href
}

function siteNameTag(html: string): string {
  const tag = /<meta[^>]*property=["']og:site_name["'][^>]*>/i.exec(html)?.[0] ?? ''
  return plainText(/content=["']([^"']*)["']/i.exec(tag)?.[1] ?? '')
}

function readIngredients(lines: string[]): Pick<ImportedRecipe, 'ingredients' | 'note'> {
  // A line such as "For the sauce:" names a group of ingredients rather than being one.
  const read = lines.filter((line) => !line.endsWith(':')).map(readIngredientLine).filter((i) => i.food !== '')
  return {
    ingredients: read.map(({ food, amount, unit, isOptional }) => ({ food, amount, unit, isOptional })),
    note: read.filter((i) => i.detail !== '').map((i) => `${i.food}: ${i.detail}`).join('\n'),
  }
}

/** The page's schema.org Recipe, which recipe sites put in the page for search engines. Null when there is none. */
export function readRecipePage(html: string, pageUrl: URL): ImportedRecipe | null {
  for (const [, json] of html.matchAll(/<script[^>]*type=["']?application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown
    try {
      // Some publishers include literal line breaks in JSON-LD strings, which JSON forbids.
      data = JSON.parse(json!.replace(/[\r\n\t]+/g, ' '))
    } catch {
      continue
    }
    const recipe = findRecipe(data)
    if (!recipe) continue
    const publisher = firstOf(recipe.publisher)
    return {
      name: textOf(recipe.name),
      servings: servingsOf(recipe.recipeYield),
      ...readIngredients([recipe.recipeIngredient].flat().map(textOf).filter(Boolean)),
      steps: stepsOf(recipe.recipeInstructions),
      source: (isData(publisher) && textOf(publisher.name)) || siteNameTag(html) || siteName(pageUrl),
      imageUrl: imageOf(recipe.image, pageUrl),
    }
  }
  return null
}

const INGREDIENTS_HEADING = /^ingredients?:?$/i
const STEPS_HEADING = /^(?:method|instructions|directions|steps|preparation):?$/i
const BULLET = /^[-*•▢□]\s*/

/** Recipe text a person copied from a page. Headings split it when there are any; otherwise lines that start with an amount are ingredients. */
export function readRecipeText(text: string): ImportedRecipe {
  const lines = text.split(/\r?\n/).map((line) => line.replace(BULLET, '').trim()).filter(Boolean)
  const isAmountFirst = (line: string) => new RegExp(`^${N}`).test(line)
  const isHeading = (line: string) => INGREDIENTS_HEADING.test(line) || STEPS_HEADING.test(line)
  const hasName = lines[0] !== undefined && !isAmountFirst(lines[0]) && !isHeading(lines[0])
  const body = hasName ? lines.slice(1) : lines

  const ingredientLines: string[] = []
  const stepLines: string[] = []
  let heading: 'ingredients' | 'steps' | null = null
  for (const line of body) {
    if (INGREDIENTS_HEADING.test(line)) heading = 'ingredients'
    else if (STEPS_HEADING.test(line)) heading = 'steps'
    else if (heading === 'ingredients' || (heading === null && isAmountFirst(line))) ingredientLines.push(line)
    else stepLines.push(line)
  }
  return { name: hasName ? lines[0]! : '', servings: null, ...readIngredients(ingredientLines), steps: parseSteps(stepLines.join('\n')), source: '', imageUrl: null }
}
