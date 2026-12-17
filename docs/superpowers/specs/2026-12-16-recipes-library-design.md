# Recipes library: dinners built from recipes

- [ ] One Recipes library holds every recipe: mains, sides, sauces, baking
- [ ] A dinner is built from labelled recipes (Main, Side, Sauce…), shown as tabs
- [ ] One planned day can swap, add or drop a recipe
- [ ] Recipes have tags and stars; a dinner's stars are the average of its recipes'
- [ ] Batches and "Put on a trip" work for every recipe
- [ ] Food tabs: Dinners, Breakfast, Snacks, Recipes (Sauces and Baking tabs go)
- [ ] Existing dinners, sauces, baking, batches, trips and ratings move over unchanged in meaning

This is project 1 of 3. Importing several links into one dinner and the long-prep (marinade) alert are separate projects that come after.

## Why

The same fries or honey garlic sauce shows up in many dinners. Today each dinner holds one recipe, so a side has to be typed into every dinner, or added as a separate sauce. Sauces and baking each grew their own special kind of "dinner". The household wants one place for recipes, and dinners made from them, so a dinner keeps its main, sides and sauce together.

## Goals

- A recipe exists once and is used by any number of dinners. Editing it changes it everywhere.
- A dinner holds several recipes, each with a label the household chooses.
- One planned day can change which recipes it uses without changing the dinner.
- Any recipe can be made as a batch and kept in the pantry, as sauces can today.
- Any recipe can be put on a shopping trip, as baking can today.
- Everything already in the app keeps working and keeps its meaning.

## Non-goals

- Importing several links into one dinner (project 2, next).
- The overnight or more-than-an-hour prep alert (project 3).
- Breakfasts built from recipes. The owner wants it, as the very next project after this one, using this library. Nothing here should make that harder.
- A dinner-level rating separate from its recipes.
- Per-recipe servings on a planned day: the day has one servings number.

## Anti-goals

- A list must never change by itself (design.md). A changed recipe, label list or day swap only offers changes.
- No lost data: every dinner, sauce, baking recipe, batch, trip bake, rating, day change and cooked snapshot survives the move.
- Cooked history never changes when a recipe is edited later.

## Approaches

1. **A new `recipe` table (chosen).** Recipes get their own table. A dinner holds a list of `{ recipeId, label }`. The model matches how the household thinks: dinners are built from recipes. Costs the most change: about 110 places read `dinner.recipe`, sauces or bakes today.
2. **Recipes as `dinner` rows of a new type,** as sauces and baking are now. Less change up front, but "dinner" would mean two things in every query, and that confusion grows.
3. **Copy each recipe into its dinner.** Ruled out: the household wants shared recipes.

The owner picked 1.

## Design

### Recipes

- A recipe has: name, ingredients, steps, servings (what the recipe is written for), photo, source, link, note, tags, and the original version kept on first edit (as `dinner.original` does now).
- Tags work as dinner tags do. Old sauces get the tag "Sauce", old baking gets "Baking".
- A recipe's stars are the average of every rating it has been given, in any dinner, rounded to a whole star, as dinner ratings are today. A recipe with no ratings shows no stars.

### Dinners

- A dinner keeps: name, type (Protein, Vegetarian protein, Vegetarian, Carb, Easy), tags, photo, note, and servings (the default for a planned day).
- It holds an ordered list of recipes, each with a label. Labels are free text; Main, Side and Sauce are offered as suggestions.
- The same recipe may not appear twice in one dinner. (My call.)
- A dinner's stars are the average of its recipes' stars, counting only recipes that have any. A one-recipe dinner shows that recipe's stars. "Favourite" (4+ stars) follows from this.
- Easy dinners keep their item and their own rating, as today. They have no Main, but may list recipes such as a sauce, since Easy dinners can have sauces today (`setSauces` in `mutations/dinners.ts`). (My call, from review.)
- Types `Sauce` and `Baking` go away.

### One planned day

- A planned day can hold its own recipe list. It replaces the dinner's list for that day, the way `planned_dinner.sauce_ids` does now. Null follows the dinner.
- Per-day edits to ingredients and steps (`dayChange`, ingredient and step order) keep working, now held per recipe on that day.
- The day's servings scale every recipe: a recipe that serves 4 is halved for a day of 2.
- A recipe a batch covers is not bought and nothing is made fresh, as sauce batches work today.
- Made fresh, every recipe scales to the day's servings, sauces included. "Makes N dinners" goes away (decided by the owner), and nothing extra goes in the pantry when a recipe is made fresh. An open list with a sauce that made several dinners will offer a smaller amount through "Update list"; it never changes by itself.

### Removing

- A recipe cannot be removed while a saved dinner lists it, an upcoming uncooked day lists it, or it waits unmade on a trip. The refusal names the dinner, date or trip. (My call; today's `refuseIfServed` already checks upcoming days.)
- Removing a dinner leaves its recipes in the library. (My call: the library is the point, and a recipe can be reused later.)
- History stays, as today.

### Cooking and rating

- "Cooked it" covers the whole dinner. The cooked snapshot keeps each recipe as it was cooked, with its label, and whether a batch covered it.
- The rating page after cooking asks for stars for each recipe. No dinner-level stars, except for Easy dinners.
- Rating is still optional, and "not cooked" still works as today.

### Batches and trips (for every recipe)

- Every recipe screen has "Made a batch" and "Put on a trip".
- "Made a batch" works as sauce batches do now (docs/sauces.md). It makes the whole recipe as written, takes its counted ingredients off the pantry, puts the recipe in the pantry, and shows what is left to correct. Undo puts it all back.
- A batch holds the recipe's servings. Each planned day that uses it takes that day's servings. Honey garlic sauce written for 8 covers 4 dinners for 2, and a day for 4 uses two dinners' worth. (The owner decided this; the day-for-4 rule is my call.) How the pantry item shows what is left is left to the builder.
- A batch at home is tied to its recipe by id, not by food name, and counts finite servings. Today a sauce batch is the pantry item with the sauce's name (`batchesAtHome` in `services/sauces.ts`), and a level-tracked "in stock" covers every dinner. For every recipe that would let bought "Fries" or "Rice" cancel those recipes' ingredients. (My call, from review.)
- When a batch has fewer servings left than a day needs, the day uses what is left and the rest is made fresh. The list buys only the rest. Shopping, cooking, the cooked snapshot and undo all follow this one rule. (My call, from review: nothing is left sitting in the fridge.)
- A batch at home covers the next planned dinners that use that recipe, in day order, as sauce batches do now. The list skips those ingredients.
- A recipe with no batch left is made fresh with the dinner, as now.
- "Put on a trip" works as "Bake this trip" does now. "Made it" on a recipe from a trip takes its ingredients off the pantry. If any saved dinner lists the recipe, it is a real batch: in the pantry, covering planned days in day order, undone like "Made a batch". If none does, nothing is added to the pantry, as with baking today. (My call.)
- Agents still cannot make or undo a batch, or say a trip recipe is made.

### Screens

- **Food tabs:** Dinners, Breakfast, Snacks, Recipes, in that order. Sauces and Baking tabs go.
- **Recipes tab:** every recipe, filtered by tag, with a New button.
- **Recipe screen:** photo, name, link, stars, tags; ingredients and steps with a servings stepper; "Used in" listing the dinners that use it; Made a batch, Put on a trip, Edit, Remove.
- **Dinner screen:** header with photo, name, stars, tags. Under it, a tab for each recipe, showing its label. Each tab shows that recipe's ingredients (To buy / At home when on an open list), steps, link and stars, or "From your batch".
  - The tab bar shows only when there are 2 or more recipes. (My call.)
  - Timers keep running when switching tabs; a tab with a running timer shows a dot. (My call.)
  - "Change sauces" becomes "Change recipes" on a planned day: swap, add or drop recipes for that day.
- **Dinner form:** name, type, tags, photo, note, servings, then the recipe list. Each row has a label and a recipe, and can be reordered and removed. "Add recipe" picks from the library or opens a new recipe.
- **Editing a recipe from a dinner** edits the shared recipe. The form shows "Used in N dinners" when N > 1. (My call.)
- **Recipe form:** what the dinner form has for a recipe today (ingredients, steps, servings, source, link, photo, note, tags), plus "Import from link" as today.

### Moving existing data

- Each dinner that is not Easy, Sauce or Baking becomes a dinner plus one recipe with the same name, ingredients, steps, servings, source, link, photo and original. The dinner lists it as "Main". The dinner's note and tags stay on the dinner.
- Each `Sauce` dinner becomes a recipe tagged "Sauce". Its servings are its old makes × the servings most of its dinners have (else 2), so a batch still covers the same number of dinners. (My call: a sauce was written for that many dinners at its dinner's servings.) Every dinner with it in `sauce_ids` lists it after Main, labelled "Sauce", or with the sauce's name when the dinner has 2 or more sauces. (My call.)
- A planned day with its own `sauce_ids` gets its own recipe list: the dinner's Main plus those sauces.
- Each `Baking` dinner becomes a recipe tagged "Baking". Its trip bakes point at the recipe.
- `sauce_batch` rows point at the recipe made from the sauce.
- Batch stock at home keeps its meaning. The pantry items that hold sauce batches today, including partly used ones and leftovers from a sauce made fresh, become that recipe's batch stock. Dinners left are converted to servings with the same multiplier used for the recipe's servings. Their pantry movements stay replayable and undoable. (From review.)
- Easy dinners with sauces list those sauces as recipes, with no Main.
- Each past per-day dinner rating becomes that day's rating for its Main recipe, so dinners keep their stars. (My call.)
- `dayChange` and step/ingredient order on planned days move onto that day's Main recipe.
- Cooked snapshots are kept as they are. Screens that show an old snapshot read its old shape, and so does the pantry replay: a purchase that syncs late still takes what an old cooked dinner and its sauces used (`takeCookedSince` in `services/stock.ts`). (From review.)
- Undo of a change made before the move is refused with "Changed before recipes moved, so it can't be undone". The change log is not rewritten. (My call.) Whether a batch or bake made before the move can still be undone from its own Undo button is left to the builder: keep it if it comes cheaply.
- Recipes keep the id of the dinner, sauce or baking row they came from, so batches, trip bakes and day changes keep pointing at the right thing. (Approved by the owner.)
- The move is one hand-written SQL migration that runs on startup in the migrator's single transaction: all or nothing. No TypeScript data step. (Approved by the owner.)
- Before it ships, the move is rehearsed on a copy of the household's real database, kept outside the repo. Compare before and after: counts of dinners and recipes, stars, batch amounts left, and what each open trip's list would plan. The only expected difference is sauces that made several dinners now scaling.
- A change still waiting on a phone from the old version (for example `setSauces`, `addSauce`, `addBaking`, `bakeThisTrip`) is refused with a message to do it again; it is never half-applied.
- Unraid's appdata backup is the fallback. No new backup step (project rule).
- The move must not trigger a table rebuild on `household` (see the migration note in project memory: the migrator runs in a transaction with foreign keys on).

### Agents (MCP)

- `list_recipes`, `get_recipe`, `add_recipe`, `update_recipe`, `edit_recipe` (by recipe id), `remove_recipe`.
- `add_dinner` takes a list of `{ recipeId, label }`, or new recipes to create.
- `set_recipes` replaces `set_sauces`: a dinner's list for all dates, or one planned day's.
- `add_sauce`, `list_sauces`, `add_baking`, `list_baking` go. `bake_this_trip` and `take_off_trip` become `put_on_trip` and `take_off_trip` for any recipe.
- `rate_dinner` takes stars per recipe.
- All with the Dinners permission, as now.

### Docs

- docs/sauces.md and the baking design are replaced by a new docs/recipes.md describing this. design.md's data model lines are updated.

## Left to the builder

- Schema shape: a JSON list on `dinner` and `planned_dinner` (as `sauce_ids` is now) or a join table, and where per-recipe day changes and per-recipe ratings are stored.
- Renaming `sauce_batch` and `trip_bake` columns or tables.
- Tab look and animation (motion, as everywhere in the app).
- How the existing e2e and unit tests are reshaped.
