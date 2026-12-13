/** How much of something. A missing number means nobody has said, so it is shown as missing and never guessed. */
export interface Amount {
  amount: number | null
  unit: string
}

const FRACTIONS: readonly [number, string][] = [
  [1 / 8, '⅛'],
  [1 / 4, '¼'],
  [1 / 3, '⅓'],
  [1 / 2, '½'],
  [2 / 3, '⅔'],
  [3 / 4, '¾'],
]
const GLYPHS = FRACTIONS.map(([, glyph]) => glyph).join('')

export const NUMBER_PATTERN = `(?:\\d+\\s*[${GLYPHS}]|[${GLYPHS}]|\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?)`

const UNIT_NAMES: Record<string, string> = {
  gram: 'g', grams: 'g', gr: 'g', kilogram: 'kg', kilograms: 'kg', kgs: 'kg',
  ml: 'mL', millilitre: 'mL', millilitres: 'mL', milliliter: 'mL', milliliters: 'mL',
  l: 'L', litre: 'L', litres: 'L', liter: 'L', liters: 'L',
  tablespoon: 'tbsp', tablespoons: 'tbsp', tbsps: 'tbsp', teaspoon: 'tsp', teaspoons: 'tsp', tsps: 'tsp',
  package: 'pack', packages: 'pack', pkg: 'pack', pkgs: 'pack', packs: 'pack',
  pound: 'lb', pounds: 'lb', lbs: 'lb', ounce: 'oz', ounces: 'oz',
}

const PLURALS: Record<string, string> = {
  cup: 'cups', clove: 'cloves', bunch: 'bunches', bag: 'bags', pack: 'packs', can: 'cans', bottle: 'bottles',
  slice: 'slices', piece: 'pieces', loaf: 'loaves', box: 'boxes', jar: 'jars', carton: 'cartons', wedge: 'wedges', dozen: 'dozen',
}
const SINGULARS = new Map(Object.entries(PLURALS).map(([one, many]) => [many, one]))

/** One spelling per unit, always singular, so "bunches" and "bunch" add up. */
export function normalUnit(unit: string): string {
  const text = unit.trim().replace(/\.$/, '')
  const lower = text.toLowerCase()
  return UNIT_NAMES[lower] ?? SINGULARS.get(lower) ?? (lower in PLURALS ? lower : text)
}

/** Whether a word is a unit this app knows, so "2 cups rice" and "2 carrots" are read differently. */
export function isUnit(word: string): boolean {
  const unit = normalUnit(word)
  return unit in PLURALS || Object.values(UNIT_NAMES).includes(unit)
}

export const unitLabel = (unit: string, amount: number | null): string =>
  amount !== null && amount > 1 ? (PLURALS[unit] ?? unit) : unit

export function parseNumber(text: string): number | null {
  const clean = text.trim()
  const glyph = new RegExp(`^(\\d+)?\\s*([${GLYPHS}])$`).exec(clean)
  if (glyph) return Number(glyph[1] ?? 0) + FRACTIONS.find(([, g]) => g === glyph[2])![0]
  const fraction = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(clean)
  if (fraction) return Number(fraction[3]) === 0 ? null : Number(fraction[1] ?? 0) + Number(fraction[2]) / Number(fraction[3])
  return /^\d+(\.\d+)?$/.test(clean) ? Number(clean) : null
}

/** Reads "300 g", "1 1/2 cups", "½ tbsp", "3" or "". Anything unclear is kept as the unit, with no number. */
export function parseAmount(text: string): Amount {
  const clean = text.trim()
  const match = new RegExp(`^(${NUMBER_PATTERN})\\s*(.*)$`).exec(clean)
  if (!match) return { amount: null, unit: clean }
  return { amount: parseNumber(match[1]!), unit: normalUnit(match[2]!) }
}

const isMetric = (unit: string) => ['g', 'kg', 'mL', 'L'].includes(unit)

/** Kitchen-friendly rounding: whole grams and millilitres, fractions for spoons and cups. */
export function formatNumber(value: number, unit = ''): string {
  if ((unit === 'g' || unit === 'mL') && value >= 10) return String(Math.round(value))
  const whole = Math.floor(value + 1e-9)
  const rest = value - whole
  if (rest < 0.02) return String(whole)
  if (rest > 0.98) return String(whole + 1)
  const fraction = isMetric(unit) ? undefined : FRACTIONS.find(([size]) => Math.abs(size - rest) < 0.02)
  if (fraction) return whole === 0 ? fraction[1] : `${whole}${fraction[1]}`
  return String(Number(value.toFixed(2)))
}

export function formatAmount({ amount, unit }: Amount): string {
  if (amount === null) return unit
  return [formatNumber(amount, unit), unitLabel(unit, amount)].filter(Boolean).join(' ')
}

const BASES: Record<string, [string, number]> = {
  g: ['g', 1], kg: ['g', 1000], mL: ['mL', 1], L: ['mL', 1000], tsp: ['mL', 5], tbsp: ['mL', 15], cup: ['mL', 250],
}

/** Adds amounts that can be added. Returns null when they cannot, such as 300 g and 2 cloves. */
export function addAmounts(a: Amount, b: Amount): Amount | null {
  if (a.amount === null || b.amount === null) return a.amount === b.amount && a.unit === b.unit ? a : null
  if (a.unit === b.unit) return { amount: a.amount + b.amount, unit: a.unit }
  const [x, y] = [BASES[a.unit], BASES[b.unit]]
  if (!x || !y || x[0] !== y[0]) return null
  const total = a.amount * x[1] + b.amount * y[1]
  return total >= 1000 ? { amount: total / 1000, unit: x[0] === 'g' ? 'kg' : 'L' } : { amount: total, unit: x[0] }
}

/** Bags, packs and loose items can be counted. Grams and litres cannot. */
export const isCountable = (unit: string): boolean => !(unit in BASES) && unit !== 'lb' && unit !== 'oz'
