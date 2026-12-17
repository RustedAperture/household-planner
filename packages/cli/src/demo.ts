import { randomUUID } from 'node:crypto'
import { actorFor, change, createHousehold, makePhoneCode, read, redeemInvite, type Actor, type MutationInputs, type MutationName } from '@planner/core'
import { addDays, dayIn, type PrepAhead } from '@planner/core/domain'
import { schema, type Database } from '@planner/database'

const TIME_ZONE = 'America/Toronto'
const DAY = 24 * 60 * 60_000

type Part = [food: string, amount: number | null, unit?: string]
type DemoStep = string | [text: string, minutes: number]

const DINNERS: { name: string; type: 'Protein' | 'Vegetarian protein' | 'Vegetarian' | 'Carb'; source?: string; tags: string[]; parts: Part[]; steps: DemoStep[]; note?: string; prepAhead?: PrepAhead; side?: { name: string; parts: Part[]; steps: DemoStep[] } }[] = [
  { name: 'Creamy mushroom pasta', tags: ['Italian', 'Quick'], type: 'Vegetarian', source: 'Example Kitchen', note: 'Good with extra pepper.', parts: [['Mushrooms', 300, 'g'], ['Cooking cream', 185, 'mL'], ['Vegetable stock', 125, 'mL'], ['Parmesan', 30, 'g'], ['Butter', 30, 'g'], ['Garlic', 2, 'clove'], ['Fettuccine', 160, 'g'], ['Parsley', null]], steps: [['Brown 300 g mushrooms in 30 g butter over high heat, then add 2 cloves garlic.', 5], 'Meanwhile, boil 160 g fettuccine for one minute less than the package says.', ['Add 125 mL vegetable stock, 185 mL cooking cream and 30 g Parmesan. Simmer.', 2], 'Toss in the pasta and top with parsley.'] },
  { name: 'Greek lemon chicken', tags: ['Greek'], prepAhead: { kind: 'overnight' }, type: 'Protein', source: 'Example Kitchen', parts: [['Chicken legs', 1, 'pack'], ['Yellow potatoes', 600, 'g'], ['Lemons', 2], ['Garlic', 4, 'clove'], ['Olive oil', 3, 'tbsp']], steps: ['Marinate the chicken in the lemon juice, garlic and olive oil overnight.', 'Heat the oven to 220 °C.', ['Toss the chicken and 600 g potatoes with 3 tbsp olive oil, the lemon juice and 4 cloves garlic. Roast.', 50]] },
  { name: 'Tofu steak with mushroom sauce', tags: ['Asian', 'Quick'], type: 'Vegetarian protein', source: 'Sample Cooks', parts: [['Firm tofu', 1, 'pack'], ['Mushrooms', 150, 'g'], ['Green onions', 1, 'bunch'], ['Soy sauce', 2, 'tbsp'], ['Rice', 1, 'cup']], steps: [['Press the tofu, then fry it until golden.', 8], 'Cook 150 g mushrooms with 2 tbsp soy sauce and pour over.', 'Serve with rice and green onions.'] },
  { name: 'Spaghetti aglio e olio', tags: ['Italian', 'Quick'], type: 'Carb', source: 'Sample Cooks', parts: [['Spaghetti', 200, 'g'], ['Garlic', 6, 'clove'], ['Olive oil', 4, 'tbsp'], ['Parsley', 1, 'bunch']], steps: ['Boil 200 g spaghetti.', ['Gently cook 6 cloves garlic in 4 tbsp olive oil.', 4], 'Toss together with the parsley.'] },
  { name: 'Black bean enchiladas', tags: ['Mexican'], type: 'Vegetarian', parts: [['Black beans', 1, 'can'], ['Corn tortillas', 6], ['Cheddar', 150, 'g'], ['Enchilada sauce', 1, 'can'], ['Sour cream', null]], steps: ['Fill 6 corn tortillas with the beans and half the cheese.', ['Cover with the sauce and 150 g cheddar. Bake.', 25]] },
  { name: 'Eggplant Parmesan', tags: ['Italian'], type: 'Vegetarian', source: 'Example Kitchen', parts: [['Eggplant', 1], ['Canned tomatoes', 1, 'can'], ['Parmesan', 60, 'g'], ['Mozzarella', 200, 'g'], ['Panko', 1, 'cup']], steps: ['Coat the eggplant in panko and bake until crisp.', ['Layer with the tomatoes, 200 g mozzarella and 60 g Parmesan. Bake.', 30]] },
  { name: 'Chicken katsu with cabbage', tags: ['Asian'], type: 'Protein', source: 'Sample Cooks', parts: [['Chicken breasts', 400, 'g'], ['Panko', 1, 'cup'], ['Eggs', 1], ['Green cabbage', 1], ['Tonkatsu sauce', 1, 'bottle']], steps: ['Coat 400 g chicken breasts in egg and panko.', ['Fry until golden.', 8], 'Serve with shredded cabbage and sauce.'] },
  { name: 'Chana masala', tags: ['Indian'], type: 'Vegetarian', source: 'Example Kitchen', parts: [['Chickpeas', 2, 'can'], ['Canned tomatoes', 1, 'can'], ['Onions', 1], ['Garlic', 3, 'clove']], steps: ['Cook the onion and 3 cloves garlic until soft.', ['Add 2 cans chickpeas and the tomatoes. Simmer.', 20]], side: { name: 'Warm naan', parts: [['Naan', 1, 'pack']], steps: [['Warm the naan in the oven.', 5]] } },
  { name: 'Beef ragù with pappardelle', tags: ['Italian'], type: 'Carb', parts: [['Ground beef', 500, 'g'], ['Pappardelle', 250, 'g'], ['Canned tomatoes', 1, 'can'], ['Parmesan', 30, 'g']], steps: [['Brown 500 g ground beef, add the tomatoes and simmer.', 45], 'Toss with 250 g pappardelle and Parmesan.'] },
  { name: 'Tomato, egg and tofu stir-fry', tags: ['Asian', 'Quick'], type: 'Vegetarian protein', parts: [['Tomatoes', 3], ['Eggs', 4], ['Firm tofu', 1, 'pack'], ['Green onions', 1, 'bunch']], steps: ['Scramble 4 eggs softly and set aside.', 'Cook 3 tomatoes and the tofu, then fold the eggs back in.'] },
]

const PRICES: Record<string, [store: number, cents: number]> = {
  Mushrooms: [0, 399], 'Cooking cream': [0, 488], 'Vegetable stock': [0, 350], Parmesan: [0, 1449], Fettuccine: [0, 299], Parsley: [0, 249], 'Chicken legs': [1, 1317], 'Yellow potatoes': [2, 599], Lemons: [0, 178],
  'Firm tofu': [0, 650], 'Green onions': [0, 350], Spaghetti: [0, 299], 'Black beans': [2, 150], 'Corn tortillas': [0, 350], Cheddar: [2, 499], 'Enchilada sauce': [0, 499], 'Sour cream': [2, 296], Eggplant: [0, 350], 'Canned tomatoes': [2, 498], Mozzarella: [0, 599],
  'Chicken breasts': [2, 1094], 'Green cabbage': [1, 330], 'Tonkatsu sauce': [0, 800], Chickpeas: [0, 300], Naan: [0, 500], 'Ground beef': [1, 1150], Pappardelle: [0, 450], Tomatoes: [0, 320], Onions: [0, 99],
}

/** A made-up household with a plan, a list and some receipts, for trying the app. No real records. */
export function makeDemo(db: Database, now = Date.now()) {
  const today = dayIn(TIME_ZONE, now)
  const { householdId, code } = createHousehold(db, { name: 'Maple house', timeZone: TIME_ZONE }, now)
  const personFor = (inviteCode: string, name: string): Actor => actorFor(db, redeemInvite(db, inviteCode, { userId: randomUUID(), name, email: `${name.toLowerCase()}@example.com` }, now))!
  const alex = personFor(code, 'Alex')
  const run = <N extends MutationName>(name: N, input: MutationInputs[N], at = now, actor = alex): any => {
    const result = change(db, actor, { id: randomUUID(), name, input }, at)
    if (!result.ok) throw new Error(`${name}: ${result.message}`)
    return result.value
  }
  const sam = personFor(run('createInvite', {}).code, 'Sam')

  const groceries = db.select().from(schema.budgetCategory).get()!.id
  const period = read(db, alex, 'budget', {}, now).current
  const pets = randomUUID()
  const leisure = randomUUID()
  run('setBudgets', { fromPeriod: '2000-01-1', amounts: [{ categoryId: groceries, cents: 250_00 }] })
  run('addBudget', { categoryId: leisure, name: 'Leisure', cents: 60_00, fromPeriod: '2000-01-1' })
  run('addBudget', { categoryId: pets, name: 'Pets', cents: 40_00, fromPeriod: '2000-01-1' })
  const lenderId = randomUUID()
  run('saveLender', { lenderId, name: 'Example Bank' })
  const card = db.select().from(schema.paymentCard).get()!
  run('saveCard', { cardId: card.id, name: 'Everyday card', isUsual: true, kind: 'credit', lenderId })
  const stores = ['Corner Market', 'Green Grocer', 'Value Foods'].map((name, i) => {
    const storeId = randomUUID()
    run('saveStore', { storeId, name, bestFor: ['Fresh produce', 'First choice for meat', 'Sales'][i]!, loyalty: i === 0 ? 'Points card' : '' })
    return storeId
  })
  // The money plan: last month is set up by hand, and this month copies it, so one bill waits for review.
  const unionId = randomUUID()
  run('saveLender', { lenderId: unionId, name: 'Sample Credit Union' })
  run('saveCard', { cardId: randomUUID(), name: 'Chequing', kind: 'debit' })
  const travelCard = randomUUID()
  run('saveCard', { cardId: travelCard, name: 'Travel card', kind: 'credit', lenderId: unionId })
  const charging = randomUUID()
  run('addBudget', { categoryId: charging, name: 'Car charging', cents: 30_00, fromPeriod: '2000-01-1' })
  run('setBudgetRoles', { grocery: groceries, leisure, pet: pets, charging, homeChargerStoreId: null })
  const { current: thisMonth, previous: lastMonth } = read(db, alex, 'budgetPlan', {}, now)
  run('startMonth', { month: lastMonth })
  const version = (month: string) => read(db, alex, 'budgetPlan', { month }, now).plan!.version
  const rows: [half: 1 | 2, kind: 'income' | 'bill' | 'saving', name: string, day: number, cents: number, isReviewedMonthly?: boolean][] = [
    [1, 'income', 'Pay', 1, 2400_00], [2, 'income', 'Pay', 15, 2400_00], [1, 'bill', 'Rent', 1, 1500_00], [1, 'saving', 'Emergency fund', 2, 200_00], [2, 'bill', 'Phone', 20, 65_00, true], [2, 'bill', 'Internet', 22, 70_00],
  ]
  for (const [half, kind, name, day, cents, isReviewedMonthly] of rows) run('saveBudgetRow', { month: lastMonth, version: version(lastMonth), rowId: randomUUID(), half, kind, name, day, cents, isReviewedMonthly })
  run('saveMonthPlan', { month: lastMonth, version: version(lastMonth), advanceCardId: card.id, chargingCardId: travelCard, split: { savings: 6000, travel: 2000, debt: 2000 }, debtSplit: [{ lenderId, weight: 7000 }, { lenderId: unionId, weight: 3000 }], goalCents: 5000_00, lowCents: 1000_00, openings: { general: 3000_00, investment: 10000_00, travel: 800_00 } })
  run('startMonth', { month: thisMonth })
  run('savePreferredItem', { preferredItemId: randomUUID(), name: 'Olive oil', prefer: ['Sunny Grove'], avoid: ['Plain Label'] })
  run('setWeeklyPlan', { dinnersPerWeek: { Protein: 2, 'Vegetarian protein': 1, Vegetarian: 2, Carb: 2 }, gymDays: ['Monday', 'Wednesday', 'Friday'], favouriteSources: ['Example Kitchen', 'Sample Cooks'] })
  run('setAgentNote', { note: 'Two adults. Buy meat in bulk when it’s on sale.' })

  const addRecipe = (name: string, parts: Part[], steps: DemoStep[], more: { source?: string; servings?: number; tags?: string[]; prepAhead?: PrepAhead } = {}): string => {
    const recipeId = randomUUID()
    const recipe = { ingredients: parts.map(([food, amount, unit = '']) => ({ food, amount, unit })), steps: steps.map((s) => (typeof s === 'string' ? { text: s } : { text: s[0], minutes: s[1] })) }
    run('addRecipe', { recipeId, name, ...more, recipe })
    return recipeId
  }
  const made = DINNERS.map(({ name, type, source = '', tags, parts, steps, note = '', prepAhead, side }) => {
    const dinnerId = randomUUID()
    const recipes = [{ label: 'Main', recipeId: addRecipe(name, parts, steps, { source, prepAhead }) }, ...(side ? [{ label: 'Side', recipeId: addRecipe(side.name, side.parts, side.steps) }] : [])]
    run('addDinner', { dinnerId, name, type, tags, note, recipes })
    return { dinnerId, recipes }
  })
  const dinners = made.map((d) => d.dinnerId)
  const peanut = addRecipe('Peanut sauce', [['Peanut butter', 125, 'mL'], ['Soy sauce', 60, 'mL'], ['Limes', 2]], ['Whisk 125 mL peanut butter with 60 mL soy sauce and the juice of 2 limes.'], { servings: 8, tags: ['Sauce'] })
  const dressing = addRecipe('Yogurt dressing', [['Yogurt', 125, 'mL'], ['Lemons', 1]], ['Stir 125 mL yogurt with the juice of 1 lemon.'], { servings: 2, tags: ['Sauce'] })
  const pizza = randomUUID()
  run('addEasyDinner', { dinnerId: pizza, name: 'Frozen pizza', brands: ['Oven King'], keepOnHand: 1, atHome: 2 })

  const priceList = (tripId: string, at: number) => {
    for (const item of read(db, alex, 'shopping', { tripId }, at).items) {
      const [store, cents] = PRICES[item.name] ?? [0, null]
      run('updateItem', { itemId: item.id, storeId: stores[store]!, quotedCents: cents }, at)
    }
  }
  const receipt = (store: string, boughtOn: string, lines: MutationInputs['saveReceipt']['lines'], extra: Partial<MutationInputs['saveReceipt']> = {}, at = now) => {
    const receiptId = randomUUID()
    const taxCents = extra.taxCents ?? 0
    run('saveReceipt', { receiptId, store, boughtOn, lines, totalCents: lines.reduce((sum, l) => sum + l.cents, 0) + taxCents, ...extra }, at)
    return receiptId
  }
  const confirm = (receiptId: string, at = now) => run('confirmReceipt', { receiptId, version: read(db, alex, 'receipt', { receiptId }, at).version }, at)

  // The last trip: five dinners cooked and rated, with its receipts. One receipt still needs a look.
  const lastShop = addDays(today, -14)
  const lastDay = now - 14 * DAY
  const cookedIds = dinners.slice(0, 5).map((dinnerId, i): string => run('planDinner', { day: addDays(lastShop, i + 1), dinnerId }, lastDay).plannedId)
  run('planDinner', { day: addDays(today, -1), dinnerId: dinners[5]! }, lastDay)
  const lastTrip = randomUUID()
  run('createTrip', { tripId: lastTrip, shopOn: lastShop, firstDinner: addDays(lastShop, 1), lastDinner: addDays(today, -1) }, lastDay)
  priceList(lastTrip, lastDay)
  run('addItem', { tripId: lastTrip, itemId: randomUUID(), name: 'Olive oil', amount: 500, unit: 'mL', storeId: stores[0], quotedCents: 8_99 }, lastDay)
  run('addItem', { tripId: lastTrip, itemId: randomUUID(), name: 'Potato chips', amount: 2, unit: '', storeId: stores[2], quotedCents: 5_98 }, lastDay)
  const inStore = lastDay + 60 * 60_000
  const lastItems = read(db, alex, 'shopping', { tripId: lastTrip }, inStore).items
  lastItems.forEach((item, i) => run('tickItem', { itemId: item.id, seen: [] }, inStore, i % 2 === 0 ? alex : sam))
  const linesAt = (store: number, skip: string[] = []) =>
    lastItems.filter((i) => i.storeId === stores[store] && i.quotedCents !== null && !skip.includes(i.name)).map((i, n) => ({ name: i.name, cents: i.quotedCents! + [0, -40, 0, 25][n % 4]! }))
  const bulk = receipt('Corner Market', lastShop, [...linesAt(0, ['Olive oil', 'Parmesan']), { name: 'Olive oil', amount: 3, unit: 'L', cents: 36_00 }, { name: 'Grana Padano', cents: 11_99 }, { name: 'Salted potato chips', cents: 1_99 }, { name: 'Salted potato chips', cents: 1_99 }, { name: 'Oranges', cents: 3_59 }], {}, inStore)
  const bulkLines = read(db, alex, 'receipt', { receiptId: bulk }, inStore).lines
  run('updateReceiptLine', { lineId: bulkLines.find((l) => l.name === 'Olive oil')!.id, splitPeriods: 4 }, inStore)
  run('updateReceiptLine', { lineId: bulkLines.find((l) => l.name === 'Grana Padano')!.id, tripItemId: lastItems.find((i) => i.name === 'Parmesan')!.id, kind: 'substitution' }, inStore)
  confirm(bulk, inStore)
  confirm(receipt('Green Grocer', lastShop, linesAt(1), {}, inStore), inStore)
  receipt('Value Foods', lastShop, [...linesAt(2, ['Potato chips']), { name: 'Barbecue potato chips', cents: 2_99 }, { name: 'Ketchup potato chips', cents: 2_99 }], {}, inStore)
  // Cheaper than on this trip's list, and eaten since.
  const between = receipt('Green Grocer', addDays(today, -7), [{ name: 'Mushrooms', cents: 2_99 }], { tripId: null }, now - 7 * DAY)
  run('updateReceiptLine', { lineId: read(db, alex, 'receipt', { receiptId: between }, now - 7 * DAY).lines[0]!.id, covers: 0 }, now - 7 * DAY)
  confirm(between, now - 7 * DAY)
  cookedIds.forEach((plannedId, i) => {
    const then = lastDay + (i + 1) * DAY
    run('markCooked', { plannedId }, then)
    const stars = [4, 5, 3, 4, 4][i]!
    run('rateDinner', { plannedId, ratings: Object.fromEntries(made[i]!.recipes.map((r) => [r.recipeId, stars])), note: i === 0 ? 'Both enjoyed it.' : '' }, then)
  })
  run('finishTrip', { tripId: lastTrip, isDone: true }, lastDay + DAY)

  // This trip: shopping today, dinners for the next 13 days.
  ;[0, 2, 1, 3, 5, 4, 6, 7, 9, 8].forEach((index, i) => run('planDinner', { day: addDays(today, i + 1), dinnerId: dinners[index]! }))
  run('planDinner', { day: today, dinnerId: pizza })
  const pasta = made[0]!
  run('setRecipes', { dinnerId: pasta.dinnerId, scope: 'all', recipes: [...pasta.recipes, { label: 'Sauce', recipeId: dressing }] })
  run('makeBatch', { batchId: randomUUID(), recipeId: peanut })
  const tomorrow = run('planDinner', { day: addDays(today, 1), dinnerId: pasta.dinnerId }).plannedId
  run('setRecipes', { dinnerId: pasta.dinnerId, plannedId: tomorrow, scope: 'day', recipes: [...pasta.recipes, { label: 'Sauce', recipeId: dressing }, { label: 'Sauce', recipeId: peanut }] })
  for (const name of ['Butter', 'Soy sauce', 'Rice', 'Garlic', 'Milk']) run('addPantryItem', { name, level: name === 'Milk' ? 'low' : 'in' })
  run('addPantryItem', { name: 'Chicken breasts', place: 'Freezer', dinnersLeft: 1 })
  const snack = (name: string) => run('saveUsual', { usualId: randomUUID(), area: 'Snacks', name })
  const breakfast = (name: string, recipes: { label: string; name: string; servings?: number; parts: Part[]; steps?: string[] }[]) =>
    run('saveUsual', {
      usualId: randomUUID(),
      area: 'Breakfast',
      name,
      recipes: recipes.map((r) => ({
        label: r.label,
        recipeId: randomUUID(),
        new: { name: r.name, servings: r.servings, recipe: { ingredients: r.parts.map(([food, amount, unit = '']) => ({ food, amount, unit })), steps: (r.steps ?? []).map((text) => ({ text })) } },
      })),
    })
  const single = (name: string, foods: string[]) => breakfast(name, [{ label: 'Main', name, parts: foods.map((food): Part => [food, null]) }])
  single('Salmon bagel', ['Bagels', 'Cream cheese', 'Smoked salmon'])
  single('Egg bagel', ['Bagels', 'Eggs', 'Bacon', 'Lettuce', 'Tomatoes'])
  single('Yogurt bowl', ['Yogurt', 'Berries', 'Granola'])
  single('Cereal', ['Cereal'])
  breakfast('Pancake breakfast', [
    { label: 'Main', name: 'Pancakes', servings: 4, parts: [['Flour', 200, 'g'], ['Milk', 300, 'ml'], ['Eggs', 2], ['Butter', 20, 'g']], steps: ['Whisk 200 g flour, 300 ml milk and 2 eggs into a smooth batter.', 'Fry in 20 g butter until golden on both sides.'] },
    { label: 'Side', name: 'Fruit salad', parts: [['Apples', 2], ['Berries', 150, 'g']], steps: ['Chop the apples and toss with the berries.'] },
  ])
  for (const name of ['Popcorn', 'Potato chips', 'Trail mix']) snack(name)
  for (const name of ['Bagels', 'Cream cheese', 'Cereal', 'Popcorn']) run('addPantryItem', { name, trackBy: 'level', level: 'in' })

  const tripId = randomUUID()
  run('createTrip', { tripId, shopOn: today, firstDinner: addDays(today, 1), lastDinner: addDays(today, 13) })
  priceList(tripId, now)
  const extras: [string, number, number | null][] = [['Milk', 0, 500], ['Bread', 0, null], ['Eggs', 2, 499], ['Potato chips', 2, 299]]
  for (const [name, store, quotedCents] of extras) run('addItem', { tripId, itemId: randomUUID(), name, storeId: stores[store], quotedCents }, now, sam)

  // Other receipts from today, which belong to no trip.
  confirm(receipt('Book Nook', today, [{ name: 'Board game', cents: 24_99, isTaxed: true }], { tripId: null, categoryId: leisure, taxCents: 3_25 }))
  receipt('Green Grocer', today, [{ rawText: 'BBQ CHKN SNK', name: 'Barbecue chicken snack', isNameUnsure: true, cents: 1_69, isTaxed: true }, { name: 'Pears', cents: 2_52 }, { name: 'Frozen berries', cents: 3_99 }], { tripId: null, taxCents: 22 })
  receipt('Value Foods', today, [{ name: 'Pet food', cents: 18_50, isTaxed: true, categoryId: pets }], { tripId: null, taxCents: 2_41 })

  const codes = [alex, sam].map((p, i) => ({ name: ['Alex', 'Sam'][i]!, code: makePhoneCode(db, `${['alex', 'sam'][i]}@example.com`, now, DAY).code, userId: p.userId }))
  return { householdId, tripId, codes, period }
}
