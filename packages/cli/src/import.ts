import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { actorFor, change, read, RuleError, type Actor, type MutationInputs, type MutationName } from '@planner/core'
import { savePhoto } from '@planner/core/photos'
import { addDays, dayIn, foodKey, formatMoney, isCountable, isSameFood, isStaple, longDate, Periods, PLACES, type Day } from '@planner/core/domain'
import { migrateDatabase, openDatabase, schema, type Database } from '@planner/database'
import { and, eq, gte } from 'drizzle-orm'
import { backup, isInUse } from './backup'
import { centsOf, DATABASE_NAMES, dayOf, filesOf, isYes, linksOf, listItems, numberOf, parseIngredient, parseQuantity, parseSteps, readExport, sectionsOf, textOf, type DatabaseName, type NotionExport, type NotionPage } from './notion'

type DinnerType = MutationInputs['addDinner']['type']

export interface ImportReport {
  counts: { name: string; found: number; imported: number }[]
  receiptTotals: { found: number; confirmed: number; toReview: number }
  /** Things a person should look at, grouped. */
  notes: [heading: string, lines: string[]][]
}

const MEAT = /\b(chicken|beef|pork|turkey|bacon|sausage|salmon|shrimp|fish|lamb|brisket|lobster|ham|duck|tuna|cod|prosciutto)\b/i
const PLANT = /\b(tofu|tempeh|seitan|lentil|bean|chickpea|egg|paneer)s?\b/i
const EATING_OUT = /\b(eat(ing)? out|restaurant|takeout|take-out)\b/i
const HOUR = 3_600_000

/** Refuses a household that is in use, because the two sets of records would mix. */
function newHouseholdMember(db: Database): Actor {
  const used = [schema.dinner, schema.receipt, schema.trip, schema.pantryItem].some((table) => db.select().from(table).limit(1).get())
  if (used) throw new RuleError('in-use', 'This household already has records. Import into a new one, or restore the backup the last import made and try again.')
  const person = db.select().from(schema.member).orderBy(schema.member.position).get()
  const actor = person && actorFor(db, person.userId)
  if (!actor) throw new RuleError('nobody', 'Join the household on your phone first, then import.')
  return actor
}

/**
 * Brings a Notion export into a new household, through the same changes the app makes, each dated
 * when it really happened. Runs inside the caller's transaction.
 */
export async function importNotion(db: Database, dataDir: string, notion: NotionExport, now = Date.now()): Promise<ImportReport> {
  const actor = newHouseholdMember(db)
  const { timeZone, firstPeriodDay, secondPeriodDay } = db.select().from(schema.household).get()!
  const today = dayIn(timeZone, now)
  const { Recipes: recipes, 'Meal Plans': meals, Groceries: groceries, 'Food Inventory': inventory, Receipts: receipts } = notion.pages

  const notes = new Map<string, string[]>()
  const tell = (heading: string, line: string) => notes.set(heading, [...(notes.get(heading) ?? []), line])
  const imported: Record<DatabaseName, number> = { Recipes: 0, 'Meal Plans': 0, Groceries: 0, 'Food Inventory': 0, Receipts: 0 }

  const attempt = <N extends MutationName>(name: N, input: MutationInputs[N], at: number) => change(db, actor, { id: randomUUID(), name, input }, Math.min(at, now))
  const run = <N extends MutationName>(page: NotionPage | null, name: N, input: MutationInputs[N], at = now): any => {
    const result = attempt(name, input, at)
    if (!result.ok) throw new RuleError('import-failed', `${page ? `“${page.title}” (${page.file})` : name} could not be imported. ${result.message}`)
    return result.value
  }
  /** Around this hour in the household's time zone. Being one hour off when the clocks change does not matter here. */
  const timeOn = (day: Day, hour: number) => {
    const guess = Date.parse(`${day}T12:00:00Z`)
    const shown = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hour12: false }).format(guess))
    return guess + (hour - shown) * HOUR
  }

  const addPhoto = async (page: NotionPage, property: string, kind: 'receipt' | 'dinner'): Promise<string | null> => {
    const [linked, ...others] = filesOf(page, property)
    if (!linked) return null
    // Some unzip programs garble a “—” in a folder's name, so the link no longer leads there.
    const sameName = existsSync(linked) ? [linked] : notion.files.filter((f) => path.basename(f) === path.basename(linked))
    const file = sameName.length === 1 ? sameName[0] : undefined
    if (others.length > 0) tell('Only the first photo was kept', page.title)
    try {
      if (!file) throw new RuleError('missing', 'The file is not in the export.')
      return await savePhoto(db, dataDir, actor, randomUUID(), kind, readFileSync(file))
    } catch (error) {
      if (!(error instanceof RuleError)) throw error
      tell('Photos to add again in the app', `${page.title}: ${error.message}`)
      return null
    }
  }

  // Dinners

  const typeOf = (recipe: NotionPage, words: string): DinnerType => {
    const notion = textOf(recipe, 'Type')
    if (notion === 'Vegetarian' || notion === 'Carb') return notion
    const planned = meals.filter((m) => linksOf(m, 'Recipe', recipes).includes(recipe)).map((m) => textOf(m, 'Meal notes'))
    const said = planned.some((n) => /^vegetarian protein\b/i.test(n)) ? 'Vegetarian protein' : planned.some((n) => /^protein\b/i.test(n)) ? 'Protein' : null
    if (said) return said
    const seen = [recipe.title, words].map((text) => (MEAT.test(text) ? 'Protein' : PLANT.test(text) ? 'Vegetarian protein' : null)).find(Boolean)
    tell('Check the type of these dinners', `${recipe.title}: ${seen ?? 'Protein'}${seen ? '' : ', but this is only a guess'}`)
    return seen ?? 'Protein'
  }

  const isSauce = (recipe: NotionPage) => textOf(recipe, 'Type') === 'Sauce'
  for (const recipe of recipes) {
    const sections = sectionsOf(recipe.body)
    const take = (name: RegExp) => {
      const key = [...sections.keys()].find((k) => name.test(k))
      const text = key === undefined ? '' : sections.get(key)!
      if (key !== undefined) sections.delete(key)
      return text
    }
    const ingredients = listItems(take(/^ingredients/i)).map(parseIngredient).filter((i) => i.food !== '')
    const steps = parseSteps(take(/^(instructions|steps|method|directions)/i))
    if (ingredients.length === 0 || steps.length === 0) tell('Dinners without a full recipe', `${recipe.title}: no ${ingredients.length === 0 ? 'ingredients' : 'steps'} found`)
    const rating = numberOf(recipe, 'Rating')
    const isRatedOnPlan = meals.some((m) => isYes(m, 'Cooked') && numberOf(m, 'Rating') !== null && linksOf(m, 'Recipe', recipes).includes(recipe))
    const note = [
      ...[...sections].map(([heading, text]) => (heading ? `${heading}: ${text}` : text)),
      ...ingredients.filter((i) => i.detail).map((i) => `${i.food}: ${i.detail}`),
      ...(rating !== null && !isRatedOnPlan ? [`Rated ${rating} of 5 in Notion.`] : []),
    ].join('\n\n')
    const sourceUrl = URL.canParse(textOf(recipe, 'Recipe link')) ? textOf(recipe, 'Recipe link') : ''
    const details = {
      name: recipe.title,
      source: sourceUrl && new URL(sourceUrl).hostname.replace(/^www\./, ''),
      sourceUrl,
      note: note.slice(0, 4000),
      photoId: await addPhoto(recipe, 'Image', 'dinner'),
      recipe: { ingredients: ingredients.map(({ food, amount, unit, isOptional }) => ({ food, amount: amount || null, unit, isOptional })), steps: steps.map((text) => ({ text })) },
    }
    if (isSauce(recipe)) {
      run(recipe, 'addSauce', { sauceId: recipe.id, makes: 1, ...details })
      tell('Sauces. Notion does not say how many dinners a batch makes, so each is set to one', recipe.title)
    } else run(recipe, 'addDinner', { dinnerId: recipe.id, type: typeOf(recipe, ingredients.map((i) => i.food).join(', ')), servings: numberOf(recipe, 'Servings') ?? 2, ...details })
    imported.Recipes++
  }
  const dinners = recipes.filter((r) => !isSauce(r))
  const sauces = recipes.filter(isSauce)

  // Lists come before the plan, so the app does not add its own items to Notion's list.

  const shopDays = [...new Set(groceries.flatMap((g) => dayOf(g, 'Shopping date') ?? []))].sort()
  const tripIds = new Map<Day, string>()
  const lastDinners = new Map<Day, Day>()
  for (const [i, shopOn] of shopDays.entries()) {
    const next = shopDays[i + 1]
    const recipesNeeded = groceries.filter((g) => dayOf(g, 'Shopping date') === shopOn).flatMap((g) => linksOf(g, 'Recipes', dinners))
    const days = meals.filter((m) => linksOf(m, 'Recipe', dinners).some((r) => recipesNeeded.includes(r))).flatMap((m) => dayOf(m, 'Date') ?? []).filter((day) => day > shopOn && (!next || day <= next))
    const tripId = randomUUID()
    const lastDinner = days.sort().at(-1) ?? (next && next < addDays(shopOn, 14) ? next : addDays(shopOn, 14))
    run(null, 'createTrip', { tripId, shopOn, firstDinner: addDays(shopOn, 1), lastDinner }, timeOn(shopOn, 8))
    // Shopping counts as done until the end, or a dinner's sauce and the pantry would add items to Notion's list.
    run(null, 'finishTrip', { tripId, isDone: true }, timeOn(shopOn, 8))
    tripIds.set(shopOn, tripId)
    lastDinners.set(shopOn, lastDinner)
  }

  // Meals

  const plannedIds = new Map<string, { plannedId: string; day: Day }[]>()
  const usedDays = new Set<Day>()
  const extraDinners = new Map<string, string>()
  for (const meal of meals.toSorted((a, b) => (dayOf(a, 'Date') ?? '').localeCompare(dayOf(b, 'Date') ?? ''))) {
    const day = dayOf(meal, 'Date')
    if (!day || usedDays.has(day)) {
      tell('Meals that were left out', `${meal.title}: ${day ? `another dinner is already on ${longDate(day)}` : 'no date that can be read'}`)
      continue
    }
    usedDays.add(day)
    imported['Meal Plans']++
    const recipe = linksOf(meal, 'Recipe', dinners)[0] ?? dinners.find((d) => isSameFood(d.title, meal.title))
    const at = timeOn(day, 9)
    if (!recipe && EATING_OUT.test(meal.title)) {
      run(meal, 'planEatingOut', { day }, at)
      continue
    }
    let dinnerId = recipe?.id ?? extraDinners.get(foodKey(meal.title))
    if (!dinnerId) {
      dinnerId = meal.id
      extraDinners.set(foodKey(meal.title), dinnerId)
      run(meal, 'addDinner', { dinnerId, name: meal.title, type: MEAT.test(meal.title) ? 'Protein' : 'Vegetarian', recipe: { ingredients: [], steps: [] } })
      tell('Meals with no recipe in Notion, added as dinners without one', meal.title)
    }
    const { plannedId } = run(meal, 'planDinner', { day, dinnerId }, at)
    plannedIds.set(dinnerId, [...(plannedIds.get(dinnerId) ?? []), { plannedId, day }])
    const served = linksOf(meal, 'Recipe', sauces)
    if (served.length > 0) run(meal, 'setSauces', { dinnerId, plannedId, scope: 'day', sauceIds: served.map((s) => s.id) }, at)

    const note = textOf(meal, 'Meal notes')
    if (isYes(meal, 'Cooked') && day <= today) {
      run(meal, 'markCooked', { plannedId }, timeOn(day, 19))
      const rating = numberOf(meal, 'Rating')
      if (rating !== null || note) {
        run(meal, 'rateDinner', { plannedId, rating: rating === null ? null : Math.min(5, Math.max(1, Math.round(rating))), note }, timeOn(day, 20))
      }
    } else {
      if (day < today) run(meal, 'answerNotCooked', { plannedId }, at)
      const more = note.replace(/^(vegetarian protein|vegetarian|protein|carb)\b\.?\s*/i, '')
      if (more) tell('Notes on dinners that are not cooked. The app has no place for them', `${meal.title}, ${longDate(day)}: ${more}`)
    }
  }

  // The lists' items

  const storeIds = new Map<string, string>()
  for (const name of new Set(groceries.map((g) => textOf(g, 'Store')))) {
    if (name === '' || name === 'Other') continue
    const storeId = randomUUID()
    storeIds.set(name, storeId)
    run(null, 'saveStore', { storeId, name })
  }
  const periodDays = new Set<Day>()
  for (const item of groceries) {
    const shopOn = dayOf(item, 'Shopping date')
    if (shopOn) periodDays.add(shopOn)
    const tripId = shopOn && tripIds.get(shopOn)
    if (!tripId) {
      tell('Groceries that were left out', `${item.title}: no shopping date that can be read`)
      continue
    }
    const quantity = parseQuantity(textOf(item, 'Quantity'))
    const listed = centsOf(item, 'Listed price CAD')
    run(item, 'addItem', {
      tripId,
      itemId: item.id,
      name: item.title.slice(0, 120),
      amount: quantity.amount || null,
      unit: quantity.unit,
      storeId: storeIds.get(textOf(item, 'Store')) ?? null,
      quotedCents: listed,
      priceSource: [quantity.rest && `Quantity: ${quantity.rest}`, listed !== null && textOf(item, 'Price source')].filter(Boolean).join('. ').slice(0, 200),
      plannedIds: linksOf(item, 'Recipes', dinners).flatMap((r) => plannedIds.get(r.id) ?? []).filter((p) => p.day > shopOn && p.day <= lastDinners.get(shopOn)!).map((p) => p.plannedId).slice(0, 60),
    }, timeOn(shopOn, 9))
    if (isYes(item, 'Optional')) run(item, 'updateItem', { itemId: item.id, isOptional: true }, timeOn(shopOn, 9))
    if (isYes(item, 'Purchased')) run(item, 'tickItem', { itemId: item.id, seen: [] }, timeOn(shopOn, 12))
    else if (isYes(item, 'Skip')) run(item, 'skipItem', { itemId: item.id, seen: [] }, timeOn(shopOn, 12))
    imported.Groceries++
  }

  // Pay periods move to the shopping days, as they did in real life.

  for (const receipt of receipts) {
    const day = dayOf(receipt, 'Shopping date')
    if (day) periodDays.add(day)
  }
  const loadPeriods = () => new Periods({ firstDay: firstPeriodDay, secondDay: secondPeriodDay }, db.select().from(schema.payPeriodStart).all().map((s) => ({ key: s.id, startsOn: s.startsOn, source: 'manual' })))
  for (const day of [...periodDays].sort()) {
    const key = loadPeriods().movedByTrip(day)
    if (key) run(null, 'setPeriodStarts', { starts: [{ period: key, startsOn: day }] })
  }

  // Receipts

  const onReceipt = new Set<string>()
  const receiptTotals = { found: 0, confirmed: 0, toReview: 0 }
  for (const page of receipts) {
    const boughtOn = dayOf(page, 'Purchase date') ?? dayOf(page, 'Shopping date')
    const totalCents = centsOf(page, 'Total CAD')
    receiptTotals.found += totalCents ?? 0
    if (!boughtOn || totalCents === null) {
      tell('Receipts that were left out', `${page.title}: ${boughtOn ? 'no total' : 'no date that can be read'}`)
      continue
    }
    const items = linksOf(page, 'Groceries', groceries)
    const priced = items.filter((i) => centsOf(i, 'Actual price CAD') !== null)
    const unpriced = items.filter((i) => !priced.includes(i))
    const itemCents = priced.reduce((sum, i) => sum + centsOf(i, 'Actual price CAD')!, 0)
    const noted = textOf(page, 'Notes')
    const tax = /\b(?:HST|tax)\s*:?\s*\$\s*(\d+(?:\.\d\d)?)|\$\s*(\d+(?:\.\d\d)?)\s+(?:HST|tax)\b/i.exec(noted)
    const statedTax = tax ? Math.round(Number(tax[1] ?? tax[2]) * 100) : 0
    const taxCents = itemCents + statedTax <= totalCents ? statedTax : 0
    const restCents = totalCents - taxCents - itemCents
    const shown = textOf(page, 'Store')
    const photoId = await addPhoto(page, 'Attachment', 'receipt')
    const shopOn = dayOf(page, 'Shopping date')

    run(page, 'saveReceipt', {
      receiptId: page.id,
      store: shown === '' || shown === 'Other' ? page.title.split(/ [—–-] /)[0]!.slice(0, 120) : shown,
      boughtOn,
      totalCents,
      taxCents,
      cardId: null,
      tripId: (shopOn && tripIds.get(shopOn)) ?? null,
      note: [noted, unpriced.length > 0 && `No price in Notion for: ${unpriced.map((i) => i.title).join(', ')}.`].filter(Boolean).join('\n\n').slice(0, 4000),
      photoId,
      photoProblem: photoId ? '' : 'There was no photo in Notion.',
      lines: [
        ...priced.map((item) => {
          const { amount, unit } = parseQuantity(textOf(item, 'Quantity'))
          const isCount = amount !== null && Number.isInteger(amount) && amount > 0 && isCountable(unit)
          const kilograms = numberOf(item, 'Weight (kg)')
          return {
            name: item.title.slice(0, 120),
            count: isCount ? amount : 1,
            amount: isCount ? null : amount || null,
            unit: isCount ? '' : unit,
            weightGrams: kilograms ? Math.round(kilograms * 1000) : null,
            unitPriceCents: centsOf(item, 'Unit price (CAD/kg)'),
            cents: centsOf(item, 'Actual price CAD')!,
          }
        }),
        ...(restCents > 0 ? [{ name: 'Not itemised in Notion', cents: restCents }] : []),
      ],
    }, timeOn(boughtOn, 20))
    imported.Receipts++

    const saved = read(db, actor, 'receipt', { receiptId: page.id }, now)
    // It is money, not food, so it must not show up in the pantry.
    const rest = restCents > 0 ? saved.lines.at(-1) : undefined
    if (rest) run(page, 'updateReceiptLine', { lineId: rest.id, covers: 0 }, timeOn(boughtOn, 20))
    const period = shopOn && loadPeriods().containing(shopOn)
    if (period && period !== loadPeriods().containing(boughtOn)) run(page, 'updateReceipt', { receiptId: page.id, period }, timeOn(boughtOn, 20))

    const { version } = read(db, actor, 'receipt', { receiptId: page.id }, now)
    const isPartlyOther = /\bexcluded\b/i.test(noted)
    const result = items.length > 0 && !isPartlyOther ? attempt('confirmReceipt', { receiptId: page.id, version }, timeOn(boughtOn, 21)) : null
    if (result?.ok) {
      receiptTotals.confirmed += totalCents
      for (const item of priced) onReceipt.add(item.id)
    } else {
      receiptTotals.toReview += totalCents
      tell('Receipts to review in the app. They do not count in the budget until you confirm them', `${page.title}, ${formatMoney(totalCents)}: ${result ? result.message : isPartlyOther ? 'Notion says it is not all groceries, so choose its budget' : 'no groceries on it, so choose its budget'}`)
    }
  }

  const past = shopDays.filter((day) => day < today)
  if (past.length > 0) tell('Old shopping lists', `${past.length} came over. Notion kept only what was bought, so “planned” on these is not what you first planned.`)

  // Prices paid that are on no confirmed receipt

  for (const item of groceries) {
    const boughtOn = dayOf(item, 'Shopping date')
    const cents = centsOf(item, 'Actual price CAD')
    if (!boughtOn || cents === null || onReceipt.has(item.id)) continue
    const kilograms = numberOf(item, 'Weight (kg)')
    const { amount, unit } = parseQuantity(textOf(item, 'Quantity'))
    const storeId = storeIds.get(textOf(item, 'Store'))
    db.insert(schema.pricePoint).values({
      householdId: actor.householdId,
      id: item.id,
      foodKey: foodKey(item.title),
      name: item.title,
      storeId: storeId ?? null,
      boughtOn,
      cents: !kilograms && amount && amount > 1 && isCountable(unit) ? Math.round(cents / amount) : cents,
      quantity: textOf(item, 'Quantity'),
      weightGrams: kilograms ? Math.round(kilograms * 1000) : null,
      unitPriceCents: centsOf(item, 'Unit price (CAD/kg)'),
      source: textOf(item, 'Price source'),
    }).run()
  }

  // Notion's inventory is from before the last shopping day, so it replaces whatever was bought earlier
  // and what was bought that day is added to it.

  const lastShop = groceries.filter((g) => isYes(g, 'Purchased')).flatMap((g) => dayOf(g, 'Shopping date') ?? []).sort().at(-1)
  const countedAt = lastShop ? Math.min(timeOn(lastShop, 8), now) : now
  const boughtSince = new Set(db.select().from(schema.pantryMovement).where(and(eq(schema.pantryMovement.kind, 'bought'), gte(schema.pantryMovement.at, countedAt))).all().map((m) => m.pantryItemId))
  for (const item of read(db, actor, 'pantry', {}, now).items) if (!boughtSince.has(item.id)) run(null, 'removePantryItem', { pantryItemId: item.id })
  if (boughtSince.size > 0) tell('Pantry', `What you bought on ${longDate(lastShop!)} or later was added to Notion’s inventory. Have a quick look through it.`)
  const stocked = new Set<string>()
  let uncounted = 0
  for (const item of inventory) {
    const stock = textOf(item, 'Stock')
    const level = stock === 'Out' ? 'out' : stock === 'Low' ? 'low' : 'in'
    const food = foodKey(item.title)
    if (!food || stocked.has(food)) {
      tell('Pantry items that were left out', `${item.title || 'An item with no name'}: ${food ? 'it is in Notion twice' : 'no name'}`)
      continue
    }
    stocked.add(food)
    const isCounted = !isStaple(item.title)
    if (isCounted && level === 'out') continue
    const quantity = textOf(item, 'Quantity')
    const { amount, unit } = parseQuantity(quantity)
    const count = amount !== null && amount >= 1 && isCountable(unit) ? Math.min(99, Math.floor(amount)) : null
    if (isCounted && count === null) uncounted++
    const { pantryItemId } = run(item, 'addPantryItem', {
      name: item.title.slice(0, 120),
      place: PLACES.find((p) => p === textOf(item, 'Location')),
      trackBy: isCounted ? 'dinners' : 'level',
      ...(isCounted ? { dinnersLeft: count ?? 1 } : { level }),
    }, countedAt)
    const note = [quantity, textOf(item, 'Notes')].filter(Boolean).join('. ')
    if (note) run(item, 'updatePantryItem', { pantryItemId, note })
    imported['Food Inventory']++
  }

  for (const day of shopDays) if (day >= today) run(null, 'finishTrip', { tripId: tripIds.get(day)!, isDone: false })
  if (uncounted > 0) tell('Pantry', `${uncounted} items have no number in Notion, so they count as enough for one dinner.`)

  for (const name of DATABASE_NAMES) {
    const rows = notion.rows[name]
    if (notion.pages[name].length === 0) tell('Missing from the export', `${name}: no pages found`)
    else if (rows !== undefined && rows > notion.pages[name].length) tell('Missing from the export', `${name}: the table has ${rows} rows, but only ${notion.pages[name].length} pages are there. Export again with “Include subpages” on`)
  }
  return { counts: DATABASE_NAMES.map((name) => ({ name, found: notion.pages[name].length, imported: imported[name] })), receiptTotals, notes: [...notes] }
}

/**
 * A trial run works on a copy and throws it away, so it can be done while the app is in use. The real
 * one makes a backup first, and either everything is saved or nothing is.
 */
export async function runImport({ folder, dataDir, backups, migrationsDir, isDryRun, now = Date.now() }: { folder: string; dataDir: string; backups: string; migrationsDir: string; isDryRun: boolean; now?: number }) {
  if (!existsSync(folder)) throw new RuleError('not-found', `There is no folder at ${folder}.`)
  const notion = readExport(folder)
  if (DATABASE_NAMES.every((name) => notion.pages[name].length === 0)) throw new RuleError('no-pages', 'No Notion pages were found there. Unzip the export first, and make sure it was exported as “Markdown & CSV” with “Include subpages” on.')

  if (isDryRun) {
    const copy = mkdtempSync(path.join(tmpdir(), 'planner-import-'))
    try {
      const { file } = await backup({ dataDir, to: copy, keep: 1, now })
      const db = openDatabase(file)
      try {
        migrateDatabase(db, migrationsDir)
        return { report: await importNotion(db, copy, notion, now), backupFile: null }
      } finally {
        db.sqlite.close()
      }
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
  }

  const file = path.join(dataDir, 'planner.db')
  if (existsSync(file) && isInUse(file)) throw new RuleError('in-use', 'The app is still running. Stop it first, then import. A trial run with --dry-run works while it runs.')
  const db = openDatabase(file)
  try {
    migrateDatabase(db, migrationsDir)
    // Before the backup, so a refused second import cannot push out the first one's.
    newHouseholdMember(db)
    const { file: backupFile } = await backup({ dataDir, to: backups, keep: 30, now })
    db.sqlite.exec('BEGIN IMMEDIATE')
    try {
      const report = await importNotion(db, dataDir, notion, now)
      db.sqlite.exec('COMMIT')
      return { report, backupFile }
    } catch (error) {
      db.sqlite.exec('ROLLBACK')
      throw error
    }
  } finally {
    db.sqlite.close()
  }
}
