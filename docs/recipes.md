# Recipes

## Why

The same fries or sauce shows up in many dinners.
Sauces and baking each grew their own kind of dinner.
One library holds every recipe, and a dinner is built from them.

## What was decided

- One Recipes tab holds every recipe: mains, sides, sauces, baking. Tags tell them apart.
- A recipe exists once. An edit reaches every dinner that uses it.
- A dinner lists its recipes in order, each with a label: Main, Side, Sauce or anything typed. The dinner screen shows them as tabs.
- One planned day can swap, add or drop recipes without changing the dinner.
- A recipe has its own stars. A dinner's stars are the average of its recipes' stars.
- Ratings are asked per recipe after cooking. Easy dinners keep one rating of their own.
- The day's servings scale every recipe.
- Every recipe can be made as a batch, and put on a shopping trip.
- A batch counts servings. A day takes its own servings from it. Any shortfall is made fresh.
- A recipe cannot be removed while a dinner, an upcoming day or a trip uses it. Removing a dinner keeps its recipes.
- Agents can add, edit and attach recipes with the Dinners permission. They cannot make a batch, undo one, or say a trip recipe is made.

## Approaches

- **A recipe table, dinners list recipes (chosen).** Matches how the household thinks. Costs the most change.
- Recipes as dinners of a new type. Less change, but "dinner" would mean two things everywhere.
- Copy each recipe into its dinner. Ruled out: an edit would not reach the other dinners.

## How it is built

- `recipe` holds the ingredients and steps document, servings, source, tags and the original version kept on first edit.
- `dinner.recipes` is a list of `{ recipeId, label }`. `planned_dinner.recipes` replaces it for one day, and is null when the day follows the dinner.
- `recipe_batch` records each batch with the foods it used, so a purchase that syncs late still counts it.
- The batch at home is a pantry item linked by `recipe_id`, counting servings. Bought food with the same name never covers a recipe.
- Which days a batch covers is worked out in day order when read, and never stored. Cooking stores what was really used.
- A day uses what is left of a batch. The rest is made fresh, and the list buys only that.
- `trip_bake.recipe_id` puts any recipe on a trip. "Made it" takes its ingredients off the pantry. It is a real batch only when a saved dinner lists the recipe.
- Ratings are stored per recipe on the planned day. A cooked day keeps each recipe as it was made.
- The move from dinners, sauces and baking is one SQL migration. Recipes keep the id of the row they came from.
- Undo of a change made before the move is refused.
- The Notion import makes every page a recipe. A page that is not a sauce also gets a dinner with it as Main.
