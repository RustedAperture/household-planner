# Breakfast and snacks

## Why

Breakfast, lunch and snacks follow a rotation that changes with the mood. Nobody plans them by day, and nobody wants bagels bought every week. The app had no place to see the rotation or put part of it on a list.

## What was decided

- The Dinners tab becomes Food, with a switch: Dinners, Breakfast, Snacks, Recipes. Breakfast covers lunch.
- A breakfast is made of labelled recipes from the library, such as Main Pancakes and Side Fruit salad. A new recipe can be written while saving the breakfast. A salmon bagel is one recipe needing bagels, cream cheese and smoked salmon.
- A snack keeps kinds, and each kind has its own things to buy.
- "Add to list" asks a breakfast's servings, from 2, then shows a checklist of what its recipes need for that many. A snack shows the checklist of its chosen kind. What is at home is unticked. A snack with no kinds goes straight on.
- It goes on the next open trip, with the last price and store. What is already on the list is not added twice. With no open trip, the app offers to start one.
- Each breakfast or snack kind says "Ready to make" or what it needs. "Used up" takes something off again.
- Nothing is planned by day, and nothing is added by itself.

## Approaches

- **An item with kinds, on top of the pantry and the lists (chosen).** Stock and prices already work there.
- "Keep on hand" on preferred items. It would buy bagels every time they ran out, whatever the mood.
- Recipes like dinners. Once turned down as too much to fill in for a bagel. Reversed for breakfasts: a recipe can be one line of foods, and the library then gives steps, servings and reuse when wanted. Snacks still have no recipes.

## How it is built

- One table, `usual`: area, name, photo, and kinds as JSON for snacks, each with a name and foods. A breakfast lists `recipes` instead, each with a label and a recipe id, and refuses kinds.
- Being at home, on the list or missing is worked out when read, by the food's name.
- The next open trip is the first one from today on. A past one only counts if nothing on it was ticked or skipped.
- Something from the rotation is tracked as in stock, low or out from the first time it is bought, because "1 dinner" of cereal means nothing. A snack kind's, or a breakfast recipe's, other foods, such as bacon, are counted as before, since dinners use them too. So is food the pantry already counted.
