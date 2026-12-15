# Baking

- [ ] Baking recipes on their own list, edited like dinners
- [ ] "Bake this trip" puts a recipe on the next open trip
- [ ] The list counts its ingredients like a dinner's, with the same pantry checks
- [ ] "Baked it" takes its ingredients off the pantry, with undo

## Why

The household wants to make cookies or brownies and has nowhere to keep the recipe, and no way to get what it needs onto the shopping list. Every recipe today is a dinner, and only dinners on calendar days reach the list.

## Goals

- Keep baking recipes with ingredients, steps, a note, a photo and a source.
- Get what a recipe needs onto a shopping trip's list, skipping what is at home.
- Keep the pantry right after baking.

## Non-goals

- No calendar day for baking, and no rating.
- No double batches: one recipe on a trip is one batch.
- The baked goods are not tracked in the pantry.
- No carrying unbaked recipes over to the next trip.

## Anti-goals

- Baking must never be offered when picking a dinner.
- A list must never change by itself (design.md, "A changed dinner never changes a list by itself").

## Approaches

- **On a trip (chosen).** Bake this trip adds the recipe to a shopping trip, and the list treats it like a dinner: pantry checks, "Still have…?" questions, "Update list". Baking is mostly staples the household already has, so the pantry check is what keeps the list honest.
- An "Add to list" button. Simplest, but it adds flour, sugar and butter every time.
- A calendar day, like a dinner. Each day would need a second slot; Home's grid and day cards would change for occasional baking.

## Design

### Recipes

- A baking recipe is a `dinner` row of a new type `Baking`, as a sauce is one of type `Sauce` (see [sauces.md](../../sauces.md), "How it is built"). Editing, photos, notes, undo and "changed since you opened it" work as for dinners and sauces.
- Food gets a "Baking" tab next to Dinners, Breakfast, Snacks and Sauces, listing baking recipes with a New button. Its screen is the dinner screen without rating, calendar or sauces.
- Agents add and edit baking with the Dinners permission, as they do sauces: `list_baking` and an `add_baking` tool, mirroring `list_sauces` and `add_sauce`. `get_dinner` and `edit_recipe` already work by id.
- Agents can also put a recipe on a trip and take it off, with the Dinners permission, like planning a dinner. (Decided by the household.)

### On a trip

- A recipe's screen has "Bake this trip". It adds the recipe to the next trip that is not done (the open trip the list screen shows). With no such trip, the button says to start a trip first.
- A recipe waits on a trip at most once; once baked, it can go on the same trip again. The trip's list screen shows what is being baked, with a way to take each one off.
- Adding or taking one off never changes the list. The list offers what would change, and "Update list" does it, as for dinners.
- The list plans the recipe's ingredients with the trip's dinners (`planTrip` → `planList`), so pantry stock, "Still have…?" and "No, we have none" work unchanged. A baking entry counts as needed on the trip's shopping day.
- List items show that they are for the recipe, the way they name dinners.

### Baked it

- "Baked it" on a recipe that is on a trip takes one off each counted ingredient, as cooking or making a sauce batch does, then shows what is left to correct right there. Undo puts it all back. It uses the same pantry movements as a sauce batch.
- A baked entry no longer adds anything to that trip's list.
- "Baked it" works at any time, also after the trip is done, since people bake after they shop. It marks the recipe's latest entry. Undo returns it to unbaked, from the recipe screen as well as right after baking. (My call.)
- A baked entry cannot be taken off a trip; undo it first. (My call.)
- Once its trip is done, an unbaked entry sets nothing aside for later lists, as it no longer counts anywhere, and the recipe can still go on the next trip. (My call.)
- A food swapped on the list and bought is what Baked it takes off the pantry, as for a dinner.
- Agents cannot press Baked it or undo it, the same rule as sauce batches.

## Constraints

- Free to run; no new dependencies.
- Migrations are additive.
- `trip_item_need.planned_dinner_id` links to `planned_dinner`. A baking entry is not a planned dinner, so the need has to point at it some other way. Left to the builder, as long as one item can serve dinners and baking together.

## Left to the builder

- The table for baking on a trip (for example `trip_bake`: trip, recipe, baked at, baked by, foods used, removed at) and how needs point at it.
- How the Food tabs fit five names on a narrow phone.
- Copy on the trip's list screen and the recipe screen.
