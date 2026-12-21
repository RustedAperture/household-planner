import { sql } from 'drizzle-orm'
import { foreignKey, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { user } from './auth-schema'

export * from './auth-schema'

const bool = (name: string) => integer(name, { mode: 'boolean' })
const json = <T>(name: string) => text(name, { mode: 'json' }).$type<T>()
/** Milliseconds since 1970. Calendar days are text, YYYY-MM-DD. Money is integer cents. */
const time = (name: string) => integer(name)

/** How long before dinner to start: the night before, or this many hours (over 1, up to 72, in halves). */
export type PrepAhead = { kind: 'overnight' } | { kind: 'hours'; hours: number }
/** Exact adds up to the amount with two real measures. Loose shows the nearest single measure. */
export type Measures = 'exact' | 'loose'

export interface AgentAccess {
  dinners: boolean
  shopping: boolean
  receipts: boolean
  pantry: boolean
  settings: boolean
}

export const household = sqliteTable('household', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  timeZone: text('time_zone').notNull(),
  /** Goes up by one with every change, so a device can tell that it is behind. */
  rev: integer('rev').notNull().default(0),
  firstPeriodDay: integer('first_period_day').notNull().default(1),
  secondPeriodDay: integer('second_period_day').notNull().default(14),
  dinnersPerWeek: json<Record<'Protein' | 'Vegetarian protein' | 'Vegetarian' | 'Carb', number>>('dinners_per_week').notNull(),
  gymDays: json<string[]>('gym_days').notNull(),
  favouriteSources: json<string[]>('favourite_sources').notNull(),
  /** The ones on show, in order. Null until someone changes the usual ones. */
  departmentOrder: json<string[]>('department_order'),
  /** Departments the household added that hold no food. Kept when one is taken out, so its items stay out of the pantry. */
  nonFoodDepartments: json<string[]>('non_food_departments').notNull().default([]),
  agentAccess: json<AgentAccess>('agent_access').notNull(),
  agentNote: text('agent_note').notNull().default(''),
  /** Minutes after midnight, in the household's time zone. */
  dinnerTime: integer('dinner_time').notNull().default(1080),
  usualServings: integer('usual_servings'),
  createdAt: time('created_at').notNull(),
})

const householdId = () =>
  text('household_id')
    .notNull()
    .references(() => household.id)

/**
 * Household tables are keyed by household and id, and link to each other by both, so SQLite itself
 * refuses a link to another household's row.
 */
const key = (t: { householdId: AnySQLiteColumn; id: AnySQLiteColumn }) => primaryKey({ columns: [t.householdId, t.id] })
const link = (
  t: { householdId: AnySQLiteColumn },
  column: AnySQLiteColumn,
  parent: () => { householdId: AnySQLiteColumn; id: AnySQLiteColumn },
) => {
  const p = parent()
  return foreignKey({ columns: [t.householdId, column], foreignColumns: [p.householdId, p.id] })
}

export const member = sqliteTable(
  'member',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    userId: text('user_id').notNull().references(() => user.id),
    name: text('name').notNull(),
    /** Picks the fixed colour of the person's initial. */
    position: integer('position').notNull(),
    theme: text('theme').notNull().default('Green'),
    mode: text('mode').notNull().default('Match phone'),
    weekStart: text('week_start').notNull().default('Shopping day'),
    joinedAt: time('joined_at').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), uniqueIndex('member_active_user').on(t.userId).where(sql`removed_at is null`)],
)

export const invite = sqliteTable(
  'invite',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    codeHash: text('code_hash').notNull().unique(),
    kind: text('kind', { enum: ['person', 'phone'] }).notNull(),
    /** The person a new-phone code belongs to. */
    userId: text('user_id').references(() => user.id),
    createdBy: text('created_by'),
    expiresAt: time('expires_at').notNull(),
    usedAt: time('used_at'),
  },
  (t) => [key(t)],
)

export const mutationLog = sqliteTable(
  'mutation_log',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    userId: text('user_id').notNull(),
    /** Set when an agent made the change for this person. */
    agentId: text('agent_id'),
    name: text('name').notNull(),
    inputHash: text('input_hash').notNull(),
    result: json<unknown>('result').notNull(),
    isOk: bool('is_ok').notNull(),
    rev: integer('rev').notNull(),
    at: time('at').notNull(),
    receivedAt: time('received_at').notNull(),
    undoneBy: text('undone_by'),
  },
  (t) => [key(t), index('mutation_log_rev').on(t.householdId, t.rev)],
)

export const changeLog = sqliteTable(
  'change_log',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    householdId: householdId(),
    mutationId: text('mutation_id').notNull(),
    userId: text('user_id').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    /** "*" holds the whole row when it was created. */
    field: text('field').notNull(),
    before: json<unknown>('before'),
    after: json<unknown>('after'),
    at: time('at').notNull(),
    rev: integer('rev').notNull(),
  },
  (t) => [
    index('change_log_entity').on(t.householdId, t.entity, t.entityId, t.field, t.seq),
    index('change_log_mutation').on(t.householdId, t.mutationId),
    index('change_log_rev').on(t.householdId, t.rev),
  ],
)

export const photo = sqliteTable(
  'photo',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    kind: text('kind', { enum: ['receipt', 'dinner'] }).notNull(),
    bytes: integer('bytes').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    /** The whole photo this one was cut from, so it can be cropped again without losing more of it. */
    originalId: text('original_id'),
    /** The day the phone says it was taken. It tells which of the dates a receipt's numbers can mean is right. */
    takenOn: text('taken_on'),
    createdBy: text('created_by').notNull(),
    createdAt: time('created_at').notNull(),
  },
  (t) => [key(t)],
)

// Settings

export const budgetCategory = sqliteTable(
  'budget_category',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    position: integer('position').notNull(),
    /** Food goes into the pantry and counts in the trip summary. Cat litter and gifts do not. */
    isFood: bool('is_food').notNull().default(false),
    /** Which part of the money plan this budget feeds. A tag on an existing budget, one budget per role. */
    role: text('role', { enum: ['grocery', 'leisure', 'pet', 'charging'] }),
    removedAt: time('removed_at'),
  },
  (t) => [key(t)],
)

/** The amount for each pay period from this one on, until a later row replaces it. */
export const budgetAmount = sqliteTable(
  'budget_amount',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    categoryId: text('category_id').notNull(),
    fromPeriod: text('from_period').notNull(),
    cents: integer('cents'),
  },
  (t) => [key(t), link(t, t.categoryId, () => budgetCategory), uniqueIndex('budget_amount_period').on(t.householdId, t.categoryId, t.fromPeriod)],
)

export const payPeriodStart = sqliteTable(
  'pay_period_start',
  {
    householdId: householdId(),
    /** The period's key, such as 2026-12-1. */
    id: text('id').notNull(),
    startsOn: text('starts_on').notNull(),
  },
  (t) => [key(t)],
)

export const paymentCard = sqliteTable(
  'payment_card',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    isUsual: bool('is_usual').notNull().default(false),
    position: integer('position').notNull(),
    /** Null until a person says. Never guessed, so old receipts on it stay incomplete rather than wrong. */
    kind: text('kind', { enum: ['debit', 'credit'] }),
    /** Who a credit method is paid back to. Checked by the changes, as SQLite cannot add a two-column link to an existing table. */
    lenderId: text('lender_id'),
    removedAt: time('removed_at'),
  },
  (t) => [key(t)],
)

/** A card or a loan that money is paid back to. */
export const lender = sqliteTable(
  'lender',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    position: integer('position').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t)],
)

/** Hundredths of a percent, so 4500 is 45%. */
export interface MonthSplit {
  targetPercent?: number
  savings: number
  travel: number
  debt: number
}

export interface Openings {
  general: number | null
  investment: number | null
  travel: number | null
  /** Months started before the house pool existed have none. */
  pool?: number | null
}

/** A month the household has planned, such as 2027-01. */
export const budgetMonth = sqliteTable(
  'budget_month',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    /** Goes up with every change to the plan, so a save made from an older screen is refused. */
    version: integer('version').notNull().default(1),
    advanceCardId: text('advance_card_id'),
    chargingCardId: text('charging_card_id'),
    split: json<MonthSplit>('split').notNull(),
    debtSplit: json<{ lenderId: string; weight: number }[]>('debt_split').notNull(),
    overageReductionCents: integer('overage_reduction_cents').notNull().default(0),
    /** Cash back redeemed on each lender's cards this month, taken off the purchases sent to it. */
    redemptions: json<{ lenderId: string; cents: number }[]>('redemptions').notNull().default([]),
    investmentCents: integer('investment_cents').notNull().default(0),
    goalCents: integer('goal_cents'),
    /** Net savings at or below this show fully red. */
    lowCents: integer('low_cents'),
    openings: json<Openings>('openings').notNull(),
    startedAt: time('started_at').notNull(),
    startedBy: text('started_by').notNull(),
  },
  (t) => [key(t), link(t, t.advanceCardId, () => paymentCard), link(t, t.chargingCardId, () => paymentCard)],
)

/** A dated line in one half of a planned month. */
export const budgetRow = sqliteTable(
  'budget_row',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    month: text('month').notNull(),
    half: integer('half').notNull(),
    kind: text('kind', { enum: ['income', 'reimbursement', 'bill', 'saving', 'aside', 'fromPool', 'correction', 'return'] }).notNull(),
    name: text('name').notNull(),
    day: integer('day').notNull(),
    /** Only a bank correction can be below zero. */
    cents: integer('cents').notNull(),
    /** Pay above the usual take-home, such as a temporary raise. January starts without it. */
    increaseCents: integer('increase_cents').notNull().default(0),
    isReviewedMonthly: bool('is_reviewed_monthly').notNull().default(false),
    /** Copied unseen this month. Its amount still counts. */
    isToReview: bool('is_to_review').notNull().default(false),
    position: integer('position').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), link(t, t.month, () => budgetMonth), index('budget_row_month').on(t.householdId, t.month)],
)

/** A person let one chat connection see income, balances and debt. Connections from before v3 have none. */
export const agentBudgetGrant = sqliteTable(
  'agent_budget_grant',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    userId: text('user_id').notNull(),
    clientId: text('client_id').notNull(),
    grantedBy: text('granted_by').notNull(),
    grantedAt: time('granted_at').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), index('agent_budget_grant_client').on(t.userId, t.clientId)],
)

export const store = sqliteTable(
  'store',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    bestFor: text('best_for').notNull().default(''),
    loyalty: text('loyalty').notNull().default(''),
    position: integer('position').notNull(),
    /** A store seen on a receipt, but not one the household chose to prefer. */
    isPreferred: bool('is_preferred').notNull().default(true),
    /** Charging here is on the utility bill, so it is shown but never paid again. */
    isHomeCharger: bool('is_home_charger').notNull().default(false),
    removedAt: time('removed_at'),
  },
  (t) => [key(t)],
)

export const preferredItem = sqliteTable(
  'preferred_item',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    foodKey: text('food_key').notNull(),
    prefer: json<string[]>('prefer').notNull(),
    avoid: json<string[]>('avoid').notNull(),
    isOnlyPreferred: bool('is_only_preferred').notNull().default(false),
    keepOnHand: integer('keep_on_hand').notNull().default(0),
    removedAt: time('removed_at'),
  },
  (t) => [key(t)],
)

/** Breakfasts and snacks the household picks from by mood. They are never planned by day. */
export const usual = sqliteTable(
  'usual',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    area: text('area', { enum: ['Breakfast', 'Snacks'] }).notNull(),
    name: text('name').notNull(),
    foodKey: text('food_key').notNull(),
    /** Snacks only: kinds of a snack, each needing its own things. Breakfasts have recipes instead. */
    kinds: json<{ name: string; foods: string[] }[]>('kinds').notNull(),
    /** A breakfast's recipes. Null on snacks. */
    recipes: json<DinnerRecipe[]>('recipes'),
    photoId: text('photo_id'),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), link(t, t.photoId, () => photo)],
)

// Dinners

export interface RecipeDocument {
  ingredients: { id: string; food: string; amount: number | null; unit: string; isOptional?: boolean }[]
  steps: { id: string; text: string; minutes?: number | null }[]
}

/** A sauce as it was used on one day, in a snapshot cooked before recipes moved: made with the dinner, or from a batch. */
export interface CookedSauce {
  sauceId: string
  name: string
  makes: number
  isFresh: boolean
  recipe: RecipeDocument
}

/** What was cooked before recipes moved into their own table. */
export interface OldCooked {
  name: string
  servings: number
  recipe: RecipeDocument
  sauces?: CookedSauce[]
}

export interface DinnerRecipe {
  recipeId: string
  /** Free text, such as Main, Side or Sauce. */
  label: string
}

export interface Leftover {
  recipeId: string
  place: 'Fridge' | 'Freezer'
  meals: number
}

export interface CookedRecipe {
  recipeId: string
  label: string
  name: string
  /** The part made fresh, already scaled to the day. */
  recipe: RecipeDocument
  /** Servings taken from a batch. */
  fromBatch: number
  /** Ready-made food needed beyond the stock recorded when this was cooked. */
  readyMadeShortfall?: { foodKey: string; meals: number }
}

export interface Cooked {
  name: string
  servings: number
  recipes: CookedRecipe[]
}

export const RECIPE_CATEGORIES = ['Protein', 'Vegetarian protein', 'Vegetarian', 'Carb', 'Easy'] as const

export const recipe = sqliteTable(
  'recipe',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    category: text('category', { enum: RECIPE_CATEGORIES }),
    preferredItemId: text('preferred_item_id'),
    /** What the recipe is written for. */
    servings: real('servings').notNull().default(2),
    source: text('source').notNull().default(''),
    sourceUrl: text('source_url').notNull().default(''),
    isOwn: bool('is_own').notNull().default(false),
    recipe: json<RecipeDocument>('recipe').notNull(),
    /** Kept the first time the recipe is changed, so the household can always see it. */
    original: json<{ recipe: RecipeDocument; servings: number }>('original'),
    note: text('note').notNull().default(''),
    tags: json<string[]>('tags').notNull().default([]),
    photoId: text('photo_id'),
    /** Null when the recipe needs no early start. */
    prepAhead: json<PrepAhead>('prep_ahead'),
    /** How cups and spoons are shown: as exact pairs or as the nearest single size. */
    measures: text('measures').$type<Measures>().notNull().default('loose'),
    createdAt: time('created_at').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), link(t, t.photoId, () => photo)],
)

export const dinner = sqliteTable(
  'dinner',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    type: text('type', { enum: RECIPE_CATEGORIES }).notNull(),
    /** The usual servings for a planned day. */
    servings: real('servings').notNull().default(2),
    /** In order. An easy dinner has no Main, but can list recipes such as a sauce. */
    recipes: json<DinnerRecipe[]>('recipes').notNull().default([]),
    note: text('note').notNull().default(''),
    /** Cuisine and anything else the household finds dinners by. */
    tags: json<string[]>('tags').notNull().default([]),
    photoId: text('photo_id'),
    /** For an easy dinner: the item that holds its brands and how many to keep. */
    preferredItemId: text('preferred_item_id'),
    createdAt: time('created_at').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), link(t, t.photoId, () => photo), link(t, t.preferredItemId, () => preferredItem)],
)

export const plannedDinner = sqliteTable(
  'planned_dinner',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    day: text('day').notNull(),
    /** A legacy meal link. A day without this or a main recipe is eating out. */
    dinnerId: text('dinner_id'),
    servings: real('servings').notNull(),
    /** The recipes for this day only. Null follows the dinner. */
    recipes: json<DinnerRecipe[]>('recipes'),
    mainRecipeId: text('main_recipe_id'),
    mealSize: integer('meal_size'),
    /** Maximum portions to use from stock. Zero opts out. */
    stockLimits: json<Record<string, number>>('stock_limits'),
    leftovers: json<Leftover[]>('leftovers'),
    /** This day's edits to each recipe, keyed by recipe id. */
    dayChanges: json<Record<string, unknown>>('day_changes'),
    cookedAt: time('cooked_at'),
    cookedBy: text('cooked_by'),
    /** The exact version that was cooked, so later edits do not change history. Days cooked before recipes moved keep the old shape. */
    cooked: json<Cooked | OldCooked>('cooked'),
    /** The household said it was not cooked, so the app does not ask again. */
    isCookedAnswered: bool('is_cooked_answered').notNull().default(false),
    /** Stars for each recipe, keyed by recipe id. */
    ratings: json<Record<string, number>>('ratings'),
    /** Stars for an easy dinner, which has no recipe of its own. */
    rating: integer('rating'),
    note: text('note').notNull().default(''),
    /** From when a rating could have a photo. No longer shown, but not thrown away. */
    photoId: text('photo_id'),
    removedAt: time('removed_at'),
  },
  (t) => [
    key(t),
    link(t, t.dinnerId, () => dinner),
    link(t, t.photoId, () => photo),
    uniqueIndex('planned_dinner_day').on(t.householdId, t.day).where(sql`removed_at is null`),
  ],
)

/** A recipe made on its own and kept for later dinners. */
export const recipeBatch = sqliteTable(
  'recipe_batch',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    recipeId: text('recipe_id').notNull(),
    /** What it was made from, so a purchase that syncs late still counts it. */
    foods: json<string[]>('foods').notNull(),
    servings: real('servings').notNull(),
    madeAt: time('made_at').notNull(),
    madeBy: text('made_by').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), link(t, t.recipeId, () => recipe)],
)

// Pantry

export const pantryItem = sqliteTable(
  'pantry_item',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    /** Every food name this item answers to, such as "mushroom" and "cremini mushroom". */
    foodKeys: json<string[]>('food_keys').notNull(),
    place: text('place', { enum: ['Fridge', 'Freezer', 'Pantry', 'Other'] }).notNull(),
    trackBy: text('track_by', { enum: ['dinners', 'level'] }).notNull(),
    /** Worked out from the movements each time they change. Null means nobody knows yet. */
    dinnersLeft: integer('dinners_left'),
    level: text('level', { enum: ['in', 'low', 'out'] }),
    /**
     * A batch of that recipe; its dinnersLeft counts servings. Not linked in SQLite, which cannot add a
     * two-column link to an existing table, so the changes check it.
     */
    recipeId: text('recipe_id'),
    mealSize: integer('meal_size'),
    /** When someone saw it needs eating. Food bought after that makes it fresh again. */
    useSoonSince: time('use_soon_since'),
    note: text('note').notNull().default(''),
    /** When a person last said how much there is, or bought some. */
    checkedAt: time('checked_at'),
    removedAt: time('removed_at'),
  },
  (t) => [key(t)],
)

export const pantryMovement = sqliteTable(
  'pantry_movement',
  {
    householdId: householdId(),
    /** What caused it, such as item:ID, line:ID or cook:ID:ITEM. One cause has one movement, so repeats cannot add up. */
    id: text('id').notNull(),
    pantryItemId: text('pantry_item_id').notNull(),
    kind: text('kind', { enum: ['bought', 'cooked', 'counted', 'level'] }).notNull(),
    amount: integer('amount').notNull().default(0),
    level: text('level', { enum: ['in', 'low', 'out'] }),
    at: time('at').notNull(),
  },
  (t) => [key(t), link(t, t.pantryItemId, () => pantryItem), index('pantry_movement_item').on(t.householdId, t.pantryItemId, t.at)],
)

// Shopping

export const trip = sqliteTable(
  'trip',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    shopOn: text('shop_on').notNull(),
    firstDinner: text('first_dinner').notNull(),
    lastDinner: text('last_dinner').notNull(),
    doneAt: time('done_at'),
    createdAt: time('created_at').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), index('trip_day').on(t.householdId, t.shopOn)],
)

export const tripItem = sqliteTable(
  'trip_item',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    tripId: text('trip_id').notNull(),
    name: text('name').notNull(),
    foodKey: text('food_key').notNull(),
    amount: real('amount'),
    unit: text('unit').notNull().default(''),
    storeId: text('store_id'),
    department: text('department').notNull(),
    quotedCents: integer('quoted_cents'),
    priceSource: text('price_source').notNull().default(''),
    isOptional: bool('is_optional').notNull().default(false),
    covers: integer('covers').notNull().default(0),
    /** Made from the dinners, so making the list again may change it until a person does. */
    isFromPlan: bool('is_from_plan').notNull().default(false),
    /** A person took it off while a dinner needed it, so making the list again leaves it off. */
    isTurnedDown: bool('is_turned_down').notNull().default(false),
    /** What it was before someone swapped it, such as Bread for bagels. */
    swappedFrom: text('swapped_from'),
    addedBy: text('added_by').notNull(),
    createdAt: time('created_at').notNull(),
    position: integer('position').notNull(),
    mergedInto: text('merged_into'),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), link(t, t.tripId, () => trip), link(t, t.storeId, () => store), index('trip_item_trip').on(t.householdId, t.tripId)],
)

export const tripItemNeed = sqliteTable(
  'trip_item_need',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    tripItemId: text('trip_item_id').notNull(),
    /** A planned dinner's id, or a trip bake's. It has no link because it can point at either. */
    plannedDinnerId: text('planned_dinner_id').notNull(),
    /** The ingredient's own name, which can differ from what is bought. */
    foodKey: text('food_key').notNull(),
    amount: real('amount'),
    unit: text('unit').notNull().default(''),
  },
  (t) => [
    key(t),
    link(t, t.tripItemId, () => tripItem),
    uniqueIndex('trip_item_need_once').on(t.householdId, t.tripItemId, t.plannedDinnerId, t.foodKey),
  ],
)

/** A recipe put on a shopping trip. Its list plans the recipe as needed on the shopping day until it is made. */
export const tripBake = sqliteTable(
  'trip_bake',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    tripId: text('trip_id').notNull(),
    recipeId: text('recipe_id').notNull(),
    bakedAt: time('baked_at'),
    bakedBy: text('baked_by'),
    /** What it was baked from, so a purchase that syncs late still counts it. */
    foods: json<string[]>('foods').notNull().default([]),
    createdAt: time('created_at').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), link(t, t.tripId, () => trip), link(t, t.recipeId, () => recipe), index('trip_bake_trip').on(t.householdId, t.tripId)],
)

export const itemMark = sqliteTable(
  'item_mark',
  {
    householdId: householdId(),
    /** The change that made it. */
    id: text('id').notNull(),
    tripItemId: text('trip_item_id').notNull(),
    kind: text('kind', { enum: ['purchased', 'skipped'] }).notNull(),
    userId: text('user_id').notNull(),
    at: time('at').notNull(),
    isUndone: bool('is_undone').notNull().default(false),
  },
  (t) => [key(t), link(t, t.tripItemId, () => tripItem), index('item_mark_item').on(t.householdId, t.tripItemId)],
)

export const markRemoval = sqliteTable(
  'mark_removal',
  {
    householdId: householdId(),
    markId: text('mark_id').notNull(),
    mutationId: text('mutation_id').notNull(),
    userId: text('user_id').notNull(),
    /** Unticking cancels a tap. Replacing a tick with a skip does not, because shopping had started. */
    isReplaced: bool('is_replaced').notNull(),
    at: time('at').notNull(),
    isUndone: bool('is_undone').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.markId, t.mutationId] }), link(t, t.markId, () => itemMark)],
)

/** An ignored or answered entry in the Check section. */
export const checkAnswer = sqliteTable(
  'check_answer',
  {
    householdId: householdId(),
    /** Trip id and the check's own key. */
    id: text('id').notNull(),
    tripId: text('trip_id').notNull(),
    answer: text('answer', { enum: ['ignore', 'yes', 'no'] }).notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), link(t, t.tripId, () => trip)],
)

// Receipts

export const receipt = sqliteTable(
  'receipt',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    tripId: text('trip_id'),
    storeId: text('store_id').notNull(),
    boughtOn: text('bought_on').notNull(),
    totalCents: integer('total_cents').notNull(),
    taxCents: integer('tax_cents').notNull().default(0),
    /** A discount on the whole receipt, as a positive number. */
    discountCents: integer('discount_cents').notNull().default(0),
    status: text('status', { enum: ['draft', 'confirmed'] }).notNull().default('draft'),
    categoryId: text('category_id').notNull(),
    period: text('period').notNull(),
    isPeriodChosen: bool('is_period_chosen').notNull().default(false),
    cardId: text('card_id'),
    photoId: text('photo_id'),
    photoProblem: text('photo_problem').notNull().default(''),
    note: text('note').notNull().default(''),
    /** The earlier receipt a person said this is not a copy of. */
    notDuplicateOf: json<string[]>('not_duplicate_of').notNull(),
    /** The app read it from a photo. Names, the pantry and the first budget work differently for these. */
    isRead: bool('is_read').notNull().default(false),
    printedSubtotalCents: integer('printed_subtotal_cents'),
    /** A person looked at items that do not match the printed subtotal, and said they are right. */
    isTaxAccepted: bool('is_tax_accepted').notNull().default(false),
    /** A person said this charging really was paid with another method than the month's charging card. */
    isMethodChecked: bool('is_method_checked').notNull().default(false),
    /** A person or chat said how this was paid, so a later category never swaps in the month's charging card. */
    isCardChosen: bool('is_card_chosen').notNull().default(false),
    /** A person chose the budget, so another store does not change it. */
    isCategoryChosen: bool('is_category_chosen').notNull().default(false),
    /** Goes up with every edit, so nobody confirms numbers they have not seen. */
    version: integer('version').notNull().default(1),
    confirmedAt: time('confirmed_at'),
    confirmedBy: text('confirmed_by'),
    createdAt: time('created_at').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [
    key(t),
    link(t, t.tripId, () => trip),
    link(t, t.storeId, () => store),
    link(t, t.categoryId, () => budgetCategory),
    link(t, t.cardId, () => paymentCard),
    link(t, t.photoId, () => photo),
    index('receipt_period').on(t.householdId, t.period),
  ],
)

export const receiptLine = sqliteTable(
  'receipt_line',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    receiptId: text('receipt_id').notNull(),
    position: integer('position').notNull(),
    /** Exactly what the receipt says. */
    rawText: text('raw_text').notNull().default(''),
    name: text('name').notNull(),
    foodKey: text('food_key').notNull(),
    isNameUnsure: bool('is_name_unsure').notNull().default(false),
    /** Where the name of a line the app read came from. "none" is only the printed text. Null when the app did not read it. */
    nameFrom: text('name_from', { enum: ['person', 'fixed', 'match', 'none'] }),
    /** How many were bought: 2 bags is 2. Weights go in weightGrams. */
    count: real('count').notNull().default(1),
    amount: real('amount'),
    unit: text('unit').notNull().default(''),
    weightGrams: integer('weight_grams'),
    unitPriceCents: integer('unit_price_cents'),
    /** After the line's own discounts, before tax. */
    cents: integer('cents').notNull(),
    isTaxed: bool('is_taxed').notNull().default(false),
    /** Null follows the receipt's category. */
    categoryId: text('category_id'),
    tripItemId: text('trip_item_id'),
    /** A person or an exact name chose the match, so it is not guessed again. */
    isMatchChosen: bool('is_match_chosen').notNull().default(false),
    kind: text('kind', { enum: ['planned', 'substitution', 'stock-up', 'unplanned'] }).notNull(),
    /** How many of these the person picked as extra. Null follows the app's suggestion. */
    extraCount: real('extra_count'),
    /** How many dinners this adds to the pantry. Null follows the list item. */
    covers: integer('covers'),
    /** Equal shares over this many pay periods, starting with the receipt's. */
    splitPeriods: integer('split_periods').notNull().default(1),
    /** A few words shown under the store in the budget, such as "Christmas". */
    budgetNote: text('budget_note').notNull().default(''),
    removedAt: time('removed_at'),
  },
  (t) => [
    key(t),
    link(t, t.receiptId, () => receipt),
    link(t, t.categoryId, () => budgetCategory),
    link(t, t.tripItemId, () => tripItem),
    index('receipt_line_receipt').on(t.householdId, t.receiptId),
    index('receipt_line_item').on(t.householdId, t.tripItemId),
    index('receipt_line_food').on(t.householdId, t.foodKey),
  ],
)

/** What a store's receipt text means, learned only when a person confirms it. */
export const productAlias = sqliteTable(
  'product_alias',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    storeId: text('store_id').notNull(),
    rawText: text('raw_text').notNull(),
    name: text('name').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), link(t, t.storeId, () => store), uniqueIndex('product_alias_text').on(t.householdId, t.storeId, t.rawText).where(sql`removed_at is null`)],
)

/** What was read from a photo, without the rows about cards and points. */
export interface SavedPrint {
  store: string
  /** The household's store with that name, if there is one. */
  storeId: string | null
  boughtOn: string | null
  subtotalCents: number | null
  taxCents: number
  discountCents: number
  totalCents: number | null
  lines: { id: string; rawText: string; count: number; amount: number | null; unit: string; weightGrams: number | null; unitPriceCents: number | null; cents: number; isTaxed: boolean }[]
}

/**
 * A receipt photo that is not a receipt yet. Its id is the photo's, and becomes the receipt's. One that
 * has no store, date or total stays here until a person fills it in, so a receipt always has all three.
 */
export const receiptReading = sqliteTable(
  'receipt_reading',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    /** The day on the phone when the photo was added. */
    addedOn: text('added_on').notNull(),
    status: text('status', { enum: ['waiting', 'incomplete', 'unreadable', 'done'] }).notNull().default('waiting'),
    tries: integer('tries').notNull().default(0),
    printed: json<SavedPrint>('printed'),
    createdBy: text('created_by').notNull(),
    createdAt: time('created_at').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), link(t, t.id, () => photo), index('receipt_reading_status').on(t.status, t.createdAt)],
)

/** Which store a printed name belongs to, learned when a person fills in or corrects the store. */
export const storeAlias = sqliteTable(
  'store_alias',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    printed: text('printed').notNull(),
    storeId: text('store_id').notNull(),
    removedAt: time('removed_at'),
  },
  (t) => [key(t), link(t, t.storeId, () => store), uniqueIndex('store_alias_printed').on(t.householdId, t.printed).where(sql`removed_at is null`)],
)

/** A past price that was imported without its receipt. */
export const pricePoint = sqliteTable(
  'price_point',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    foodKey: text('food_key').notNull(),
    name: text('name').notNull(),
    storeId: text('store_id'),
    boughtOn: text('bought_on').notNull(),
    cents: integer('cents').notNull(),
    quantity: text('quantity').notNull().default(''),
    weightGrams: integer('weight_grams'),
    unitPriceCents: integer('unit_price_cents'),
    source: text('source').notNull().default(''),
  },
  (t) => [key(t), link(t, t.storeId, () => store), index('price_point_food').on(t.householdId, t.foodKey)],
)

/** One row. Its id changes when a backup is restored, so phones know that older data is the right data. */
export const databaseInfo = sqliteTable('database_info', {
  id: text('id').primaryKey(),
  /** When recipes moved out of dinners. Null in a database that started after the move. */
  recipesMovedAt: time('recipes_moved_at'),
  recipePlanningMovedAt: time('recipe_planning_moved_at'),
  /** When breakfast kinds became recipes. Null in a database that started after the move. */
  breakfastsMovedAt: time('breakfasts_moved_at'),
  /** When existing recipes were read for prep ahead. Null until the first start after that feature arrived. */
  prepCheckedAt: time('prep_checked_at'),
})

/** A phone that gets notifications for a member. */
export const pushPhone = sqliteTable(
  'push_phone',
  {
    householdId: householdId(),
    id: text('id').notNull(),
    memberId: text('member_id').notNull(),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: time('created_at').notNull(),
  },
  (t) => [key(t), link(t, t.memberId, () => member), uniqueIndex('push_phone_endpoint').on(t.endpoint)],
)

/** A prep alert that has been decided on. Its row is written before it is pushed, so it is never sent twice. */
export const prepAlert = sqliteTable(
  'prep_alert',
  {
    householdId: householdId(),
    day: text('day').notNull(),
    recipeId: text('recipe_id').notNull(),
    sendAt: time('send_at').notNull(),
    sentAt: time('sent_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.day, t.recipeId, t.sendAt] })],
)
