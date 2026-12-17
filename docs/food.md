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

## Cups and spoons

- A recipe shows cups, tablespoons and teaspoons as sizes a kitchen has, as Loose (the nearest size within 15%) or Exact (within 2%, else a cup plus spoons such as `¼ cup + 2 tbsp`). Each recipe remembers its choice, Loose at first.
- The switch sits under Servings on a recipe, under the recipe's name on a dinner tab, and under "Amounts for N" on a breakfast. It shows only when the recipe has a cup, tbsp or tsp amount.
- Display only: stored amounts, the recipe form and the shopping item form keep the plain amount. The shopping list, and a dinner's breakdown on a list item, always read Exact.

## Prep ahead and alerts

- A recipe can need prep ahead: `Overnight`, or a number of hours (over 1, up to 72, in half hours). It shows as a tag on the recipe and on its dinner tab.
- The recipe form suggests it from the steps ("marinate overnight", "chill 4 hours", a step timer over an hour). An import sets it the same way. The suggestion is only offered, and choosing `None` hides it until the steps change.
- Dinner time is a household setting on the weekly plan, 6:00 pm unless changed.
- An alert is sent as a phone notification when a planned dinner needs prep. Overnight goes at 8 pm the day before. Hours go at dinner time minus the hours, moved to 8 pm if that is 10 pm or later, or to 8 pm the day before if it is before 7 am.
- Each alert is sent once, within an hour of its time. Several recipes of one dinner with the same time make one notification.
- Each person turns notifications on for their own phone in Settings, under Just you. On an iPhone the app has to be on the Home Screen first.
