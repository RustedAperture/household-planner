import { foodWords, isSameShelf } from './food'

/** Words that say who made it. Two foods of one brand are not the same food. */
const BRANDS = new Set(['no', 'name', 'pc', 'selection', 'compliment'])
/** "CORN" is how a receipt shortens "corn", not "cornstarch". These endings make another food. */
const COMPOUND = /^(starch|bread|meal|flake|flower|flour|berry|nut|fruit|milk|cake|fish|corn|burger|stick|ball|root|melon|seed)$/

const GOOD = 0.57
const CLEAR = 0.8
/** How far the next food has to be behind before the best one is clear. */
const MARGIN = 0.12

const consonants = (word: string) => word.replace(/[aeiouy]/g, '')

function isInOrder(short: string, long: string): boolean {
  let i = 0
  for (const letter of long) if (letter === short[i]) i++
  return i === short.length
}

/** How well a printed word stands for a whole one, from 0 to 1. */
function fit(printed: string, word: string): number {
  if (printed === word) return 1
  if (printed[0] === word[0] && word.startsWith(printed)) {
    if (COMPOUND.test(word.slice(printed.length))) return 0
    return printed.length >= 3 ? 0.95 : printed.length === 2 ? 0.7 : 0
  }
  // The reader takes one letter for another now and then, such as U for V.
  if (printed.length >= 6 && printed.length === word.length && [...printed].filter((letter, i) => letter !== word[i]).length === 1) return 0.9
  if (printed.length < 3 || printed[0] !== word[0] || !isInOrder(printed, word)) return 0
  const kept = consonants(printed).length / consonants(word).length
  return kept >= 0.6 ? 0.6 + 0.35 * Math.min(1, kept) : 0
}

const weightOf = (word: string) => (BRANDS.has(word) ? 0.4 : 1)

/** The share of these words that has a partner. */
function covered(words: readonly string[], partnerOf: (word: string) => number): number {
  const total = words.reduce((sum, w) => sum + weightOf(w), 0)
  return total === 0 ? 0 : words.reduce((sum, w) => sum + weightOf(w) * partnerOf(w), 0) / total
}

function compare(printed: readonly string[], name: string): { score: number; isWhole: boolean } {
  const spelled = foodWords(name)
  // "DELRIO" is how a receipt prints "Del Rio".
  const joined = spelled.findIndex((w, i) => i > 0 && printed.includes(spelled[i - 1]! + w))
  const food = joined > 0 ? spelled.toSpliced(joined - 1, 2, spelled[joined - 1]! + spelled[joined]!) : spelled
  const bestFor = (word: string) => Math.max(0, ...food.map((f) => fit(word, f)))
  const bestOf = (word: string) => Math.max(0, ...printed.map((p) => fit(p, word)))
  const isRelated = food.some((f) => !BRANDS.has(f) && bestOf(f) > 0)
  const meant = printed.map((p) => food.find((f) => fit(p, f) > 0 && fit(p, f) === bestFor(p)) ?? p).join(' ')
  if (!isRelated || !isSameShelf(meant, name)) return { score: 0, isWhole: false }
  const [inFood, inPrinted] = [covered(printed, bestFor), covered(food, bestOf)]
  // "PEPPERS" also starts "pepperoni". One word that is cut short says too little by itself.
  const telling = printed.filter((w) => !BRANDS.has(w))
  const isCut = telling.length === 1 && !food.some((f) => f.length <= telling[0]!.length && fit(telling[0]!, f) > 0)
  return { score: 0.55 * inFood + 0.45 * inPrinted, isWhole: !isCut && inFood >= CLEAR && inPrinted >= CLEAR }
}

/** The food a shortened name most likely stands for. Null when nothing is close. */
export function matchFood(rawText: string, foods: readonly string[]): { name: string; isClear: boolean } | null {
  const printed = foodWords(rawText.replace(/\bNN\b/gi, 'no name'))
  const [best, next] = foods.map((name) => ({ name, ...compare(printed, name) })).sort((a, b) => b.score - a.score)
  if (!best || best.score < GOOD) return null
  return { name: best.name, isClear: best.isWhole && best.score - (next?.score ?? 0) >= MARGIN }
}

export interface KnownStore {
  id: string
  name: string
  /** Printed names a person has tied to this store. */
  printed: readonly string[]
}

const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/** Rows that are on receipts of many stores. One of them must never be remembered as the name of one store. */
const ON_ANY_RECEIPT = /^\W*(welcome|thank|member|customer|cashier|receipt|invoice|sale|copy|approved|visa|master ?card|debit|credit|card)\b/i
/** A store's name can have its branch number. More digits are a member's or a phone number. */
const isNameLike = (heading: string) => /^\W*[A-Za-z]/.test(heading) && heading.replace(/[^A-Za-z]/g, '').length >= 3 && heading.replace(/\D/g, '').length <= 5 && !ON_ANY_RECEIPT.test(heading)

/** `printed` is the heading the store was found by, or the best guess at its name. Empty when that row has more than a name. */
export function findStore(headings: readonly string[], stores: readonly KnownStore[]): { storeId: string | null; printed: string } {
  const places = [...headings, ...headings.slice(1).map((h, i) => `${headings[i]} ${h}`)]
  const byLength = stores.toSorted((a, b) => b.name.length - a.name.length)
  const search = (isMatch: (heading: string, store: KnownStore) => boolean) => {
    for (const store of byLength) {
      const printed = places.find((h) => isMatch(h, store))
      if (printed !== undefined) return { storeId: store.id, printed }
    }
    return null
  }
  const named = search((h, s) => squash(h) === squash(s.name)) ?? search((h, s) => s.printed.some((p) => squash(p) === squash(h)))
  if (named) return named
  const within = search((h, s) => {
    const [words, wanted] = [foodWords(h), foodWords(s.name)]
    return wanted.length > 0 && wanted.every((w) => words.includes(w))
  })
  if (within) return { ...within, printed: isNameLike(within.printed) ? within.printed : '' }
  return { storeId: null, printed: headings.find(isNameLike) ?? '' }
}
