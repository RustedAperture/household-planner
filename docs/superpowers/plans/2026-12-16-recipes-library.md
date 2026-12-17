# Recipes Library Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One shared library of recipes. Dinners are built from labelled recipes, shown as tabs. Batches and trips work for every recipe, and existing data moves over in one migration.

**Architecture:** A new `recipe` table holds what `dinner.recipe` holds today. `dinner.recipes` and `planned_dinner.recipes` are JSON lists of `{ recipeId, label }`, the way `sauce_ids` works now. Day changes and ratings move onto the planned day, keyed by recipe id. Sauce batches become `recipe_batch`. A batch at home is a pantry item linked to its recipe that counts servings. One hand-written SQL migration moves everything, and recipes keep their old dinner ids.

**Tech Stack:** SQLite + Drizzle (drizzle-kit migrations), zod, Vitest, React (Vite client in `apps/web`), Playwright, MCP server in `apps/web/src/server/mcp.ts`.

**Spec:** docs/superpowers/specs/2026-12-16-recipes-library-design.md

## Global Constraints

- Food tabs, in order: `Dinners`, `Breakfast`, `Snacks`, `Recipes`. The `Sauces` and `Baking` tabs and their screens go.
- Exact copy: `Change recipes`, `Made a batch`, `Put on a trip`, `Made it`, `Used in N dinners` (only when N > 1), `From your batch`. Suggested labels are `Main`, `Side` and `Sauce`. The undo refusal reads `Changed before recipes moved, so it can’t be undone.` (with the app’s ’).
- Type `Sauce` and type `Baking` no longer exist. `makes` no longer exists anywhere.
- A list never changes by itself (design.md). Every change here only changes what `compareList` offers.
- Recipes keep the id of the dinner, sauce or baking row they came from.
- Migration: one file, `packages/database/migrations/0018_recipes.sql`, plain SQL. No table rebuild of `household` (project memory: the migrator runs in one transaction with foreign keys on, so `PRAGMA foreign_keys=OFF` does nothing there).
- Agents use area `dinners` throughout. There is no MCP tool for Made a batch, its undo, Made it or its undo.
- No new dependencies. Run checks with `nix develop -c …`. Browser tests need `nix develop -c pnpm --filter @planner/web build` first.
- **Tasks 1 to 4 change the core together.** Between them, run only the test files each task names. Task 4 ends with the whole core suite and `pnpm types` passing.
- The household's database copy never enters the repo, and neither does any output made from it.

## Review Focus

- **A store-bought sauce tracked by level** ("in stock", no batch) no longer covers that recipe, because batches are found by recipe id now. The list will offer its ingredients. Task 11's rehearsal must list each case for the owner. Test in Task 3.
- **A batch smaller than one day** (2 servings left, day for 3, recipe written for 4): 2 come from the batch and 1 is made fresh, so ingredients are scaled to 1/4. The list, cooking, the cooked snapshot and undo all agree. Test in Task 3.
- **One recipe in two dinners on consecutive days with one batch:** the batch is used in day order, whichever dinner comes first. Test in Task 2.
- **Editing a shared recipe while another dinner's day has its own change to it:** that day keeps its change (`keepForDay` runs over every planned day with a change for that recipe, whatever the dinner). Test in Task 2.
- **A stale browser tab sending an old shape** (`addDinner` with `recipe`, `rateDinner` with only `rating`): refused as `bad-input`, never half-saved. Removed names (`setSauces`, `addSauce`…) already get `unknown-change` from `runner.ts`. Test in Task 2.

---

### Task 1: Schema and the data move

**Files:**
- Modify: `packages/database/src/schema.ts`
- Create: `packages/database/migrations/0018_recipes.sql`. Run `nix develop -c pnpm --filter @planner/database exec drizzle-kit generate --name recipes` for the snapshot and journal, then replace the generated SQL with the hand-written steps below.
- Modify: `packages/core/src/services/change.ts` (`ENTITIES`: add `recipe`, rename `sauceBatch` → `recipeBatch`)
- Test: `packages/core/src/services/recipes-move.test.ts` (new)

**Interfaces:**
- Produces (schema.ts):
  - `interface DinnerRecipe { recipeId: string; label: string }`
  - `interface CookedRecipe { recipeId: string; label: string; name: string; recipe: RecipeDocument; fromBatch: number }`: `recipe` is the part made fresh, already scaled; `fromBatch` is servings taken from a batch.
  - `interface Cooked { name: string; servings: number; recipes: CookedRecipe[] }`. Rename today's shape to `interface OldCooked { name; servings; recipe; sauces?: CookedSauce[] }` and keep `CookedSauce`.
  - Table `recipe`: `householdId`, `id`, `name`, `servings` real not null default 2, `source`, `sourceUrl`, `isOwn`, `recipe` json `RecipeDocument`, `original` json `{ recipe; servings } | null`, `note`, `tags` json `string[]` default `[]`, `photoId` → photo, `createdAt`, `removedAt`.
  - `dinner`: drop `makes`, `sauceIds`, `source`, `sourceUrl`, `isOwn`, `recipe`, `original`. Add `recipes` json `DinnerRecipe[]` not null default `[]`. `type` enum is `Protein | Vegetarian protein | Vegetarian | Carb | Easy`.
  - `plannedDinner`: drop `sauceIds`, `dayChange`. Add `recipes` json `DinnerRecipe[] | null` (null follows the dinner), `dayChanges` json `Record<string, unknown> | null` keyed by recipe id, and `ratings` json `Record<string, number> | null`. `rating` stays, for Easy dinners only. `cooked` is json `Cooked | OldCooked`.
  - `recipeBatch` (table `recipe_batch`, replaces `sauce_batch`): `id`, `recipeId` → recipe, `foods`, `servings` real, `madeAt`, `madeBy`, `removedAt`.
  - `tripBake`: `dinnerId` becomes `recipeId` (column `recipe_id`), linked to `recipe`.
  - `pantryItem`: add `recipeId` text null, linked to `recipe`. Doc comment: a batch of that recipe; its `dinnersLeft` counts servings.
  - `databaseInfo`: add `recipesMovedAt` integer null.

The migration, in this order. Work out a temp table `recipe_move_servings(sauce_id, servings)` first: for each sauce, the servings most common among the non-removed dinners whose `sauce_ids` hold it. Break ties with the smaller number, and use 2 when no dinner has it. Drop the temp table at the end.

1. `CREATE TABLE recipe`.
2. Insert one recipe per non-Easy `dinner` row, keeping `id`, `name`, `source`, `source_url`, `is_own`, `recipe`, `original`, `photo_id`, `created_at` and `removed_at`.
   - `tags`: `["Sauce"]` for a Sauce, `["Baking"]` for Baking, otherwise `[]`.
   - `note`: the row's note for a Sauce or Baking. Empty for a dinner, because a dinner keeps its own note.
   - `servings`: `makes × recipe_move_servings.servings` for a Sauce, the row's `servings` for everything else.
3. Set `dinner.recipes`, building the list in `sauce_ids` order with `json_each`.
   - A non-Easy dinner starts with `{ recipeId: id, label: 'Main' }`. An Easy dinner has no Main.
   - Then each sauce whose row is a Sauce, labelled `Sauce`. When the list has 2 or more sauces, each is labelled with its sauce's name instead.
4. Planned days, on every row, removed ones too:
   - `recipes`: built from `sauce_ids` the same way as step 3, when `sauce_ids` is not null.
   - `day_changes`: `json_object(dinner_id, json(day_change))` when `day_change` is not null.
   - Ratings: for a non-Easy dinner with a rating, `ratings = json_object(dinner_id, rating)` and `rating = null`.
5. Rebuild `sauce_batch` as `recipe_batch`, with `servings = makes × recipe_move_servings.servings`. Rebuild `trip_bake` with `recipe_id`. Both are child tables only, so a rebuild with foreign keys on is safe; follow the pattern in `0017_trip_bake.sql`.
6. Batch pantry items:
   - An item is a sauce's batch when `pantry_movement` points at it with id `batch:<batchId>:made`, for a batch of that sauce, or `cook:<plannedId>:made:<sauceId>`.
   - Set its `recipe_id`.
   - Multiply its `dinners_left` and every one of its movements' `amount` by that sauce's `recipe_move_servings.servings`.
7. Delete `dinner` rows of type Sauce and Baking.
8. `ALTER TABLE … DROP COLUMN` for each dropped column.
9. `UPDATE database_info SET recipes_moved_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)`.

- [ ] **Step 1: Failing test** in `recipes-move.test.ts`.
  - Setup: copy `packages/database/migrations` to a temp folder and trim `meta/_journal.json` to entries up to `0017`. Migrate an in-memory database with it, insert old-shape rows with raw SQL, then run `migrateDatabase` with the real folder.
  - Old rows:
    - Dinner `Tacos` (servings 2, `sauce_ids` = [salsa]).
    - Dinner `Bowl` (servings 2, `sauce_ids` = [salsa, peanut]).
    - Easy dinner `Pizza` (`sauce_ids` = [peanut]).
    - Sauce `Salsa` (makes 1). Sauce `Peanut` (makes 4).
    - Baking `Brownies` with a trip bake.
    - A `sauce_batch` of Peanut, plus its pantry item `Peanut` with movements `batch:<id>:made` = 4 and `cook:<p>:<item>` = 1 (`dinners_left` 3).
    - A planned Tacos day with `day_change`, rating 4 and `sauce_ids` = [peanut].
    - A planned Pizza day with rating 5.
    - A level-tracked pantry item `Salsa` at `in`, with no movements.
  - Assertions:
    - `recipe` rows have ids Tacos, Bowl, Salsa, Peanut and Brownies. Tags: Salsa `['Sauce']`, Brownies `['Baking']`. Servings: Salsa 2, Peanut 8.
    - `dinner.recipes`:
      - Tacos is `[{Tacos,'Main'},{Salsa,'Sauce'}]`.
      - Bowl is `[{Bowl,'Main'},{Salsa,'Salsa'},{Peanut,'Peanut'}]`.
      - Pizza is `[{Peanut,'Sauce'}]`.
    - No dinner has type Sauce or Baking.
    - The Tacos day: `recipes` = `[{Tacos,'Main'},{Peanut,'Sauce'}]`, `day_changes` = `{ Tacos: <old change> }`, `ratings` = `{ Tacos: 4 }`, `rating` null.
    - The Pizza day still has `rating` 5.
    - `recipe_batch` has `servings` 8. The trip bake's `recipe_id` is Brownies.
    - Pantry item `Peanut`: `recipe_id` Peanut, `dinners_left` 6, movements 8 and 2.
    - Pantry item `Salsa`: `recipe_id` null, unchanged.
    - `recipes_moved_at` is set.
- [ ] **Step 2: Run** `nix develop -c pnpm --filter @planner/core exec vitest run src/services/recipes-move.test.ts`. Expected: FAIL, because migration 0018 is missing.
- [ ] **Step 3: Implement** the schema and the migration as above. Check that the generated snapshot has no `household` rebuild.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** with "Move recipes into their own table".

### Task 2: Recipes, dinners built from them, and one day's recipes

**Files:**
- Create: `packages/core/src/domain/recipes.ts` (replaces `domain/sauces.ts`; delete that file and its export in `domain/index.ts`)
- Create: `packages/core/src/services/recipes.ts` (replaces `services/sauces.ts`; delete that file)
- Create: `packages/core/src/services/mutations/recipes.ts`, registered wherever `dinnerMutations` is
- Modify: `packages/core/src/services/mutations/dinners.ts`, `packages/core/src/services/dinners.ts`, `packages/core/src/services/queries.ts`
- Test: `packages/core/src/domain/recipe.test.ts` (extend), `packages/core/src/services/recipes.test.ts` (new; move what still applies from `sauces.test.ts` and `dinners.test.ts`, then delete `sauces.test.ts`)

**Interfaces:**
- Consumes: Task 1 schema types.
- Produces (domain/recipes.ts):
  - `interface DayRecipe { recipeId: string; label: string; name: string; servings: number; recipe: Recipe }`. Here `servings` is what the recipe is written for, and `recipe` already has the day's change applied.
  - `interface PlannedRecipe extends DayRecipe { fromBatch: number; fresh: Recipe }`. `fresh` holds the ingredients scaled from `servings` to the servings made fresh, with no ingredients at all when nothing is made fresh. Steps are always kept.
  - `planBatches(days: readonly { plannedId: string; day: Day; servings: number; recipes: readonly DayRecipe[] }[], atHome: ReadonlyMap<string, number>): Map<string, PlannedRecipe[]>`. Go in day order. `fromBatch = min(left, day servings)`, and `left` goes down by that.
  - `cookedRecipes(cooked: Cooked | OldCooked, dinnerId: string): CookedRecipe[]`. The new shape is returned as is. The old shape becomes Main `{ recipeId: dinnerId, label: 'Main', recipe, fromBatch: 0 }`, then each sauce `{ recipeId: sauceId, label: 'Sauce', name, recipe: isFresh ? recipe : empty, fromBatch: isFresh ? 0 : cooked.servings }`.
- Produces (services/recipes.ts):
  - `allRecipes(db, householdId): RecipeRow[]`, not removed, sorted by name.
  - `recipesOf(planned: PlannedRow | null | undefined, d: DinnerRow): DinnerRecipe[]`: the day's own list, else the dinner's.
  - `batchesAtHome(db, householdId): Map<string, number>`: servings left, by recipe id, from pantry items with a `recipeId`.
  - `recipesToCook(db, householdId, first: Day, last: Day): Map<string, PlannedRecipe[]>`, by planned id, for uncooked days. It applies `dayChanges[recipeId]` with `recipeForDay`.
  - `dinnersToCook(…)`: the same signature as today. `ingredients` are the `fresh` ingredients of every recipe.
  - `recipeRatings(db, householdId): Map<string, number>`: the rounded average of every `ratings[recipeId]` on cooked, non-removed days.
- Produces (services/dinners.ts): `ratings(db, householdId)` keeps its shape.
  - A non-Easy dinner's rating is the rounded average of its recipes' `recipeRatings` that are above 0.
  - An Easy dinner's rating is the average of `planned.rating`, as today.
  - Delete `recipeOn`.
- Produces (mutations/recipes.ts), all area `dinners`:
  - `addRecipe({ recipeId, name, servings = 2, source = '', sourceUrl = '', note = '', tags = [], photoId?, recipe })` → `{ recipeId }`.
  - `updateRecipe({ recipeId, name?, source?, sourceUrl?, note?, tags?, photoId? })`.
  - `editRecipe({ recipeId, plannedId?, scope: 'all' | 'day', servings, serves?, recipe, seenRev, isOverwriting = false })`. This is today's `editRecipe`, applied to one recipe:
    - `day` scope stores `planned.dayChanges[recipeId]`. The day must list the recipe, or it is refused with `changed-since`.
    - `all` scope updates the recipe. Then it runs `keepForDay` over every non-removed planned day with `dayChanges[recipeId]`, whatever the dinner.
    - `serves` only changes `recipe.servings` (scope `all`). It never changes a day's servings.
    - `refuseIfChanged` watches `recipe` (`recipe`, `servings`) and the day's `dayChanges`.
  - `removeRecipe({ recipeId })`: refused with `is-used`, naming the first dinner, date or trip that still uses it, while:
    - a saved dinner lists it, or
    - an upcoming uncooked day's `recipes` lists it, or
    - an unmade, non-removed trip bake for it is on a trip that is not done.
- Changes (mutations/dinners.ts):
  - `addDinner({ dinnerId, name, type, servings = 2, note = '', tags = [], photoId?, recipes: { label, recipeId, new?: { name, servings?, source?, sourceUrl?, recipe } }[] (1–10), day? })`. A `new` entry is created with `addRecipe`'s rules under `recipeId` first.
  - `updateDinner({ dinnerId, name?, type?, note?, tags?, photoId? })`.
  - `setRecipes({ dinnerId, plannedId?, scope, recipes: DinnerRecipe[] (max 10) })` replaces `setSauces` and its rules:
    - A label is trimmed, 1 to 40 characters.
    - Recipe ids are unique.
    - Scope `all` needs at least 1 recipe for a non-Easy dinner.
    - A cooked day is refused.
  - Delete `addSauce`, `setSauces`, `addBaking`, `needSauce`, `needBaking` and `refuseIfServed`.
  - Tags for both tables are spelled the way either table first spelled them (`oneSpelling` reads both).
- Changes (queries.ts):
  - `dinners`: each card's `source` and `isOwn` come from its first recipe.
  - New `recipes` query: `{ id, name, photoId, tags, rating, source, isOwn, servingsLeft: number, bake }[]`.
  - New `recipe({ recipeId })` query: `{ rev, recipe: { id, name, servings, source, sourceUrl, note, tags, photoId, rating }, ingredients, steps, original, usedIn: { dinnerId, name }[], servingsLeft, bake }`.
  - `dinner` query: `sauces`, `ingredients`, `steps`, `batch` and `original` are replaced by `recipes: { recipeId, label, name, source, sourceUrl, rating, servings, fromBatch, ingredients, steps, original, isChangedForDay }[]`. Each recipe's ingredients carry `text`, `was`, `boughtInstead`, `isAtHome` and `isOnList`, as today. Keep `servings`, the day's or the dinner's.
  - Delete the `sauces` and `baking` queries.

- [ ] **Step 1: Failing domain tests** in `recipe.test.ts`, for `planBatches`:
  - Batch of 8, three days of 2: each `fromBatch` 2.
  - Batch of 2, a day of 3, recipe for 4: `fromBatch` 2, `fresh` amounts × 1/4.
  - Two dinners sharing a recipe on Mon and Tue with a batch of 2: Mon gets it and Tue is fresh.
  - No batch: fresh scaled to the day.
  - Also `cookedRecipes` on an old snapshot with one fresh sauce and one from a batch.
- [ ] **Step 2: Failing service tests** in `recipes.test.ts`:
  - `addRecipe` then `addDinner` with Main and Side gives `dinner` query `recipes` labelled `Main` and `Side`, each scaled from its own servings to the day's.
  - `setRecipes` scope `day` swaps the Side for that day only. Scope `all` clears that day's own list.
  - Shared edit: Fries are in Tacos and in Burgers, and a Burgers day has its own change to Fries. `editRecipe` scope `all` from Tacos changes both dinners, and the Burgers day keeps its change.
  - Ratings: a day rated `{ Main: 5, Side: 3 }` gives the dinner 4 stars. A recipe with no ratings doesn't count. An Easy dinner still uses `rating`.
  - `it.each` refusals for `removeRecipe`, each expecting `is-used`: listed by a dinner; on an upcoming day's own list; unmade on an open trip.
  - `it.each` stale shapes, each expecting `bad-input`: `addDinner` with `recipe` and no `recipes`; `setRecipes` with a 41-character label; `setRecipes` scope `all` with `[]` on a non-Easy dinner.
- [ ] **Step 3: Run** `nix develop -c pnpm --filter @planner/core exec vitest run src/domain/recipe.test.ts src/services/recipes.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** as in Interfaces.
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Commit** with "Build dinners from shared recipes".

### Task 3: Lists, cooking, batches and trips for every recipe

**Files:**
- Modify: `packages/core/src/services/stock.ts`, `packages/core/src/services/trips.ts`, `packages/core/src/services/mutations/dinners.ts`, `packages/core/src/services/mutations/recipes.ts`, `packages/core/src/services/queries.ts` (`batch`, `rating`, `pantry`)
- Test: `packages/core/src/services/recipes.test.ts`, `packages/core/src/services/baking.test.ts` (rename to `trip-recipes.test.ts` and update), `packages/core/src/services/shopping.test.ts` (update its sauce cases)

**Interfaces:**
- Consumes: Task 2's `recipesToCook`, `batchesAtHome`, `cookedRecipes`.
- Produces (stock.ts):
  - `batchItemFor(change, recipe: RecipeRow): PantryRow` finds the pantry item with that `recipeId`. If there is none, it makes one named after the recipe, place from `'Deli'`, `trackBy: 'dinners'`, with `recipeId` set.
  - `addBatch(change, movementId, recipe: RecipeRow, servings: number, at)` replaces the name-based version.
  - `takeCooked` reads `cookedRecipes(planned.cooked, planned.dinnerId)`:
    - 1 off each counted food in each recipe's `recipe.ingredients`, as today.
    - `fromBatch` servings off that recipe's batch item, under `cookMovement(planned.id, item.id)`.
  - Delete `sauceFoods`.
- Changes (mutations):
  - `markCooked` writes `cooked: Cooked` from `recipesToCook` for that day. Nothing goes in the pantry for recipes made fresh.
  - `makeBatch({ batchId, recipeId })` makes the whole recipe: `servings = recipe.servings`. `undoBatch` is unchanged.
  - `putOnTrip({ bakeId, recipeId })` and `takeOffTrip({ bakeId })` work for any recipe.
  - `markMade({ recipeId })` and `undoMade({ bakeId })` replace `markBaked` and `undoBaked`. When any saved dinner lists the recipe, `markMade` also calls `addBatch(change, batchMovement(bakeId, 'made'), recipe, recipe.servings, now)`, and undo takes it back.
  - `rateDinner({ plannedId, ratings: Record<recipeId, 1–5 | null> = {}, rating: 1–5 | null = null, note, left })`. `rating` only counts for an Easy dinner. `ratings` keys must be recipes cooked that day, or it is refused with `bad-input`.
- Changes (queries): `rating` returns `recipes: { recipeId, label, name, rating }[]` (empty for Easy). `left` covers batch items too, with `dinnersLeft` meaning servings for those.

- [ ] **Step 1: Failing tests:**
  - Batch of Peanut (8 servings), days of 2 on Mon and Tue: the list leaves out Peanut's ingredients. Cooking Mon leaves 6.
  - Review Focus: batch of 2, a day of 3, recipe for 4. The list asks for ingredients × 1/4. `markCooked` snapshot has `fromBatch` 2 with a quarter recipe, and the batch item goes to 0. `undoCooked` restores 2.
  - Review Focus: pantry item named `Salsa` at level `in`, with no `recipeId`. The list still offers Salsa's ingredients.
  - `makeBatch` then `undoBatch` gives back the stock exactly as before.
  - `putOnTrip` Brownies, no dinner lists it, then `markMade`: foods are taken and no batch item is made. Do the same for a recipe a dinner lists: a batch item with its servings, and `undoMade` takes both back.
  - A late purchase for a day cooked under the old snapshot shape (insert `cooked` as `OldCooked`) is still taken, like the existing late-purchase sauce test.
  - `rateDinner` with ratings for two recipes. `it.each` refusals: a key that wasn't cooked that day; `ratings` on an uncooked day (`not-cooked`).
- [ ] **Step 2: Run** `nix develop -c pnpm --filter @planner/core exec vitest run src/services/recipes.test.ts src/services/trip-recipes.test.ts src/services/shopping.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `planTrip` uses `bakesOn` with recipes. `whatNeeds` joins `recipe` instead of `dinner` for bakes. `takeCookedSince` walks `recipeBatch`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** with "Batches and trips for every recipe".

### Task 4: Undo across the move, and the core passing again

**Files:**
- Modify: `packages/core/src/services/mutations/undo.ts`
- Modify: every core file that `rg -n "sauce|Sauce|makes|recipeOn|dayChange\b|sauceIds" packages/core/src` still finds
- Test: `packages/core/src/services/recipes-move.test.ts`

**Interfaces:**
- Produces: `undo` refuses `cannot-undo` with `Changed before recipes moved, so it can’t be undone.` when the target's `mutation_log.at` < `database_info.recipes_moved_at`.

- [ ] **Step 1: Failing test:**
  - Insert a `mutation_log` row named `planDinner` with `at` before the move, for the actor.
  - `undo` it. Expected: refused with that message.
  - One made after the move still undoes.
- [ ] **Step 2: Run** `nix develop -c pnpm --filter @planner/core exec vitest run src/services/recipes-move.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then clear the `rg` list above.
- [ ] **Step 4: Run** `nix develop -c pnpm --filter @planner/core exec vitest run` and `nix develop -c pnpm types`. Expected: PASS, except `apps/web` and `packages/cli` type errors, which Tasks 5 to 9 fix. Note them in the commit message.
- [ ] **Step 5: Commit** with "Refuse undo of changes made before recipes moved".

### Task 5: Agent tools

**Files:**
- Modify: `apps/web/src/server/mcp.ts`
- Test: `apps/web/e2e/agent.spec.ts`

**Interfaces:**
- Views: `list_recipes` (query `recipes`) and `get_recipe` (query `recipe`, input `{ recipeId }`, with `rev` kept for `edit_recipe`). `get_dinner` describes `recipes`.
- Changes:
  - `add_recipe` → `addRecipe`, newId `recipeId`.
  - `update_recipe` → `updateRecipe`.
  - `edit_recipe` → recipe `editRecipe`.
  - `remove_recipe` → `removeRecipe`, removing.
  - `add_dinner` → `addDinner`; its about text explains `recipes` with `label` and `new`.
  - `set_recipes` → `setRecipes`.
  - `put_on_trip` → `putOnTrip`, newId `bakeId`.
  - `take_off_trip` → `takeOffTrip`.
  - `rate_dinner` takes `ratings`.
- Delete `list_sauces`, `list_baking`, `add_sauce`, `set_sauces`, `add_baking` and `bake_this_trip`.
- The instructions line about lists says "dinners, recipes, batches, recipes on a trip or the pantry".

- [ ] **Step 1: Failing browser test.** An agent:
  - adds `Fries` with `add_recipe`;
  - adds `Burgers` with `add_dinner`, recipes `[{ label: 'Main', recipeId: new, new: {…} }, { label: 'Side', recipeId: fries }]`;
  - calls `get_dinner`, which shows both labels;
  - calls `remove_recipe` on Fries, which is refused, naming Burgers.
- [ ] **Step 2: Build and run** `nix develop -c pnpm --filter @planner/web build && nix develop -c pnpm --filter @planner/web test:browser agent`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Build and run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** with "Agent tools for recipes".

### Task 6: Food tabs, Recipes list and Recipe screen

**Files:**
- Modify: `apps/web/src/screens/dinners.tsx` (`AREAS = ['Dinners', 'Breakfast', 'Snacks', 'Recipes']`; a `RecipeList` with tag filter chips and New)
- Delete: `apps/web/src/screens/sauces.tsx`, `apps/web/src/screens/baking.tsx`
- Create: `apps/web/src/screens/recipe.tsx` (`Recipe` screen)
- Modify: `apps/web/src/screens/dinner-forms.tsx` (`RecipeForm` saves a recipe with `addRecipe` / recipe `editRecipe`; `NewRecipe` and `EditRecipe` screens; Import from link stays on new)
- Modify: `apps/web/src/client/app.tsx`, `apps/web/src/client/paths.ts` (`/recipe`, `/recipe/edit`, `/recipes/new`)
- Test: `apps/web/e2e/dinners.spec.ts`, `apps/web/e2e/screens.spec.ts`

**Interfaces:**
- Consumes: queries `recipes` and `recipe`; mutations `addRecipe`, `updateRecipe`, `editRecipe`, `removeRecipe`, `makeBatch`, `undoBatch`, `putOnTrip`, `markMade` and `undoMade`.
- The Recipe screen shows: photo, name, link, stars and tags; a servings stepper (display only); ingredients and steps; `Used in` linking each dinner; and the footer `Made a batch`, `Put on a trip` / `Made it`. Remove shows `removeRecipe`'s refusal text.
- Move `Ingredients`, `Steps` and `useTimers` out of `dinner.tsx` into `apps/web/src/screens/recipe-parts.tsx` so both screens use them.

- [ ] **Step 1: Failing browser test:**
  - Food shows the tabs in the order Dinners, Breakfast, Snacks, Recipes.
  - New recipe `Fries`, then filter by its tag.
  - Open it and press Made a batch. The what-is-left sheet shows `Fries`.
  - Remove `Fries` while a dinner uses it. The refusal names that dinner.
- [ ] **Step 2: Build and run** `… build && … test:browser dinners screens`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Build and run** `… test:browser dinners screens layout`. Expected: PASS.
- [ ] **Step 5: Commit** with "Recipes tab and recipe screen".

### Task 7: Dinner screen tabs, dinner form and Change recipes

**Files:**
- Modify: `apps/web/src/screens/dinner.tsx`, `apps/web/src/screens/dinner-forms.tsx`
- Test: `apps/web/e2e/dinners.spec.ts`, `apps/web/e2e/motion.spec.ts` if the tabs animate

**Interfaces:**
- Consumes: `dinner` query `recipes`; `setRecipes`, `addDinner` and `updateDinner`.
- Dinner screen:
  - The header has the dinner's photo, name, stars and tags.
  - With 2 or more recipes, a tab row (the existing `TabLinks` style) shows each `label`. The chosen tab is kept in the URL as `?tab=<recipeId>`.
  - Each tab shows that recipe's link, stars, `From your batch` when `fromBatch` covers the whole day, ingredients (To buy / At home when on an open list) and steps.
  - Timers keep running across tabs. A tab with a running timer shows a dot.
  - The pencil on a tab edits that recipe: `/recipe/edit?id=…&planned=…`. The form shows `Used in N dinners` when N > 1.
- `Change recipes` (planned day, uncooked) opens a sheet. In it you can swap a recipe, add one from the library, drop one, and edit labels, then save with `setRecipes` scope `day`.
- Dinner form:
  - Name, type, tags, photo, note and servings.
  - A recipe list. Each row has a label input (datalist `Main`, `Side`, `Sauce`), a recipe and a drag handle (`useReorder`), and can be removed.
  - `Add recipe` picks from the library, or `New recipe` opens `/recipes/new?for=<draft>` and comes back with it added.
  - Saves with `addDinner` / `setRecipes` scope `all` + `updateDinner`.

- [ ] **Step 1: Failing browser test:**
  - New dinner `Burgers` with Main `Beef patties` (new) and Side `Fries` (from the library).
  - The dinner screen shows tabs `Main` and `Side`.
  - Start a timer on Main, switch to Side: the Main tab shows a dot.
  - Plan it, use `Change recipes` to swap Fries for `Salad` on that day only. The dinner without the day still shows Fries.
- [ ] **Step 2: Build and run** `… test:browser dinners`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Build and run** `… test:browser dinners motion layout screens`. Expected: PASS.
- [ ] **Step 5: Commit** with "Dinners show their recipes as tabs".

### Task 8: Rating each recipe

**Files:**
- Modify: `apps/web/src/screens/dinner.tsx` (`RateForm`), `apps/web/src/screens/home.tsx` if it reads `rating` for the day card
- Test: `apps/web/e2e/dinners.spec.ts`

**Interfaces:**
- Consumes: `rating` query `recipes`; `rateDinner` `ratings`.
- `RateForm` shows one star row per recipe, labelled `<label>: <name>`. An Easy dinner keeps its one star row. Home's "Rate dinner" / "Change rating" goes by whether any rating was given that day.

- [ ] **Step 1: Failing browser test.** Cook Burgers, rate Main 5 and Side 3. Food shows Burgers with 4 stars, and the Fries recipe with 3.
- [ ] **Step 2: Build and run** `… test:browser dinners`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Build and run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** with "Rate each recipe after cooking".

### Task 9: Demo data, Notion import and docs

**Files:**
- Modify: `packages/cli/src/demo.ts`:
  - Each demo dinner becomes `addRecipe` + `addDinner` with Main.
  - Peanut sauce becomes a recipe with servings 8, Yogurt dressing a recipe with servings 2.
  - `setSauces` calls become `setRecipes`.
  - One dinner gets a Side.
- Modify: `packages/cli/src/import.ts` (Notion import): a `Sauce`-type page becomes a recipe tagged `Sauce`; every other page becomes a recipe plus a dinner with Main.
- Test: `packages/cli/src/import.test.ts` (update expectations)
- Create: `docs/recipes.md` (Why / What was decided / Approaches / How it is built, in the style of `docs/sauces.md`, from the spec)
- Delete: `docs/sauces.md`
- Modify: `docs/design.md` (lines 105–108 and 156: recipes, `recipe_batch`, `dinner.recipes`)

- [ ] **Step 1: Run** `nix develop -c pnpm --filter @planner/cli exec vitest run`. Expected: FAIL (old mutations).
- [ ] **Step 2: Implement** the CLI changes and docs.
- [ ] **Step 3: Run** the same command, then `nix develop -c pnpm types` and `nix develop -c pnpm demo` (should exit 0). Expected: PASS.
- [ ] **Step 4: Commit** with "Demo, import and docs for recipes".

### Task 10: Full checks

- [ ] **Step 1: Run** `nix develop -c pnpm test > "$SCRATCH/test.log" 2>&1; echo $?` and `nix develop -c pnpm types`. Expected: 0 for both.
- [ ] **Step 2: Build and run** every browser spec: `… build && … test:browser`. Expected: PASS.
- [ ] **Step 3: Fix and commit** anything found.

### Task 11: Rehearse the move on the household's real database

Needs the owner. Ask them to copy the live `.db` file from Unraid into a folder outside the repo and give the path.

- [ ] **Step 1: Before.**
  - In a worktree at commit `db6ba36` (the last commit before this plan), run a throwaway script kept in the scratchpad, not the repo, with `tsx` against a copy of the file.
  - It writes JSON with: counts of dinners by type; each dinner's stars (`ratings`); every pantry item that is a sauce batch, with dinners left; and for each open trip, `compareList` plus `planTrip(...).plan`.
- [ ] **Step 2: After.**
  - On this branch, migrate a second copy with `migrateDatabase`.
  - Write the same JSON: dinners and recipes counts, `ratings`, batch items with `recipeId` and servings left, and the same trip plans.
- [ ] **Step 3: Compare.** Expected:
  - Dinner counts are equal, minus the Sauce and Baking rows. The recipe count = old non-Easy rows.
  - Stars are equal for every dinner.
  - Batch servings = old dinners × the multiplier.
  - Trip plans differ only in amounts for sauces that made several dinners, and for sauces covered only by a level-tracked pantry item (Review Focus).
- [ ] **Step 4: Report** each difference to the owner, one short piece at a time. Delete both copies once the owner says so.
