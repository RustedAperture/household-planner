import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { isUnit, normalUnit, NUMBER_PATTERN, parseNumber, type Amount } from '@planner/core/domain'

/** The Notion databases and the properties read from each. Any other property is left alone. */
const DATABASES = {
  Recipes: ['Name', 'Type', 'Rating', 'Recipe link', 'Servings', 'Image', 'Rating display', 'Servings display'],
  'Meal Plans': ['Name', 'Date', 'Recipe', 'Cooked', 'Rating', 'Make again', 'Meal notes', 'Gym day'],
  Groceries: ['Item', 'Quantity', 'Store', 'Shopping date', 'Purchased', 'Skip', 'Optional', 'Listed price CAD', 'Actual price CAD', 'Weight (kg)', 'Unit price (CAD/kg)', 'Price source', 'Product link', 'Recipes', 'Flyer image'],
  'Food Inventory': ['Item', 'Location', 'Quantity', 'Stock', 'Best before', 'Notes'],
  Receipts: ['Receipt', 'Store', 'Purchase date', 'Shopping date', 'Total CAD', 'Notes', 'Groceries', 'Attachment'],
} as const
export type DatabaseName = keyof typeof DATABASES
export const DATABASE_NAMES = Object.keys(DATABASES) as DatabaseName[]

export interface NotionPage {
  /** Notion's own id, kept as the id of what it becomes here. */
  id: string
  title: string
  file: string
  values: Record<string, string>
  body: string
}

export interface NotionExport {
  pages: Record<DatabaseName, NotionPage[]>
  /** Rows in each CSV file, to notice pages the export left out. */
  rows: Partial<Record<DatabaseName, number>>
  /** Every file by its path as text, with the path to open it by. */
  files: Map<string, Buffer>
}

const toUuid = (hex: string) => hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
const plain = (text: string) => text.replace(/\\([\\`*_{}[\]()#+\-.!$<>&~|])/g, '$1').trim()
const withoutId = (name: string) => name.replace(/ [0-9a-f]{32}(_all)?$/, '')

function readPage(file: string, text: string, properties: readonly string[]): NotionPage {
  const [first = '', ...rest] = text.replace(/^﻿/, '').split(/\r?\n/)
  const values: Record<string, string> = {}
  let current = ''
  let at = rest.findIndex((line) => line.trim() !== '')
  for (; at >= 0 && at < rest.length && rest[at]!.trim() !== ''; at++) {
    const line = rest[at]!
    const name = properties.find((p) => line.startsWith(`${p}:`))
    // A long text can run over several lines. The first line of a page's own text is not a property.
    if (!name && !current) break
    if (name) values[(current = name)] = line.slice(name.length + 1).trim()
    else values[current] += `\n${line}`
  }
  const id = /([0-9a-f]{32})\.md$/.exec(file)![1]!
  return { id: toUuid(id), title: plain(first.replace(/^#\s*/, '')), file, values, body: at < 0 ? '' : rest.slice(at).join('\n').trim() }
}

export function countCsvRows(text: string): number {
  const withoutQuoted = text.replace(/"(?:[^"]|"")*"/g, 'x')
  return Math.max(0, withoutQuoted.split(/\r?\n/).filter((line) => line.trim() !== '').length - 1)
}

/** Paths stay as bytes, because unzip can garble a “—” or an “é” into a name that is not valid text. */
function filesIn(folder: Buffer): Buffer[] {
  return readdirSync(folder, 'buffer').flatMap((name) => {
    const found = Buffer.concat([folder, Buffer.from(path.sep), name])
    return statSync(found).isDirectory() ? filesIn(found) : [found]
  })
}

/** Reads an unzipped "Markdown & CSV" export, with or without the pages around the databases. */
export function readExport(folder: string): NotionExport {
  const pages = Object.fromEntries(DATABASE_NAMES.map((name) => [name, [] as NotionPage[]])) as NotionExport['pages']
  const rows: NotionExport['rows'] = {}
  const files = new Map(filesIn(Buffer.from(path.resolve(folder))).map((file) => [file.toString(), file] as const).sort(([a], [b]) => (a < b ? -1 : 1)))
  for (const [file, bytes] of files) {
    const { name, ext } = path.parse(file)
    const parent = withoutId(path.basename(path.dirname(file)))
    if (ext === '.md' && Object.hasOwn(DATABASES, parent) && /[0-9a-f]{32}$/.test(name)) {
      pages[parent as DatabaseName].push(readPage(file, readFileSync(bytes, 'utf8'), DATABASES[parent as DatabaseName]))
    }
    const table = withoutId(name)
    if (ext === '.csv' && Object.hasOwn(DATABASES, table)) {
      // "_all.csv" has every row. The other file can be a filtered view.
      rows[table as DatabaseName] = Math.max(rows[table as DatabaseName] ?? 0, countCsvRows(readFileSync(bytes, 'utf8')))
    }
  }
  return { pages, rows, files }
}

export const textOf = (page: NotionPage, name: string) => plain(page.values[name] ?? '')
export const isYes = (page: NotionPage, name: string) => /^(yes|true|__yes__)$/i.test(textOf(page, name))

export function numberOf(page: NotionPage, name: string): number | null {
  const text = textOf(page, name).replace(/[^\d.-]/g, '')
  return text === '' || Number.isNaN(Number(text)) ? null : Number(text)
}
export const centsOf = (page: NotionPage, name: string) => {
  const value = numberOf(page, name)
  return value === null ? null : Math.round(value * 100)
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/** Returns null for anything that could be read two ways, such as 03/04/2026. */
export function parseDay(text: string): string | null {
  const iso = /^(\d{4})[-/](\d{2})[-/](\d{2})/.exec(text)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const named = /^([A-Za-z]+) (\d{1,2}), (\d{4})/.exec(text) ?? /^(\d{1,2}) ([A-Za-z]+) (\d{4})/.exec(text)
  if (!named) return null
  const [word, date] = Number.isNaN(Number(named[1])) ? [named[1]!, named[2]!] : [named[2]!, named[1]!]
  const month = MONTHS.findIndex((m) => m.slice(0, 3) === word.toLowerCase().slice(0, 3))
  return month < 0 ? null : `${named[3]}-${String(month + 1).padStart(2, '0')}-${date.padStart(2, '0')}`
}
export const dayOf = (page: NotionPage, name: string) => parseDay(textOf(page, name))

/** File links are written as web addresses, so a space is %20. A plain text can hold a lone %. */
const decode = (text: string) => text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (code) => {
  try {
    return decodeURIComponent(code)
  } catch {
    return code
  }
})

/** The linked pages, whether the export wrote them as file links or as web addresses. */
export function linksOf(page: NotionPage, name: string, targets: readonly NotionPage[]): NotionPage[] {
  const text = decode(page.values[name] ?? '')
  const ids = (text.match(/[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) ?? []).map((id) => toUuid(id.replaceAll('-', '')))
  if (ids.length > 0) return [...new Set(ids)].flatMap((id) => targets.find((t) => t.id === id) ?? [])
  return targets.filter((t) => t.title !== '' && t.title.toLowerCase() === plain(text).toLowerCase())
}

/** Files attached to a page that are in the export. */
export function filesOf(page: NotionPage, name: string): string[] {
  const text = page.values[name] ?? ''
  return text
    // A space inside a file's own address is %20, so only the commas between files have one after them.
    .split(/,\s+/)
    .map((part) => /\(([^)]+)\)\s*$/.exec(part)?.[1] ?? part.trim())
    .filter((part) => part !== '' && !/^https?:/.test(part))
    .map((part) => path.resolve(path.dirname(page.file), decode(part)))
}

/** The page's text under each "## Heading". Text before the first heading is under "". */
export function sectionsOf(body: string): Map<string, string> {
  const sections = new Map<string, string>()
  let heading = ''
  for (const line of body.split('\n')) {
    const found = /^#{1,4}\s+(.*)$/.exec(line)
    if (found) heading = plain(found[1]!)
    else sections.set(heading, `${sections.get(heading) ?? ''}${line}\n`)
  }
  return new Map([...sections].map(([name, text]) => [name, text.trim()] as const).filter(([, text]) => text !== ''))
}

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
  const { amount, unit, rest } = parseQuantity(plain(line).replace(/\.$/, ''))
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
  return (items.length > 0 ? items : text.split(/\n+|(?<=[.!?])\s+(?=[A-Z])/)).map(plain).filter(Boolean)
}
