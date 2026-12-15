# Reorder recipe steps

- [x] Steps get the same drag handle as ingredients
- [x] One day's dinner can keep its own step order
- [x] Timers move with their step

## Why

A recipe is sometimes typed in the wrong order. Today the only fix is to retype the steps.

## Design

- Each step in the recipe editor has a grip on its left. Drag it, or focus it and use the arrow keys.
- The step numbers follow the new order.
- Saving for all dates stores the steps in the new order.
- Saving only for one day stores `stepOrder` in that day's change, the same way as `ingredientOrder`. Steps the dinner gains later come after the rest.

## Approaches

- **Reuse `useReorder`** (chosen): the ingredient list already uses it, with touch and keyboard support.
- Up and down buttons: more taps, and different from the ingredient list.
- A drag-and-drop library: a new dependency for something the app already does.

## Left to the builder

- The handle's spoken label is "Move step N of M".
