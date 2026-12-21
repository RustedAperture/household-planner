# Recipe planning implementation plan

- [ ] 1. Preserve existing days and move planning to recipes.
- [ ] 2. Build the picker, meal card and cooking flow.
- [ ] 3. Introduce family meals and adjustable batch estimates.
- [ ] 4. Allocate stock, update shopping and record leftovers.
- [ ] 5. Connect remaining entry points and verify the complete flow.

**Goal** — Plan a meal directly from recipes and account for the food actually used.

**Architecture** — Keep the planned day as the stable identity for shopping, cooking and history. Keep old dinners readable. Use one date-ordered allocation for the picker, cooking view and trip needs.

**Stack** — TypeScript, React, Next.js, Drizzle, SQLite, Vitest and Playwright.

**Approved design** — [Recipe planning](../specs/2026-12-20-recipe-planning-design.md), including 4a.

**Execution** — Use superpowers:executing-plans for native work or superpowers:subagent-driven-development if selected. Council is the final project review.

## Global constraints

- Preserve household isolation, historical links, undo and manual shopping changes.
- Use the current 14-day planner. No saved combinations or pairing suggestions.
- Use disposable databases for migration tests. Never migrate live data during development.
- Run commands from the repository root in its development shell. Save verbose output to logs and preserve exit codes.
- Each numbered test cycle starts with the named failing assertion and ends with the same command passing. Commit only the task's files. Ship the five pieces together.

## Review focus

- A repeat migration must preserve day overrides and avoid duplicating Easy recipes.
- A filtered picker must keep selection order when Main changes.
- A stale freezer estimate must never overwrite a newer balance.
- An earlier meal outside the current trip must get first use of stock.
- Repeated ratings must never duplicate leftovers or undo another meal's stock.

### Task 1: Recipe-backed days

**Files** — packages/database/src/schema.ts, packages/database/migrations/, packages/core/src/services/{dinners,recipes,queries,mutations/dinners,mutations/recipes}.ts and packages/core/src/index.ts.

- [ ] Add services/recipe-planning-move.test.ts using the temporary SQLite fixture in recipes-move.test.ts starting at 0021_measures. Cover cooked history, eating out, an Easy dinner with sauce and a day-only salad swap. After two opens assert `expect(easyRecipes).toHaveLength(1)` and `expect(fridayNames).toEqual(['Roast chicken','Salad'])`. Check original IDs, notes, links, servings, ratings and snapshots.
- [ ] Run `pnpm test recipe-planning-move.test.ts` and confirm the old planner cannot supply these recipe-backed days.
- [ ] Add optional recipe category and preferred item link. Store ordered recipe references and mainRecipeId on the day. Distinguish a meal with recipe references from eating out even when dinnerId is null. Retain legacy links. Generate the next migration with `pnpm --filter @planner/database exec drizzle-kit generate --name recipe_planning` and inspect SQL before testing.
- [ ] Convert active Easy dinners once per household, preserving stock links, brands, targets and associated sides. For upcoming meals materialize overrides before defaults, select Main or first, and transfer uncontested categories. Retain old icons on conflicts until next save. Leave past records readable through the legacy path, including old notes and photos.
- [ ] Add services/dinners.test.ts cases for invalid or cross-household IDs, duplicate choices, missing category, moving, clearing and editing a planned day. Run `pnpm test services/dinners.test.ts` before implementing.
- [ ] Implement planRecipes({day, recipeIds, mainRecipeId, category?}) returning the planned ID. Validate Main membership and category, save both changes atomically and retain day edits for kept recipes. In services/recipes.ts expose orderedRecipes(rows: DinnerRecipe[], mainRecipeId: string): DinnerRecipe[] for display only. Preserve selection order in storage. Count only Main toward category goals.
- [ ] Rerun both targeted files and commit as `Plan days from ordered recipe choices while retaining dinner history`.

### Task 2: Picker and day view

**Files** — apps/web/src/screens/{home,dinners,dinner,dinner-forms,recipe-parts,recipe}.tsx, apps/web/src/components/{parts,meal-photo}.tsx, apps/web/src/client/{app.tsx,paths.ts} and apps/web/e2e/dinners.spec.ts.

- [ ] Add a “recipe picker” browser scenario. Select Fries, Salad and Chicken across searches. Choose Chicken as Main. Cancel the category prompt once, save and reopen. Assert `await expect(page.getByText('Chicken, Fries and Salad').first()).toBeVisible()`. Verify the icon, tabs and promotion of Fries on removing Chicken.
- [ ] Build the browser fixture with `pnpm build` before running Playwright, then run `pnpm test:browser dinners.spec.ts -g 'recipe picker'`. Expect the old dinner chooser to fail the scenario. Refresh the fixture after changes.
- [ ] Adapt Food and PickDinner. Route Food to Recipes, preserving other food sections and legacy links. Reuse SearchField, Rows and CheckBox with recipeIds in tick order and mainRecipeId independent of filtering. Keep Add recipe, Change, Move, Clear and Eating out. Cancel returns to the draft. Submit planRecipes once after any required category choice.
- [ ] Extend NewRecipe and EditRecipe with optional categories and Easy creation without ingredients or steps. Support optional tracked items. Preserve breakfast and snack recipe forms.
- [ ] Render MealPhoto({photoIds}: {photoIds: string[]}) on home and detail. Filter missing photos. Split at 60° from horizontal. Scale the height for the angle and solve each cut for its target fraction of the rectangle. Recompute on resize. Use the existing fallback for zero photos. Keep full accessible titles, Main first, and the current recipe tabs, timers, notes, prep and ratings.
- [ ] Repeat the picker test. Capture mobile and wide views with zero, one, two and four photos, checking crop, contrast and long names. Commit as `Choose and open several recipes from a calendar day`.

### Task 3: Family meals

**Files** — packages/database/src/schema.ts and migrations/, packages/core/src/{domain/family-meals,services/stock,services/queries,services/mutations/settings,services/mutations/pantry,services/mutations/dinners}.ts and apps/web/src/screens/{settings,pantry,recipe}.tsx.

- [ ] Add domain/family-meals.test.ts with `it.each([[6,4,1.5],[4,2,2],[5,4,1.5]])` asserting estimateMeals(portions, size). Add services/recipes.test.ts cases for a changed balance before confirmation and a changed default after confirmation. Assert `expect(remainingPortions).toBe(6)` for 1½ meals originally confirmed at four, even after changing the default to two.
- [ ] Run `pnpm test family-meals.test.ts services/recipes.test.ts`. Expect missing conversion and stale-balance handling.
- [ ] Add a positive household serving default and capture the size used on days and stock entries. Generate and inspect the additive migration using the step 1 command with --name family_meals. Ask once, allow Settings changes, seed new days and preserve existing servings. Keep grocery meal counts and pantry level tracking intact.
- [ ] Implement estimateMeals(portions: number, size: number): number using nearest half for display. Show original portions and allow half-step edits. Never silently discard small balances. Implement confirmBatch({pantryItemId, expectedPortions, meals, size}) with a transactional balance check. Refresh stale estimates. Until confirmation continue using exact original portions. Apply the same estimate when freezing new batches.
- [ ] Rerun both files and commit as `Preserve portions while displaying adjustable family meals`.

### Task 4: Stock and leftovers

**Files** — packages/core/src/{domain/recipes,domain/shopping,services/recipes,services/trips,services/stock,services/prep-alerts,services/queries,services/mutations/dinners,services/mutations/undo}.ts, packages/database/src/schema.ts and migrations/, apps/web/src/screens/{dinners,dinner,plan-trip,shopping-list,pantry}.tsx.

- [ ] Extend services/trip-recipes.test.ts and services/prep-alerts.test.ts. Plan Friday first then Wednesday across trips. With two frozen portions and four diners on each day assert `expect([wed.fromBatch,fri.fromBatch]).toEqual([2,0])`. Check half ingredients, full coverage without fresh prep, skipped stock, moves, guest scaling and manually changed list items.
- [ ] Run `pnpm test trip-recipes.test.ts prep-alerts.test.ts`. Verify failure on cross-trip allocation or skipped stock.
- [ ] Extend planBatches and recipesToCook to calculate all eligible earlier days before slicing to a trip. Persist per-recipe limits including zero for skip. Use the day and stock size snapshots to compare portions. Clamp to demand and availability. Include tracked sides, planned batches only from their availability date and shared pantry items only once. Return source item IDs and amounts for deductions.
- [ ] Show counts and locations, proposed amounts and affected dates before saving. Recompute after moves, overrides, stock changes and cancellations. Use existing trip comparison and selective remakeList for affected generated needs on open trips. Protect manual edits, removals, purchases and unrelated rows. Scale fresh ingredients and steps. Hide fresh prep, timers and steps on fully covered recipes.
- [ ] In services/dinners.test.ts add “leftover correction” covering No, Yes without stars, half chicken in Fridge, fries in Freezer, editing, repeat save and undo. Assert `expect(chickenMealsAdded).toBe(0.5)` after repeat save and compare both balances to their starting values after undo. Run `pnpm test services/dinners.test.ts -t 'leftover correction'` and confirm failure.
- [ ] Record actual source movements on markCooked. Extend rating input with leftovers per recipe containing place and meals. Use independent recipe and location balances with stable movement IDs per planned day and recipe. Persist allocation limits before testing skips and location-specific choices before testing corrections. Generate and inspect each migration with the step 1 command using distinct names. Replace prior additions on edit, reverse that day's additions and deductions on undo. Preserve unrelated movements and corrections.
- [ ] Add “Any leftovers?” to RateDinner, default No on first rating, restore prior choices on edit. Allow Yes per recipe with Fridge or Freezer and half steps. Save with or without stars. Recalculate affected upcoming needs.
- [ ] Rerun the three targeted files and commit as `Allocate food in date order and reconcile leftovers on rating`.

### Task 5: Integration and final verification

**Files** — apps/web/src/server/mcp.ts, apps/web/src/client/{saved.ts,paths.ts,app.tsx}, apps/web/e2e/{agent,dinners,shopping}.spec.ts and packages/core/src/services/queries.ts.

- [ ] Add focused “recipe planning” cases for assistant planning, legacy deep links, cached shopping, editing leftovers and undo. Verify `await expect(page.getByText('½ meal left').first()).toBeVisible()` after saving half a meal. Check the assistant and app report the same selected recipes and the same changed shopping quantities.
- [ ] Run the refreshed browser fixture with `pnpm test:browser agent.spec.ts dinners.spec.ts shopping.spec.ts -g 'recipe planning|recipe picker'`. Expect the old assistant contract to fail before integration.
- [ ] Update assistant actions and instructions for planRecipes, stock, leftovers and automatic updates to affected list needs. Preserve access checks. Resolve old links to history or the relevant day. Refresh cached lists after changes and reconnect. Keep breakfast, pantry, receipts and trip planning reachable.
- [ ] Run `pnpm types`, the targeted Vitest files above and the refreshed focused browser scenarios. Record named results and before/after screenshots. Leave the full suite to CI.
- [ ] Commit as `Connect recipe planning across assistant and shopping flows`. Run council on the complete project, resolve findings, repeat affected checks and report remaining limitations.
