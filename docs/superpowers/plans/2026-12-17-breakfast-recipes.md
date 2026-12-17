# Breakfast Recipes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Breakfasts are built from labelled recipes in the shared library, shown as tabs, and added to the list at a chosen number of servings. Snacks keep kinds.

**Architecture:**
- The `usual` table keeps both areas. Breakfast rows get `recipes` (the same `{recipeId,label}[]` shape as `dinner.recipes`) and no kinds. Snack rows are unchanged.
- One SQL migration moves each breakfast kind into its own breakfast with one recipe.
- `usuals` returns breakfast recipes with their ingredients, steps and stock. `addFoods`/`createTrip` learn amounts.
- The web gets a breakfast screen with recipe tabs, and a breakfast form.

**Tech Stack:** pnpm monorepo, TypeScript, Drizzle on SQLite, zod, Vitest, Next.js (apps/web), Playwright, MCP server (apps/web/src/server/mcp.ts).

**Spec:** `docs/superpowers/specs/2026-12-17-breakfast-recipes-design.md`

## Global Constraints

- Breakfast rows: `recipes` non-null with at least 1 entry, and `kinds` is `[]`. Snack rows: `recipes` null, and `kinds` is unchanged.
- Migration: one file, `packages/database/migrations/0019_breakfast_recipes.sql`, plain SQL, no rebuild of `household` (the migrator runs in one transaction with foreign keys on).
- A moved breakfast keeps its original item's `food_key`. A new breakfast's `foodKey` is `foodKey(name)`, as today.
- Moved recipes: `servings` 2, `tags` `["Breakfast"]`, ingredients with `amount` null and `unit` `''`, no steps.
- Label defaults: the first recipe is `Main`, the rest `Side` (the existing `nextLabel`).
- Copy:
  - Undo refusal: `Changed before breakfasts moved, so it can’t be undone.` (with the app's ’).
  - Statuses: `Ready to make` and `Needs …`, as today.
- Ids made in SQL must pass `z.uuid()`. Use this expression:
  `lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + abs(random()) % 4, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))`
- No new dependencies. Run everything with `nix develop -c …`. Browser tests need `nix develop -c pnpm --filter @planner/web build` first.
- The core suite is `nix develop -c pnpm exec vitest run packages/core`. `pnpm --filter @planner/core test` runs nothing.
- No household names, records or real domains in tests or docs. The household's database copy never enters the repo.
- Code style:
  - Booleans are named `isX`.
  - Comments only for a non-obvious why, or JSDoc on exported API.
  - Use `it.each` for data-only variations.

## Review Focus

1. **Two recipes need the same food** (eggs in Main and Side). The checklist shows it once, with the amounts added when they can be. Test in Task 3.
2. **An ingredient with no amount** (every moved recipe). It goes on the list with no amount, and scaling never makes it `NaN`. Test in Task 3.
3. **A breakfast whose recipe was removed from the library.** This can't happen because removal is refused, and the refusal names the breakfast. Test in Task 2.
4. **An old client saves a breakfast with `kinds`.** It is refused, never half-saved. Test in Task 2.
5. **Moved data keeps level tracking.** After the move, buying Bagels is still tracked by level. Test in Task 1.

---

### Task 1: Schema and the move

**Files:**
- Modify: `packages/database/src/schema.ts` (the `usual` table near :341, and `databaseInfo` near :865)
- Create: `packages/database/migrations/0019_breakfast_recipes.sql`, plus `meta/0019_snapshot.json` and a journal entry (generate them with drizzle-kit as Task 1 of the recipes plan did, then hand-write the SQL. Never accept a `household` rebuild.)
- Modify: `packages/core/src/services/mutations/undo.ts:47-48`
- Test: `packages/core/src/services/breakfast-move.test.ts` (copy the `migrationsUpTo` harness from `recipes-move.test.ts`, migrating up to `0018_recipes`, then inserting old rows)

**Interfaces:**
- Produces:
  - `usual.recipes: json<DinnerRecipe[]>('recipes')`, nullable.
  - `databaseInfo.breakfastsMovedAt: time('breakfasts_moved_at')`, set by the migration to the current time in ms.
  - Every moved recipe is tagged `Breakfast`.

- [ ] **Step 1: Write the failing tests** in `breakfast-move.test.ts`, starting from:
  - a breakfast "Bagels" (food_key `bagel`, a photo id) with kinds Salmon bagel `[Bagels, Cream cheese, Smoked salmon]` and Egg bagel `[Bagels, Eggs]`;
  - a breakfast "Cereal" with no kinds;
  - a snack "Popcorn" with no kinds.

  Tests:
  - `it('makes each kind its own breakfast with one recipe')`:
    - live breakfast names are `['Cereal', 'Egg bagel', 'Salmon bagel']`;
    - Salmon bagel keeps the Bagels id and photo;
    - Egg bagel has a new uuid id and no photo;
    - each has `recipes` `[{ recipeId, label: 'Main' }]` and `kinds` `[]`;
    - each keeps `food_key` `bagel`.
  - `it('writes the recipe from the kind’s foods')`: Salmon bagel's recipe is named `Salmon bagel`, servings 2, tags `["Breakfast"]`, ingredient foods `['Bagels', 'Cream cheese', 'Smoked salmon']`, every amount null, unit `''`, steps `[]`, and every id passes `z.uuid()`.
  - `it('gives a breakfast with no kinds a recipe of its own name')`: Cereal has a recipe `Cereal` with a single ingredient `Cereal`.
  - `it('leaves snacks alone')`: Popcorn has `recipes` null and its `kinds` unchanged.
  - `it('keeps Bagels tracked in stock, low or out')`: after the move, `addFoods` with `Bagels` on a trip, then buying it as the existing stock tests do, gives `pantry_item.track_by` `level`.
  - `it('refuses undo of a breakfast change made before the move')`: a `removeUsual` logged before `breakfastsMovedAt` → `{ ok: false, code: 'cannot-undo', message: 'Changed before breakfasts moved, so it can’t be undone.' }`.
- [ ] **Step 2: Run** `nix develop -c pnpm exec vitest run packages/core/src/services/breakfast-move.test.ts`. Expected: FAIL, because there is no migration 0019.
- [ ] **Step 3: Write the migration.**
  - Add `recipes` and `breakfasts_moved_at` with `ALTER TABLE … ADD COLUMN`.
  - Make a helper table `breakfast_move` holding (usual id, kind index, kind name, new usual id, new recipe id), filled from `json_each(usual.kinds)`. Index 0 keeps the item's id; the others get new ids. A breakfast with no kinds gets one row with the item's own name and id.
  - Insert recipes. Build ingredients with `json_group_array(json_object('id', <uuid>, 'food', value, 'amount', NULL, 'unit', ''))`.
  - Insert the extra `usual` rows, copying `household_id`, `area` and `food_key`, with no photo.
  - Update the kept rows' `name`, `recipes` and `kinds`.
  - Drop the helper table and set `breakfasts_moved_at`.
- [ ] **Step 4: Add the undo refusal** in `undo.ts`. Only for targets named `saveUsual` or `removeUsual`, and when `target.at < breakfastsMovedAt`.
- [ ] **Step 5: Run** the Step 2 test file plus `recipes-move.test.ts` and `usuals.test.ts`. Expected: the move tests pass. `usuals.test.ts` may fail only where it expects breakfast kinds; Task 2 rewrites those.
- [ ] **Step 6: Commit** `Move breakfast kinds into recipes`.

### Task 2: Saving breakfasts and reading them

**Files:**
- Modify: `packages/core/src/services/mutations/dinners.ts:216-242` (`saveUsual`, `removeUsual`)
- Modify: `packages/core/src/services/mutations/recipes.ts:253` (`refuseIfUsed`)
- Modify: `packages/core/src/services/queries.ts:269-300` (`usuals`)
- Test: `packages/core/src/services/usuals.test.ts`

**Interfaces:**
- Consumes: `recipeEntry`, `newRecipe`, `insertRecipe`, `checkRecipes` and `refuseRepeats` from `mutations/recipes.ts`; the `addDinner` input at `dinners.ts:48` as the model.
- Produces:
  - `saveUsual` input: `{ usualId, area, name, photoId?, kinds?, recipes? }`. `recipes` is the same entry schema as `addDinner.recipes` (`recipeEntry` plus an optional `new`, written for 2 servings unless it says otherwise).
    - Breakfast: needs `recipes` (1 to 10) and refuses `kinds` that aren't empty.
    - Snacks: refuses `recipes`.
    - Refusals use RuleError `bad-input`.
  - `usuals` items are a union keyed by `area`:
    - Snacks: unchanged `{ id, area: 'Snacks', name, photoId, own, kinds }`.
    - Breakfast: `{ id, area: 'Breakfast', name, photoId, recipes: { recipeId, label, name, servings, ingredients: (Ingredient & { isAtHome, isOnList, stock })[], steps: Step[] }[], missing: string[], foods: Food[] }`.
      - `missing` holds names that aren't optional and aren't at home, deduped by `foodKey`, in recipe order.
      - `foods` holds every distinct ingredient as the existing `Food` shape, for Used up.
  - Sort: ready first (Snacks: as today; Breakfast: `missing.length === 0`), then by name.

- [ ] **Step 1: Rewrite the breakfast tests in `usuals.test.ts` to the new shape. Keep the snack tests.** New tests:
  - `it('saves a breakfast from library and new recipes')`: one existing recipe plus one `new` → `recipes` labelled `Main`/`Side`, and the new recipe is in the library with servings 2.
  - `it.each` over the refusals: breakfast with `kinds`, breakfast with no `recipes`, snack with `recipes`, the same recipe twice → `ok: false`, `code: 'bad-input'`. No row is written.
  - `it('says what a breakfast needs, from every recipe')`: Main needs eggs and toast, Side needs eggs and an optional jam, eggs are at home → `missing` `['Toast']`.
  - `it('is ready to make when everything is at home')`.
  - `it('refuses to remove a recipe a breakfast lists, naming it')`: `removeRecipe` → `is-used`, and the message contains the breakfast's name.
- [ ] **Step 2: Run** `nix develop -c pnpm exec vitest run packages/core/src/services/usuals.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `saveUsual`, the `usuals` breakfast branch, and the `refuseIfUsed` check over live breakfast `usual.recipes`. The message is `This recipe is in ${name}. Take it off that breakfast first.`
- [ ] **Step 4: Run** the Step 2 file, `recipes.test.ts` and `breakfast-move.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `Save breakfasts from recipes`.

### Task 3: Adding a breakfast to the list

**Files:**
- Modify: `packages/core/src/domain/recipes.ts` (new pure function)
- Modify: `packages/core/src/services/mutations/shopping.ts:53-80, 174-181` (`putOnList`, `createTrip`, `addFoods`)
- Test: `packages/core/src/domain/recipe.test.ts`, `packages/core/src/services/usuals.test.ts`

**Interfaces:**
- Consumes: `scaleIngredients(ingredients, from, to)` (`domain/recipe.ts:42`); `addAmounts(a, b)` (`domain/amounts.ts:91`, which gives null when units don't add); `foodKey`.
- Produces:
  - `/** The foods to buy for a breakfast at this many servings. */ export function breakfastFoods(recipes: readonly { servings: number; ingredients: readonly Ingredient[] }[], servings: number): { name: string; amount: number | null; unit: string; isOptional: boolean }[]`
    - Each recipe is scaled from its own servings.
    - Foods are merged by `foodKey`, with amounts added through `addAmounts`. When they can't be added, the first amount is kept.
    - A food is optional only if every use of it is optional.
  - `addFoods` and `createTrip` `foods` items become `name | { name, amount, unit }`, using the existing `amount`/`unit` schemas. A plain string behaves exactly as today. An object passes its amount and unit to `knownDetails`, in place of `{ amount: null, unit: '' }`. Food already on the list is skipped, as today.

- [ ] **Step 1: Write the failing tests.**
  - In `recipe.test.ts`, `describe('breakfastFoods')`:
    - `it('scales each recipe to the servings')`: 4 eggs in a 4-serving recipe at 2 servings → `{ name: 'Eggs', amount: 2, unit: '' }`.
    - `it('adds the same food across recipes')`: Main 2 eggs plus Side 1 egg, both written for 2 → 3.
    - `it('keeps an ingredient with no amount without one')`: amount null at any servings → null, never NaN.
    - `it('keeps the first amount when units cannot be added')`.
    - `it.each` over optional: optional in one and not in the other → not optional; optional in both → optional.
  - In `usuals.test.ts`: `it('puts amounts on the list')`: `addFoods` with `{ name: 'Eggs', amount: 3, unit: '' }` → the trip item has amount 3. `it('adds plain names as before')`.
- [ ] **Step 2: Run** both files. Expected: FAIL.
- [ ] **Step 3: Implement** `breakfastFoods`, and widen `putOnList`'s `foods` parameter to `readonly (string | { name: string; amount: number | null; unit: string })[]`.
- [ ] **Step 4: Run** both files plus `packages/core/src/services/shopping*.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `Add a breakfast to the list at its servings`.

### Task 4: Agent tools, demo and docs

**Files:**
- Modify: `apps/web/src/server/mcp.ts:41, 89-90`
- Modify: `packages/cli/src/demo.ts:158-162`
- Modify: `docs/food.md`, and `docs/design.md:107`
- Test: `apps/web/e2e/agent.spec.ts` (only if it covers breakfasts today; otherwise leave it)

**Interfaces:**
- Consumes: the `saveUsual` input and the `usuals` shape from Task 2; `addFoods` from Task 3.
- Produces:
  - Tool descriptions:
    - `save_breakfast_or_snack`: breakfasts take labelled recipes (an existing id, or a new one inline), and snacks take kinds.
    - `list_breakfasts_and_snacks`: says breakfasts list their recipes.
  - The demo makes these breakfasts:
    - `Salmon bagel`: one recipe with Bagels, Cream cheese and Smoked salmon.
    - `Egg bagel`: Bagels, Eggs, Bacon, Lettuce, Tomatoes.
    - `Yogurt bowl`: Yogurt, Berries, Granola.
    - `Cereal`: Cereal.
    - Plus one breakfast with two recipes: `Pancake breakfast`, with Main `Pancakes` (servings 4, with amounts and two steps) and Side `Fruit salad`.
    - Snacks are unchanged.

- [ ] **Step 1: Update** the tool texts and the demo. The demo's recipes are added through `saveUsual`'s `new` entries.
- [ ] **Step 2: Update** `docs/food.md`. Breakfasts now use recipes; record the decisions in the spec. Snacks keep kinds. Update the "Approaches" note that once turned recipes down for breakfast.
- [ ] **Step 3: Run** `nix develop -c pnpm exec vitest run packages/cli` and `nix develop -c pnpm types`. Expected: PASS, apart from web type errors that Task 5 owns, which you list in the report.
- [ ] **Step 4: Commit** `Agent tools, demo and docs for breakfast recipes`.

### Task 5: Breakfast screens

**Files:**
- Modify: `apps/web/src/screens/usuals.tsx` (the Breakfast list, the add-to-list sheet, and the form for breakfasts; snack paths unchanged)
- Create: `apps/web/src/screens/breakfast.tsx` (screen at `/breakfast?id=`)
- Modify: `apps/web/src/client/paths.ts:3` (add `'/breakfast'`, and `'/breakfast/edit'` if the form is its own page), plus the app's screen table next to `/dinner`
- Test: `apps/web/e2e/dinners.spec.ts` (or a new `apps/web/e2e/breakfast.spec.ts`)

**Interfaces:**
- Consumes:
  - `usuals` (Task 2), `breakfastFoods` (Task 3), and `addFoods`/`createTrip` with amounts.
  - `Ingredients`, `Steps`, `useTimers`, `RecipeChoices`, `LabelInput` and `nextLabel` from `recipe-parts.tsx`.
  - `TabLinks`, as `dinner.tsx:98-108` uses it.
  - The draft and `for=` return used by `DinnerForm` (`dinner-forms.tsx:298-320`) for "New recipe".
- Produces:
  - **List row:** shows each breakfast's name, then `Ready to make` or `Needs …`, plus `Add to list`.
  - **Add to list:**
    - A servings step comes first: `StepperRow`, from 2, minimum 1.
    - Then a checklist of `breakfastFoods(...)` with amounts via `formatAmount`. What is at home is unticked.
    - Ticked foods go to `addFoods` with their amounts. With no open trip, `createTrip` works as today.
  - **Breakfast screen:**
    - Photo and name.
    - One tab per recipe when there are 2 or more.
    - Per tab: ingredients at the recipe's own servings (split into To buy and At home), and steps with timers.
    - Buttons: `Edit breakfast` and `Add to list`.
    - Foods at home with `Used up`.
  - **Breakfast form:**
    - Name and photo.
    - Recipe rows with labels.
    - `Add recipe` opens `RecipeChoices` in a sheet. `New recipe` uses the draft return.
    - `Save` is disabled until there is a name and at least 1 recipe. `Remove` works as today.

- [ ] **Step 1: Write the browser tests**, using the Task 4 demo:
  - `test('a breakfast shows its recipes as tabs')`: open Pancake breakfast → tabs `['Main', 'Side']`, and Pancakes' steps are visible.
  - `test('adding a breakfast asks servings and scales the list')`: Pancake breakfast at 2 servings → the checklist shows Pancakes' amounts halved from 4. Add → the trip has those amounts.
  - `test('a breakfast is built from library recipes')`: new breakfast, Add recipe, search, pick, Save → it shows in the list with `Needs …` or `Ready to make`.
- [ ] **Step 2: Build and run** `nix develop -c pnpm --filter @planner/web build`, then those specs. Expected: FAIL.
- [ ] **Step 3: Implement** the screens. Snacks keep their current UI unchanged.
- [ ] **Step 4: Build again and run** the breakfast specs plus `dinners`, `screens`, `layout` and `motion`. Expected: PASS. Then run `nix develop -c pnpm types`: 0 errors.
- [ ] **Step 5: Commit** `Breakfast screen and form built from recipes`.

### Task 6: Final checks and rehearsal

- [ ] **Step 1: Run** `nix develop -c pnpm test`, `nix develop -c pnpm types`, the web build, and all Playwright specs. Save logs and report exit codes.
- [ ] **Step 2: Rehearse** on a fresh copy of the household's database, which the owner provides; the last copy was deleted. Run the migration on a copy outside the repo, then compare `usuals` before and after: breakfast count (one per kind), each breakfast's foods equal to its old kind's foods, snacks identical, and the level-tracked pantry items unchanged.
- [ ] **Step 3: Walk the owner through** each difference, one short piece at a time. Delete the copies when the owner says so.
