# Sauces

## Why

A sauce can go with certain dinners every time, be picked on the day, or be made as a batch for several dinners.

## What was decided

- Sauces have their own list next to Dinners. They are never offered when picking a dinner.
- A dinner can have several, for good or for one day.
- A sauce has a name, ingredients, steps, a note, a photo and how many dinners it makes. It has no rating.
- The sauce's ingredients and steps show under the dinner's, with their own heading.
- "Made a batch" takes one dinner off each counted ingredient, as cooking does, and puts the sauce in the pantry. It then shows what is left, to correct right there. Undo puts everything back.
- Cooking a dinner takes one off the batch. With no batch left, the sauce is made fresh, and its ingredients come off with the dinner's. Both show on the rating page.
- The list leaves out a sauce's ingredients while a batch covers the dinner. When the batch runs out partway through the plan, the next dinner needs them.
- A fresh sauce scales with the dinner. One that makes several dinners goes on the list as one full batch.
- Agents can add, edit and attach sauces with the Dinners permission. They cannot make or undo a batch.

## Approaches

- **Linked, with batches (chosen).** An edit to a sauce reaches every dinner, and the pantry already counts food in dinners.
- Linked, no batches. Less work, but the list would ask for ingredients while a full jar is in the fridge.
- Copied into the dinner. Simplest, but an edit would not reach dinners that already have the sauce.

## How it is built

- A sauce is a `dinner` row of type `Sauce`, as an easy dinner is one of type `Easy`. So recipes, photos, notes, undo and "changed since you opened it" work as they do for dinners.
- `dinner.sauce_ids` holds the sauces for good. `planned_dinner.sauce_ids` replaces them for one day, and is null when the day follows the dinner.
- `sauce_batch` records each batch with the foods it used, so a purchase that syncs late still counts it.
- The batch at home is the pantry item with the sauce's name.
- Which planned dinners a batch covers is worked out in day order when read, and never stored. Cooking stores what was really used.
- Buying a ready-made jar does not take rows off the list while someone shops. The list says "no dinner needs it" instead.
- When a sauce that makes 4 dinners is made fresh with a dinner, the other 3 go in the pantry. The rating page shows them.
