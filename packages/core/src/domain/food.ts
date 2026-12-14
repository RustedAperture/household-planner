export const DEPARTMENTS = ['Produce', 'Bakery', 'Meat & Fish', 'Deli', 'Dairy & Eggs', 'Frozen', 'Groceries', 'Household', 'Other'] as const
export type Department = (typeof DEPARTMENTS)[number]

/** Every department once, in the household's order. One added to the app since then comes last. */
export const departmentsIn = (order: readonly string[] | null): Department[] => {
  const known = (order ?? []).flatMap((name) => DEPARTMENTS.filter((d) => d === name))
  return [...new Set([...known, ...DEPARTMENTS])]
}

export const PLACES = ['Fridge', 'Freezer', 'Pantry', 'Other'] as const
export type Place = (typeof PLACES)[number]

function singular(word: string): string {
  if (word.length <= 3) return word
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (/(ss|us|is)$/.test(word)) return word
  if (/(oes|ches|shes|xes)$/.test(word)) return word.slice(0, -2)
  if (word.endsWith('leaves')) return 'leaf'
  return word.endsWith('s') ? word.slice(0, -1) : word
}

export function foodWords(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9%]+/)
    .filter(Boolean)
    .map(singular)
}

/** "Green onions" and "green onion" are the same food. Different words are never assumed to be. */
export const foodKey = (name: string): string => foodWords(name).join(' ')

/** The last word says what it is: "boneless thighs" are thighs, and "chicken broth" is not chicken. */
export const isSameKind = (a: string, b: string): boolean => foodWords(a).at(-1) === foodWords(b).at(-1)

export const isSameFood = (a: string, b: string): boolean => foodKey(a) === foodKey(b)

const DEPARTMENT_WORDS: readonly [Department, readonly string[]][] = [
  ['Frozen', ['frozen', 'ice cream', 'fry', 'waffle', 'pizza']],
  ['Groceries', ['canned', 'stock', 'broth', 'soup', 'sauce', 'juice', 'oil', 'vinegar', 'pasta', 'spaghetti', 'fettuccine', 'pappardelle', 'penne', 'rice', 'flour', 'sugar', 'honey', 'syrup', 'spice', 'bean', 'chickpea', 'lentil', 'noodle', 'oat', 'panko', 'chip', 'cracker', 'chocolate', 'peanut butter', 'wine', 'salt', 'powder', 'nori', 'mustard', 'mayonnaise', 'ketchup']],
  ['Household', ['soap', 'detergent', 'paper towel', 'toilet paper', 'foil', 'battery', 'garbage bag', 'litter', 'cat food', 'sponge']],
  ['Deli', ['ham', 'salami', 'prosciutto', 'parmigiano reggiano', 'hummus', 'ravioli', 'tofu']],
  ['Dairy & Eggs', ['milk', 'cream', 'yogurt', 'butter', 'cheese', 'cheddar', 'parmesan', 'mozzarella', 'ricotta', 'egg', 'feta']],
  ['Meat & Fish', ['chicken', 'beef', 'pork', 'turkey', 'bacon', 'sausage', 'salmon', 'shrimp', 'fish', 'lamb', 'steak']],
  ['Bakery', ['bread', 'bagel', 'bun', 'tortilla', 'naan', 'pita', 'roll', 'croissant']],
  ['Produce', ['onion', 'garlic', 'mushroom', 'parsley', 'cilantro', 'basil', 'pepper', 'tomato', 'potato', 'carrot', 'celery', 'lettuce', 'spinach', 'cabbage', 'cucumber', 'eggplant', 'lemon', 'lime', 'apple', 'banana', 'orange', 'grape', 'berry', 'avocado', 'broccoli', 'ginger', 'daikon', 'zucchini', 'squash', 'kale', 'herb']],
]

const hasPhrase = (words: string[], phrase: string) => ` ${words.join(' ')} `.includes(` ${phrase} `)

/** A first guess for a new item. The person can move it, and their choice is remembered from the last trip. */
export function guessDepartment(name: string): Department {
  const words = foodWords(name)
  return DEPARTMENT_WORDS.find(([, phrases]) => phrases.some((p) => hasPhrase(words, p)))?.[0] ?? 'Other'
}

/** "Chicken broth" has the word chicken in it but is not chicken. "Frozen" and "with broth" only describe a food, but tomatoes "in juice" are canned. */
export function isSameShelf(a: string, b: string): boolean {
  const [first, second] = [a, b].map((name) => guessDepartment(name.replace(/\bfrozen\b|\bwith\b.*/gi, '')))
  return first === second || first === 'Other' || second === 'Other'
}

export function placeFor(department: Department): Place {
  if (department === 'Frozen') return 'Freezer'
  if (['Produce', 'Meat & Fish', 'Deli', 'Dairy & Eggs'].includes(department)) return 'Fridge'
  return ['Groceries', 'Bakery'].includes(department) ? 'Pantry' : 'Other'
}

/** Staples and everyday items are only in stock, low or out. Counting them in dinners would be wrong. */
const STAPLES = ['oil', 'butter', 'milk', 'salt', 'sugar', 'flour', 'spice', 'vinegar', 'honey', 'syrup', 'ketchup', 'mustard', 'mayonnaise', 'soy sauce', 'bread', 'bagel', 'yogurt', 'egg', 'rice', 'garlic', 'powder', 'panko']

export function isStaple(name: string): boolean {
  const words = foodWords(name)
  return STAPLES.some((s) => hasPhrase(words, s))
}
