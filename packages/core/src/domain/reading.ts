import { daysBetween, isDay, type Day } from './dates'
import { foodWords } from './food'
import { splitEqually, type Cents } from './money'
import type { LineMoney } from './receipts'

export interface PrintedLine {
  /** What the receipt says, without its product number and the letters that say how it is taxed. */
  rawText: string
  count: number
  amount: number | null
  unit: string
  weightGrams: number | null
  unitPriceCents: Cents | null
  cents: Cents
  isTaxed: boolean
}

export interface PrintedReceipt {
  /** The rows above the first item. Only used to find the store, never saved. */
  headings: string[]
  boughtOn: Day | null
  subtotalCents: Cents | null
  taxCents: Cents
  discountCents: Cents
  totalCents: Cents | null
  lines: PrintedLine[]
}

/** A price at the end of a row, with the letters or the star some stores print after it. */
const PRICE = /(-)?\s?\$?\s?(-)?(\d{1,3},\d{3}|\d{1,5})\s?[.,]\s?(\d{2})\s?(-)?\s?([A-Z]{1,2}|\*)?$/
const SINGLE_ITEM_WITH_TAX_CODE = /^\d\s+(.+?)\s+\d{9}\s+1\s+(\$?\d+[.,]\d{2})\s+1$/
const PRODUCT_NUMBER = /^\W*(?:\((\d+)\)\s?)?\d[\d-]{3,}\s+/
/** The letters before a price. H is taxed. The others say which points or returns apply. */
const CODE = /\s+\d?(H?MRJ|H?RQ)$/
const DEPARTMENT = /^\d{2}\s?-\s?(?!PA?C?K\b)[A-Z]/
const NOT_AN_ITEM = /^\W*(saving|(?:you )?saved|you save\b|points|regular price|rounding|number of|description|quantity|item no|account)|return ?am|\ba?mount\b|stamp earn|items?\(s\)|items? sold/i
/** Only at the start, because "BIRTHDAY CARD" is something to buy. */
const PAYMENT = /^\W*(?:(?:total|paid|your|tender)\s)?(payment|balance(?=\W*$)|mcard|m\/c|visa|master ?card|amex|debit|interac|credit|cash|change|tend(?:er(?:ed)?)?(?=\W*$)|card|auth)\b/i
/** A card number, whole or partly covered. Product numbers have at most 14 digits, and the digits of a price after one don't count. */
const CARD_NUMBER = /(?:[\d*][ -]?){14,18}[\d*](?!\d*[.,]\d{2})|(?:\*{2,}|[Xx]{4,})[ -]?\d{4}(?!\d*[.,]\d)/g
/** The number a store pays its taxes under. Its row starts like a tax row. */
const TAX_NUMBER = /(?:\d[ -]?){9}/
const DISCOUNT = /multiple ?buy|set ?price|\bbogo\b|discount|coupon|rebate/i
const TAX = /^(?:ON|BC)?[HGPT]?(HST|GST|PST|QST|TAX|SALESTAX|GSTHST|HSTGST)(ON|BC)?$/
const TAX_TOTAL = /^(TAXTOTAL|TOTALTAX(ES)?)$/
const DETAIL = /@|^\W*\d+[.,]\d+\s?kg\b|^\W*\d+\s?kg\W*$|^\W*(?:net|wt|weight)\W*\d|^\W*\$\s?\d|^qty/i
/** Words on a coupon that don't say which item it is for. */
const ANY_COUPON = /^(member|store|club|loyalty|instant|\d+)$/
const BY_COUNT = /(\d+)\s?(?:ea)?\s?@\s?\$?\s?(\d+)[.,](\d{2})/i
/** "4 @ 4/$6.00" is four, at four for $6.00. */
const BY_GROUP = /(\d+)\s?@\s?\$?\s?(\d+)\s?\/\s?\$?\s?(\d+)[.,](\d{2})/
const BY_WEIGHT = /(\d+[.,]\d+)\s?kg\s?(?:net)?\s?@\s?\$?\s?(\d+)[.,](\d{2})\s?\/\s?kg/i
/** What one tax or two together come to in a Canadian province, in percent. */
const TAX_RATES = [5, 11, 12, 13, 14, 14.975, 15]

const isLabel = { subtotal: (tight: string) => /^\W*(SUB-?TOTAL|TOTAL\W*(EXCL|BEF[O0]RE|FOR[\dO]+ITEM))/.test(tight), total: (tight: string) => /^\W*((GRAND)?TOTAL(DUE|AMOUNT|CAD|\W|\d|$)|(BALANCE|AMOUNT)DUE)/.test(tight) && !/DISCOUNT|NUMBER|SAVING|ITEM|TENDER/.test(tight) }

interface Item extends PrintedLine {
  isMarked: boolean
}

/**
 * Turns the reader's text into a receipt. Some stores print prices with the discount already off, so
 * the text is read both ways and the one that adds up is right. Null when nothing has a price.
 */
export function readPrinted(text: string, seenOn: Day): PrintedReceipt | null {
  const rows = text.split('\n').map((r) => r.replace(CARD_NUMBER, ' ').trim().replace(/(?<=[\d.])[oO](?=[\d.]|$)/g, '0')).filter(Boolean)
  const readings = [true, false].map((isOffTaken) => readRows(rows, isOffTaken))
  const best = readings.find(isAddingUp) ?? readings[0]!
  const read = best.lines.length === 0 && best.totalCents === null ? readCardSlip(rows) : best
  return read && { ...read, boughtOn: readDate(text, seenOn) }
}

/** A slip for a gift card put on sale. It has no items or total, only the amount put on the card. */
function readCardSlip(rows: readonly string[]): Omit<PrintedReceipt, 'boughtOn'> | null {
  const start = rows.findIndex((r) => /gift\s?card/i.test(r))
  const price = rows.map((r) => (/^\W*amount\b/i.test(r) ? PRICE.exec(r) : null)).find(Boolean)
  if (start < 0 || !price || !rows.some((r) => /\bactivat/i.test(r))) return null
  const cents = centsOf(price[3]!.replace(',', ''), price[4]!)
  const { isMarked, ...line } = itemOf('Gift card', cents, '')
  return { headings: rows.slice(0, start), subtotalCents: null, taxCents: 0, discountCents: 0, totalCents: cents, lines: [line] }
}

const sumOf = (lines: readonly { cents: Cents }[]) => lines.reduce((sum, l) => sum + l.cents, 0)

const isAddingUp = (r: Omit<PrintedReceipt, 'boughtOn'>) => r.lines.length > 0 && sumOf(r.lines) - r.discountCents + r.taxCents === r.totalCents

/** The items fit the total, but not the printed subtotal. A tax row read as an item looks like this. */
export function isSubtotalOff(lines: readonly LineMoney[], { subtotalCents, discountCents }: { subtotalCents: Cents | null; discountCents: Cents }): boolean {
  const sum = sumOf(lines)
  return subtotalCents !== null && sum !== subtotalCents && sum - discountCents !== subtotalCents
}

function readRows(rows: readonly string[], isOffTaken: boolean): Omit<PrintedReceipt, 'boughtOn'> {
  const items: Item[] = []
  /** Rows with no price yet. The price can be one or more rows below. */
  let waiting: { name: string; at: number }[] = []
  let headings: string[] | null = null
  let subtotalCents: Cents | null = null
  let totalCents: Cents | null = null
  let discountCents = 0
  let taxes = 0
  let taxTotal: Cents | null = null
  let isPastItems = false
  let awaited: 'subtotal' | 'total' | null = null
  /** A label above the total had no price, so the next price may not be the total's. */
  let isPriceMissing = false
  let end = rows.length

  const add = (named: typeof waiting, cents: Cents, after: string, counts = named.map(() => 1)): Item[] => {
    headings ??= rows.slice(0, named[0]!.at)
    waiting = []
    const each = splitEqually(cents, counts.reduce((sum, n) => sum + n, 0))
    const added = named.map(({ name }, i) => itemOf(name, each.splice(0, counts[i]).reduce((sum, c) => sum + c, 0), after))
    items.push(...added)
    return added
  }

  for (const [at, printed] of rows.entries()) {
    // The final 1 is a tax marker. The printed tax still has to match the marked items.
    const row = printed.replace(SINGLE_ITEM_WITH_TAX_CODE, '$1 $2 T')
    const price = PRICE.exec(row)
    const isNegative = price !== null && Boolean(price[1] || price[2] || price[5])
    const cents = price && (Number(price[3]!.replace(',', '')) * 100 + Number(price[4])) * (isNegative ? -1 : 1)
    const label = (price ? row.slice(0, price.index) : row).trim()
    // "T O T A L" and "T0TAL" are still the total.
    const tight = row.replace(/\s/g, '').toUpperCase().replace(/[0Q]/g, 'O')
    const letters = label.toUpperCase().replace(/[^A-Z]/g, '')

    if (awaited && cents !== null && letters.length < 2) {
      if (awaited === 'subtotal') subtotalCents ??= cents
      else totalCents = cents
    }
    if (totalCents !== null) {
      end = at
      break
    }
    if (awaited === 'subtotal' && subtotalCents === null) isPriceMissing = true
    awaited = null

    if (TAX_TOTAL.test(letters)) {
      if (cents === null) isPriceMissing = true
      else taxTotal = cents
      continue
    }
    if (TAX.test(letters)) {
      if (cents !== null) taxes += cents
      else if (!TAX_NUMBER.test(row)) isPriceMissing = true
      continue
    }
    if (isLabel.subtotal(tight)) {
      isPastItems = true
      if (cents === null) awaited = 'subtotal'
      else subtotalCents ??= cents
      continue
    }
    if (isLabel.total(tight)) {
      isPastItems = true
      if (cents === null) awaited = isPriceMissing ? null : 'total'
      else {
        totalCents = cents
        end = at
        break
      }
      continue
    }
    if (isPastItems) {
      if (cents !== null && DISCOUNT.test(label)) discountCents += Math.abs(cents)
      continue
    }

    if (cents === null && DEPARTMENT.test(row)) {
      waiting = []
      continue
    }
    if (NOT_AN_ITEM.test(row) || PAYMENT.test(label) || (cents === 0 && /deposit/i.test(label))) continue

    const last = items.at(-1)
    if (cents !== null && last && (isNegative || DISCOUNT.test(tight) || DISCOUNT.test(label))) {
      // Some stores print every coupon below the last item, with the name of what it is for.
      const meant = foodWords(label.replace(DISCOUNT, '')).filter((w) => !ANY_COUPON.test(w))
      const isFor = (i: Item) => meant.length > 0 && meant.every((w) => foodWords(i.rawText).includes(w))
      const item = items.findLast(isFor) ?? last
      if (isOffTaken) item.cents -= Math.abs(cents)
      continue
    }
    // "$1.50 ea or 2/$2.50" is an offer. What was paid is on a later row.
    if (cents !== null && /\d\s?\/$/.test(label)) continue
    if (DETAIL.test(label)) {
      const each = BY_COUNT.exec(row)
      const group = BY_GROUP.exec(row)
      const eachCents = group ? Math.round(centsOf(group[3]!, group[4]!) / Number(group[2])) : each && centsOf(each[2]!, each[3]!)
      const weight = BY_WEIGHT.exec(row)
      const isPricing = cents !== null && waiting.length > 0
      const printed = Number((group ?? each)?.[1] ?? 1)
      // A receipt cannot be saved with a count outside of this, and one this big was misread.
      const count = weight || printed < 1 || printed > 999 ? 1 : printed
      const together = productsFor(waiting, count)
      const counts = together.length > 1 ? together.map(countOf) : [count]
      const priced = isPricing ? add(together, cents, '', together.length > 1 ? counts : undefined) : waiting.length === 0 ? items.slice(-1).filter((i) => cents === null || cents === i.cents) : []
      for (const [i, item] of priced.entries()) {
        if (weight) Object.assign(item, { weightGrams: Math.round(Number(weight[1]!.replace(',', '.')) * 1000), unitPriceCents: centsOf(weight[2]!, weight[3]!) })
        else if (eachCents !== null) Object.assign(item, { count: counts[i] ?? count, unitPriceCents: eachCents })
      }
      continue
    }
    if (letters.length < 2) {
      if (cents !== null && waiting.length > 0) add(waiting.slice(-1), cents, price![6] ?? '')
      continue
    }
    if (cents === null) {
      // A product number on its own row is not a name.
      if (/[A-Z]{3}/i.test(row)) waiting.push({ name: row, at })
    } else add([{ name: label, at }], cents, price![6] ?? '')
  }

  const marked = sumOf(items.filter((i) => i.isMarked))
  const taxCents = taxTotal ?? taxes
  const isExplained = taxCents > 0 && TAX_RATES.some((rate) => Math.abs(Math.round((marked * rate) / 100) - taxCents) <= 2)
  return {
    headings: headings ?? rows.slice(0, end),
    subtotalCents,
    taxCents,
    discountCents,
    // The app holds no receipts that give money back.
    totalCents: totalCents !== null && totalCents >= 0 ? totalCents : null,
    lines: items.map(({ isMarked, ...line }) => ({ ...line, isTaxed: isExplained && isMarked })),
  }
}

/** The number in front of a product number, as in "(2)06000000003 PEA SOUP". */
const countOf = ({ name }: { name: string }): number => Number(PRODUCT_NUMBER.exec(name)?.[1] ?? 1)

/** "2 @ $2.50" under two products is one of each. Under one product it is two of it. */
function productsFor<T extends { name: string }>(waiting: readonly T[], count: number): T[] {
  let left = count
  for (let from = waiting.length - 1; left > 0 && from >= 0 && PRODUCT_NUMBER.test(waiting[from]!.name); from--) {
    left -= countOf(waiting[from]!)
    if (left === 0) return waiting.slice(from)
  }
  return waiting.slice(-1)
}

const centsOf = (dollars: string, cents: string): Cents => Number(dollars) * 100 + Number(cents)

function itemOf(name: string, cents: Cents, after: string): Item {
  const code = CODE.exec(name)?.[1] ?? ''
  const rawText = name.replace(CODE, '').replace(PRODUCT_NUMBER, '').replace(/\s*\$$/, '').replace(/\s+\d{6,}$/, '').trim()
  return { rawText, count: 1, amount: null, unit: '', weightGrams: null, unitPriceCents: null, cents, isTaxed: false, isMarked: /^[HGT*]/.test(after) || code.startsWith('H') }
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const NUMBERS = /(?<!\d-?)(\d{4}|\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{1,2})(?!-?\d)/g
const MONTH_FIRST = new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.?\\s?(\\d{1,2}),?\\s?(\\d{4}|\\d{2})\\b`, 'gi')
const DAY_FIRST = new RegExp(`\\b(\\d{1,2})[ -]?(${MONTHS.join('|')})[a-z]*\\.?[ ,-]{0,2}(\\d{4}|\\d{2})\\b`, 'gi')
/** Anything older is a number that only looks like a date, or the year the store opened. */
const OLDEST_DAYS = 400

/** Every real date the numbers can mean is tried. The right one is the closest to when the photo was taken, and never after it. */
export function readDate(text: string, seenOn: Day): Day | null {
  const day = (year: string, month: string | number, date: string) => {
    const full = `${year.length === 2 ? `20${year}` : year}-${String(month).padStart(2, '0')}-${date.padStart(2, '0')}`
    return isDay(full) ? [full] : []
  }
  const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1
  const found = [
    ...[...text.matchAll(NUMBERS)].flatMap(([, a, , b, c]) => [...day(a!, b!, c!), ...day(c!, a!, b!), ...day(c!, b!, a!)]),
    ...[...text.matchAll(MONTH_FIRST)].flatMap(([, m, d, y]) => day(y!, monthOf(m!), d!)),
    ...[...text.matchAll(DAY_FIRST)].flatMap(([, d, m, y]) => day(y!, monthOf(m!), d!)),
  ]
  return found.filter((d) => d <= seenOn && daysBetween(d, seenOn) <= OLDEST_DAYS).sort().at(-1) ?? null
}
