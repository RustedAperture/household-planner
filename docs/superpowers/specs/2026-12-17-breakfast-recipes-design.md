# Breakfast recipes

## Checklist

- [ ] A breakfast is a name plus labelled recipes from the shared library, shown as tabs
- [ ] Breakfast kinds go away; Snacks keep kinds
- [ ] Each existing breakfast kind becomes its own breakfast with one recipe
- [ ] "Add to list" asks servings (from 2), then a scaled checklist
- [ ] Still a rotation: never planned by day, nothing added by itself
- [ ] Kept in the `usual` table (owner's choice), with a new tabbed screen and form

## Why

Breakfast and lunch are a rotation picked by mood ([food.md](../../food.md)). Each breakfast has kinds, and a kind is only a list of foods. The owner wants amounts and steps, like dinners: "kinds sort of solved that but not as well as recipes would". The recipes library ([2026-12-16-recipes-library-design.md](2026-12-16-recipes-library-design.md)) now gives every recipe amounts, steps, servings, tags and stars, and dinners are built from it.

## Goals

- A breakfast is built like a dinner: a name and photo, plus labelled recipes from the shared Recipes library (for example Main, Side). The breakfast screen shows one tab per recipe, with its ingredients, steps and timers, as a dinner does.
- "Add to list" asks how many servings, starting at 2. It then shows the checklist with each recipe's ingredients scaled from the recipe's servings to the servings chosen. What is at home is unticked. It goes on the next open trip, as today.
- Each breakfast still says "Ready to make" or what it needs, and its foods at home can be marked "Used up".
- Breakfast recipes live in the shared Recipes tab, like dinner recipes.

## Non-goals

- Planning breakfasts by day. Breakfast stays a rotation.
- Snacks. They keep their kinds, unchanged.
- Batches, trips ("Put on a trip") and ratings for breakfasts. The recipes keep what the library already gives them, but a breakfast adds nothing new to these.
- Importing breakfasts from links. Multi-link import is a later project.

## Anti-goals

- A bagel must not take more effort than it does now. A recipe with ingredients and no amounts or steps is a fine breakfast recipe.
- Nothing goes on a list by itself.
- Snacks must not change behaviour.

## Approaches

- **Keep the `usual` table, swapping kinds for a recipe list on breakfasts (chosen by the owner).** The add-to-list and stock code stay where they are. It needs a tabbed breakfast screen and form.
- Breakfasts as a new dinner type. This gets the dinner screen for free, but needs guards everywhere dinners are planned and listed. Not chosen.
- A new breakfast table. It duplicates both. Not chosen.

## What was decided

- **Shape:** a breakfast `usual` row gets `recipes: { recipeId, label }[]`, the same shape as `dinner.recipes`. Breakfast rows have no kinds. Snack rows keep `kinds` and have no recipes.
- **Moving the data:** one SQL migration. For each breakfast kind:
  - It becomes its own breakfast, named after the kind (for example "Salmon bagel"), with one recipe of the same name.
  - Its foods become ingredients with no amount.
  - A breakfast with no kinds becomes one breakfast with a single recipe whose one ingredient is the breakfast's own name.
  - The first breakfast from an item keeps the item's id and photo.
- **Servings:** "Add to list" starts at 2 servings. Amounts scale from each recipe's servings. An ingredient with no amount goes on with no amount.

## My calls (owner may correct)

- Labels: the first recipe defaults to `Main`, later ones to `Side`, the same as dinners.
- Moved recipes get `servings` 2, so nothing scales until someone fills in amounts.
- An ingredient already on the next list is not added twice, and its amount is left alone, the same as today.
- **Level tracking stays on `usual.foodKey`.** `isUsual` still matches it, so food first bought under that key is tracked as in stock, low or out. Other ingredients are counted as before.
  - A moved breakfast keeps its original item's `foodKey`. "Salmon bagel" keeps `bagel`, so Bagels already tracked by level stay that way.
  - A new breakfast's `foodKey` comes from its name, as today.
- **"Ready to make" and "Used up" read the recipes' ingredients.** The item's own name is no longer a food to check. A breakfast is ready when every ingredient that isn't optional is at home. Otherwise it reads "Needs …", listing what is missing.
- **A breakfast needs at least one recipe.** It is refused otherwise.
- **Moved recipes are tagged `Breakfast`,** so the Recipes tab and the dinner picker's search can tell them apart. There is no new filter.
- **The move uses the recipes migration's pattern:**
  - Fresh ids for the extra breakfasts, made in SQL.
  - A move date that refuses undo of breakfast changes made before the move.
  - Old waiting phone changes to breakfasts are refused.
  - A kind can't be empty today (`saveUsual` requires one food), so no empty case exists.
- Removing a recipe from the library is refused while a live breakfast lists it, like dinners.
- **Agent tools:**
  - `save_breakfast_or_snack` takes a breakfast's recipes the way `addDinner` does: an existing recipe id, or a new recipe inline, each with a label.
  - Sending `kinds` for a breakfast is refused. Snacks keep kinds.
  - `list_breakfasts_and_snacks` returns breakfast recipes instead of kinds.
- The household's database copy is rehearsed before shipping, as with the recipes library.

## Left to the builder

- How much of the dinner screen's tabs, ingredients and steps parts to reuse for the breakfast screen.
- Whether "Add to list" sends amounts through `addFoods` or a new mutation. Today `addFoods` takes names only.
- Copy for the servings step and the empty states, in the app's voice.
