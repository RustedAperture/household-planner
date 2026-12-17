import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { actorFor, createHousehold, read, redeemInvite } from '@planner/core'
import { statusOf } from '@planner/core/domain'
import { migrateDatabase, openDatabase, schema } from '@planner/database'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { restore } from './backup'
import { runImport } from './import'
import { countCsvRows, parseDay, parseIngredient, parseQuantity, parseSteps } from './notion'

describe('reading Notion’s text', () => {
  it.each([
    ['160 g fettuccine or linguine', { amount: 160, unit: 'g', food: 'fettuccine or linguine' }],
    ['300 g sliced mushrooms', { amount: 300, unit: 'g', food: 'mushrooms' }],
    ['2 garlic cloves', { amount: 2, unit: 'clove', food: 'garlic' }],
    ['125 ml dry white wine (or extra stock)', { amount: 125, unit: 'mL', food: 'dry white wine', detail: 'or extra stock' }],
    ['½ tsp each salt and pepper', { amount: 0.5, unit: 'tsp', food: 'salt and pepper' }],
    ['2 chicken leg quarters, skin on', { amount: 2, unit: '', food: 'chicken leg quarters', detail: 'skin on' }],
    ['optional parsley.', { amount: null, unit: '', food: 'parsley', isOptional: true }],
    ['2–3 carrots', { amount: null, unit: '', food: '2–3 carrots' }],
  ])('reads the ingredient "%s"', (line, expected) => {
    expect(parseIngredient(line)).toMatchObject(expected)
  })

  it.each([
    ['1 bag, 177–235 g', { amount: 1, unit: 'bag', rest: '177–235 g' }],
    ['2 packages', { amount: 2, unit: 'pack', rest: '' }],
    ['900ml', { amount: 900, unit: 'mL', rest: '' }],
    ['0.545 kg', { amount: 0.545, unit: 'kg', rest: '' }],
    ['1 backup; check freezer', { amount: 1, unit: '', rest: 'backup; check freezer' }],
    ['about half', { amount: null, unit: '', rest: 'about half' }],
  ])('reads the quantity "%s"', (text, expected) => {
    expect(parseQuantity(text)).toEqual(expected)
  })

  it.each([
    ['December 12, 2026', '2026-12-12'],
    ['Dec 3, 2026 5:30 PM', '2026-12-03'],
    ['3 December 2026', '2026-12-03'],
    ['2026/12/03', '2026-12-03'],
    ['December 12, 2026 → December 14, 2026', '2026-12-12'],
    ['03/04/2026', null],
  ])('reads the date "%s"', (text, expected) => {
    expect(parseDay(text)).toBe(expected)
  })

  it('makes a step of each sentence, but not of a temperature', () => {
    expect(parseSteps('Roast at 425°F until tender. Serve with approx. 2 cups rice.')).toEqual(['Roast at 425°F until tender.', 'Serve with approx. 2 cups rice.'])
  })

  it('counts rows whose text runs over several lines once', () => {
    expect(countCsvRows('Name,Notes\nSoup,"two\nlines, ""quoted"""\nStew,\n')).toBe(2)
  })
})

const migrationsDir = fileURLToPath(new URL('../../database/migrations', import.meta.url))
/** Taken sideways, the way a phone does: 64 by 48, with a note to turn it. */
const sidewaysPhoto = fileURLToPath(new URL('../../core/fixtures/sideways.heic', import.meta.url))
const NOW = Date.parse('2026-12-14T17:00:00Z')

let root: string
let dataDir: string
let folder: string
let backups: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'planner-'))
  dataDir = path.join(root, 'data')
  folder = path.join(root, 'export')
  backups = path.join(root, 'backups')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const openApp = () => {
  const db = openDatabase(path.join(dataDir, 'planner.db'))
  migrateDatabase(db, migrationsDir)
  return db
}

/** A new household with one person, and no records yet. */
function install() {
  const db = openApp()
  const { code } = createHousehold(db, { name: 'Maple house', timeZone: 'America/Toronto' }, NOW)
  redeemInvite(db, code, { userId: randomUUID(), name: 'Alex', email: 'alex@example.com' }, NOW)
  db.sqlite.close()
}

const ids = new Map<string, string>()
const idOf = (title: string) => ids.get(title) ?? ids.set(title, randomUUID().replaceAll('-', '')).get(title)!
const uuidOf = (title: string) => idOf(title).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')

function addPage(database: string, title: string, values: Record<string, string>, body = '') {
  const dir = path.join(folder, 'Planner', 'Databases', database)
  mkdirSync(dir, { recursive: true })
  const properties = Object.entries(values).map(([name, value]) => `${name}: ${value}`).join('\n')
  writeFileSync(path.join(dir, `${title.replaceAll('/', ' ')} ${idOf(title)}.md`), `# ${title}\n\n${properties}\n\n${body}\n`)
}
const linkTo = (database: string, title: string) => `${title} (../${database}/${encodeURIComponent(`${title} ${idOf(title)}`)}.md)`

const recipe = (ingredients: string[], steps: string, after = '') => `Adapted from a made-up site.\n\n## Ingredients\n\n${ingredients.map((i) => `- ${i}`).join('\n')}\n\n## Instructions\n\n${steps}\n${after}`

async function writeExport() {
  addPage('Recipes', 'Mushroom pasta', { Type: 'Vegetarian', Servings: '2', Rating: '4', 'Recipe link': 'https://www.example.com/mushroom-pasta', Image: 'Mushroom%20pasta/photo.png' }, recipe(['300 g sliced mushrooms', '185 ml cream'], 'Brown 300 g mushrooms. Add the cream.', '\n## Household adaptation\n\nUse vegetable stock.'))
  addPage('Recipes', 'Bean stew', { Type: 'Gym', Servings: '2' }, recipe(['1 can beans'], 'Simmer.'))
  addPage('Recipes', 'Air fryer wings', { Type: 'Gym', Servings: '2' }, recipe(['1 kg chicken wings'], 'Fry.'))
  addPage('Recipes', 'Mystery bowl', { Type: 'Gym', Servings: '2' }, recipe(['1 cup quinoa'], 'Stir.'))
  addPage('Recipes', 'Sticky sauce', { Type: 'Sauce' }, recipe(['2 limes'], 'Mix.'))
  mkdirSync(path.join(folder, 'Planner/Databases/Recipes/Mushroom pasta'))
  writeFileSync(path.join(folder, 'Planner/Databases/Recipes/Mushroom pasta/photo.png'), await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toBuffer())

  addPage('Meal Plans', 'Pasta night', { Date: 'December 2, 2026', Recipe: linkTo('Recipes', 'Mushroom pasta'), Cooked: 'Yes', Rating: '5', 'Meal notes': 'Carb. Lovely.' })
  addPage('Meal Plans', 'Sticky wings', { Date: 'December 20, 2026', Recipe: `${linkTo('Recipes', 'Sticky sauce')}, ${linkTo('Recipes', 'Air fryer wings')}`, Cooked: 'No', 'Meal notes': 'Protein.' })
  addPage('Meal Plans', 'Stew', { Date: 'December 21, 2026', Recipe: linkTo('Recipes', 'Bean stew'), Cooked: 'No', 'Meal notes': 'Vegetarian protein. Use the big pot.' })
  addPage('Meal Plans', 'Eating out', { Date: 'December 22, 2026', Cooked: 'No' })
  addPage('Meal Plans', 'Second thoughts', { Date: 'December 22, 2026', Cooked: 'No' })

  const bought = { Purchased: 'Yes', Skip: 'No', Store: 'Corner Market', 'Shopping date': 'November 28, 2026' }
  addPage('Groceries', 'Cheddar', { ...bought, Quantity: '2 packages', 'Actual price CAD': '10' })
  addPage('Groceries', 'Navel oranges', { ...bought, Quantity: '0.5 kg', 'Actual price CAD': '3.3', 'Weight (kg)': '0.5', 'Unit price (CAD/kg)': '6.6' })
  addPage('Groceries', 'Bagels', { ...bought, Quantity: '1 bag' })
  addPage('Groceries', 'Sticky sauce', { ...bought, Store: 'Green Grocer', Quantity: '1 jar' })
  addPage('Groceries', 'Black beans', { ...bought, Store: 'Green Grocer', Quantity: '2 cans', 'Actual price CAD': '3' })
  addPage('Groceries', 'Butter', { ...bought, Store: 'Green Grocer', Quantity: '1 pack' })
  addPage('Groceries', 'Leek soup', { ...bought, 'Shopping date': 'November 14, 2026', Quantity: '1 can' })
  addPage('Groceries', 'Cat litter', { ...bought, Store: 'Pet Corner', Quantity: '1 box', 'Actual price CAD': '20' })
  addPage('Groceries', 'Chicken wings', { Store: 'Green Grocer', 'Shopping date': 'December 19, 2026', Quantity: '1 bag, 1 kg', 'Listed price CAD': '12.5', 'Price source': 'Flyer', Purchased: 'No', Skip: 'No', Recipes: linkTo('Recipes', 'Air fryer wings') })

  addPage('Receipts', 'Corner Market — Nov 30, 2026', { Store: 'Corner Market', 'Purchase date': 'November 30, 2026', 'Shopping date': 'November 28, 2026', 'Total CAD': '17.95', Notes: 'Subtotal $17.30, HST $0.65, total $17.95.', Attachment: 'Corner%20Market%20%E2%80%94%20Nov%2030,%202026/IMG_1.heic', Groceries: ['Cheddar', 'Navel oranges', 'Bagels'].map((i) => linkTo('Groceries', i)).join(', ') })
  // What unzip makes of the long dash in "Corner Market — Nov 30, 2026". These bytes are not text in any language.
  const garbled = Buffer.concat([Buffer.from(`${folder}/Planner/Databases/Receipts/Corner Market `), Buffer.from([0xd4, 0xc7, 0xf6]), Buffer.from(' Nov 30, 2026')])
  mkdirSync(garbled)
  copyFileSync(sidewaysPhoto, Buffer.concat([garbled, Buffer.from('/IMG_1.heic')]))
  addPage('Receipts', 'Pet Corner — Nov 28, 2026', { Store: 'Pet Corner', 'Purchase date': 'November 28, 2026', 'Shopping date': 'November 28, 2026', 'Total CAD': '22.6', Notes: '$20.00 subtotal, $2.60 HST. Excluded from the grocery budget.', Groceries: linkTo('Groceries', 'Cat litter') })
  addPage('Receipts', 'Gift shop — Dec 12, 2026', { Store: 'Other', 'Purchase date': 'December 12, 2026', 'Total CAD': '25', Notes: 'A present.' })

  addPage('Food Inventory', 'Farfalle', { Location: 'Pantry', Quantity: '2 packages', Stock: 'In stock' })
  addPage('Food Inventory', 'Bok choy', { Location: 'Fridge', Stock: 'In stock' })
  addPage('Food Inventory', 'Butter', { Location: 'Fridge', Stock: 'Low' })
  addPage('Food Inventory', 'Salmon', { Location: 'Freezer', Stock: 'Out' })
}

const importNow = (isDryRun: boolean) => runImport({ folder, dataDir, backups, migrationsDir, isDryRun, now: NOW })

describe('importing from Notion', () => {
  it('brings over recipes, dinners, sauces, meals, old and new lists, receipts, prices and the pantry', async () => {
    install()
    await writeExport()
    const { report } = await importNow(false)
    const db = openApp()
    const actor = actorFor(db, db.select().from(schema.member).get()!.userId)!
    const dinners = db.select().from(schema.dinner).all()
    const dinner = (name: string) => dinners.find((d) => d.name === name)!

    expect(Object.fromEntries(dinners.map((d) => [d.name, d.type]))).toEqual({ 'Mushroom pasta': 'Vegetarian', 'Bean stew': 'Vegetarian protein', 'Air fryer wings': 'Protein', 'Mystery bowl': 'Protein' })
    expect(dinner('Mushroom pasta')).toMatchObject({ id: uuidOf('Mushroom pasta'), servings: 2, recipes: [{ label: 'Main', recipeId: uuidOf('Mushroom pasta') }] })

    const recipes = db.select().from(schema.recipe).all()
    const pasta = recipes.find((r) => r.name === 'Mushroom pasta')!
    expect(Object.fromEntries(recipes.map((r) => [r.name, r.tags]))).toEqual({ 'Mushroom pasta': [], 'Bean stew': [], 'Air fryer wings': [], 'Mystery bowl': [], 'Sticky sauce': ['Sauce'] })
    expect(pasta).toMatchObject({ id: uuidOf('Mushroom pasta'), source: 'example.com', servings: 2 })
    expect(pasta.note).toBe('')
    expect(dinner('Mushroom pasta').note).toBe('Adapted from a made-up site.\n\nHousehold adaptation: Use vegetable stock.')
    expect(dinner('Mushroom pasta').photoId).toBe(pasta.photoId)
    expect(pasta.recipe.steps[0]!.text).toBe(`Brown {i:${pasta.recipe.ingredients[0]!.id}} mushrooms.`)
    expect(readdirSync(path.join(dataDir, 'photos'))).toContain(`${dinner('Mushroom pasta').photoId}.jpg`)

    const planned = db.select().from(schema.plannedDinner).orderBy(schema.plannedDinner.day).all()
    expect(planned.map((p) => [p.day, dinners.find((d) => d.id === p.dinnerId)?.name ?? null, p.cookedAt !== null, p.ratings])).toEqual([
      ['2026-12-02', 'Mushroom pasta', true, { [uuidOf('Mushroom pasta')]: 5 }],
      ['2026-12-20', 'Air fryer wings', false, null],
      ['2026-12-21', 'Bean stew', false, null],
      ['2026-12-22', null, false, null],
    ])

    expect(planned.map((p) => p.recipes?.map((r) => [r.label, r.recipeId]) ?? null)).toEqual([null, [['Main', uuidOf('Air fryer wings')], ['Sauce', uuidOf('Sticky sauce')]], null, null])

    const trips = db.select().from(schema.trip).orderBy(schema.trip.shopOn).all()
    expect(trips.map((t) => [t.shopOn, t.lastDinner, t.doneAt !== null])).toEqual([['2026-11-14', '2026-11-28', true], ['2026-11-28', '2026-12-12', true], ['2026-12-19', '2026-12-20', false]])
    const old = read(db, actor, 'shopping', { tripId: trips[1]!.id }, NOW)
    expect(old.items.map((i) => [i.name, i.amount, statusOf(i.marks)]).sort()).toEqual([['Bagels', 1, 'purchased'], ['Black beans', 2, 'purchased'], ['Butter', 1, 'purchased'], ['Cat litter', 1, 'purchased'], ['Cheddar', 2, 'purchased'], ['Navel oranges', 0.5, 'purchased'], ['Sticky sauce', 1, 'purchased']])
    const list = read(db, actor, 'shopping', { tripId: trips[2]!.id }, NOW)
    expect(list.items.map((i) => [i.name, i.amount, i.unit, i.quotedCents, i.dinners.map((d) => d.name)])).toEqual([['Chicken wings', 1, 'bag', 1250, ['Air fryer wings']]])

    const receipts = db.select().from(schema.receipt).orderBy(schema.receipt.boughtOn).all()
    const photos = db.select().from(schema.photo).all()
    expect(photos.filter((p) => p.kind === 'receipt')).toMatchObject([{ id: receipts[1]!.photoId, width: 48, height: 64 }])
    expect(receipts.map((r) => [r.status, r.totalCents, r.taxCents, r.period])).toEqual([
      // Not groceries, so a person chooses the budget first.
      ['draft', 2260, 260, '2026-12-1'],
      // Bought near the end of November for the period that its shopping day started.
      ['confirmed', 1795, 65, '2026-12-1'],
      ['draft', 2500, 0, '2026-12-1'],
    ])
    const { lines } = read(db, actor, 'receipt', { receiptId: uuidOf('Corner Market — Nov 30, 2026') }, NOW)
    expect(lines.map((l) => [l.name, l.count, l.weightGrams, l.cents, l.kind])).toEqual([['Cheddar', 2, null, 1000, 'planned'], ['Navel oranges', 1, 500, 330, 'planned'], ['Not itemised in Notion', 1, null, 400, 'unplanned']])
    expect(db.select().from(schema.pricePoint).all()).toMatchObject([{ name: 'Black beans', cents: 150, boughtOn: '2026-11-28' }, { name: 'Cat litter', cents: 2000 }])

    const pantry = read(db, actor, 'pantry', {}, NOW).items
    expect(Object.fromEntries(pantry.map((i) => [i.name, i.trackBy === 'dinners' ? i.dinnersLeft : i.level]))).toEqual({
      Farfalle: 2, 'Bok choy': 1,
      // Low in Notion, then bought on the last shopping day. The soup from the trip before is gone.
      Butter: 'in',
      // The receipt does not list the bagels, so the app asks about them first.
      'Black beans': 1, Cheddar: 1, 'Navel oranges': 1, 'Sticky sauce': 1,
    })
    db.sqlite.close()

    expect(report.receiptTotals).toEqual({ found: 6555, confirmed: 1795, toReview: 4760 })
    const notes = Object.fromEntries(report.notes)
    expect(notes['Check the type of these dinners']).toEqual(['Mystery bowl: Protein, but this is only a guess'])
    expect(notes['Sauces. Notion does not say how many servings a batch makes, so each is set to 2']).toEqual(['Sticky sauce'])
    expect(notes['Notes on dinners that are not cooked. The app has no place for them']).toEqual(['Stew, Monday, December 21: Use the big pot.'])
    expect(notes['Meals that were left out']).toEqual(['Second thoughts: another dinner is already on Tuesday, December 22'])
  })

  it('saves nothing on a trial run, and gives the same report as the real one', async () => {
    install()
    await writeExport()
    const trial = await importNow(true)
    const db = openApp()
    expect(db.select().from(schema.dinner).all()).toEqual([])
    db.sqlite.close()
    expect((await importNow(false)).report).toEqual(trial.report)
  })

  it('refuses a second import, and can be taken back with the backup it made', async () => {
    install()
    await writeExport()
    const { backupFile } = await importNow(false)
    await expect(importNow(false)).rejects.toThrow('already has records')
    restore({ from: backupFile!, dataDir, migrationsDir, now: NOW + 1000 })
    await expect(importNow(false)).resolves.toBeTruthy()
  })

  it('leaves the household empty when one record cannot be saved', async () => {
    install()
    await writeExport()
    addPage('Meal Plans', 'Rice night', { Date: 'February 31, 2027', Recipe: linkTo('Recipes', 'Mushroom pasta') })
    await expect(importNow(false)).rejects.toThrow('Rice night')
    const db = openApp()
    expect(db.select().from(schema.dinner).all()).toEqual([])
    db.sqlite.close()
  })

  it('says when the table has more rows than the pages in the export', async () => {
    install()
    await writeExport()
    writeFileSync(path.join(folder, `Planner/Databases/Recipes ${idOf('Recipes')}_all.csv`), 'Name\n1\n2\n3\n4\n5\n6\n')
    const { report } = await importNow(true)
    expect(Object.fromEntries(report.notes)['Missing from the export']![0]).toContain('Recipes: the table has 6 rows, but only 5 pages')
  })
})
