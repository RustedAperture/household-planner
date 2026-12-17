# Measuring sizes for scaled recipes — short design

Checklist:
- [ ] Cups, tbsp and tsp show as real measuring sizes, display only
- [ ] Two modes per recipe: Exact (baking) and Loose (dinners), default Loose
- [ ] An Exact / Loose switch on the recipe, dinner and breakfast screens
- [ ] Shopping list uses Exact

## Why

Scaling a recipe written for 4 down to 2 gives amounts no one can measure, like "0.38 cup" or "⅛ cup".
The household wants every cup and spoon amount shown as something you can scoop. Baking needs it exact;
everyday dinners can be close, as long as nobody counts out six tablespoons.

## Approaches

- A: one measure within 10%. Rejected: ⅜ cup shows 6 tbsp, which means counting spoons.
- B: at most 3 spoonfuls, otherwise the nearest cup within 15% (Loose).
- C: a cup plus one spoon, exact (Exact).
- The owner picked B and C, switchable while cooking and remembered per recipe.

## What was decided (owner)

- Only cups, tbsp and tsp change. Grams, mL, lb, oz and counts stay as today.
- Sizes: cups ¼ ⅓ ½ ⅔ ¾ and whole; tbsp ½ and whole; tsp ⅛ ¼ ½ ¾ and whole.
- Exact: the largest cup that fits plus one spoon for the rest (⅜ cup → ¼ cup + 2 tbsp; 1⅛ cups → 1 cup + 2 tbsp).
- Loose: one measure, at most 3 spoonfuls, otherwise the nearest cup up to 15% off (⅜ cup → ⅓ cup).
- Nothing fits within 5% (Exact) or 15% (Loose), or under ⅛ tsp: show the amount as today.
- The switch: "Cups & spoons [ Exact | Loose ]" with the existing Segments control.
  Recipe screen under Servings; dinner under each recipe's name in its tab, before To buy; breakfast under "Amounts for N".
  Shown only when the recipe has cup, tbsp or tsp amounts. Saved on the recipe for both phones.
- Display only: the saved recipe keeps its exact amounts.

## My calls

- 1 cup = 16 tbsp = 48 tsp.
- A spoonful count is the whole number plus one for a fraction: 2½ tbsp is 3 scoops, 4 tsp is 4.
- On a tie, fewer scoops wins (½ tbsp over 1½ tsp).
- Exact first tries one measure (spoons at most 3 scoops) within 2%; otherwise it combines.
  At ¼ cup and up: largest cup that fits plus one spoon (at most 3 scoops). Under ¼ cup: whole tbsp plus one tsp size (2⅔ tbsp → 2 tbsp + 2 tsp).
- It applies everywhere a recipe amount shows, also at the written servings, so a written "6 tbsp" shows ⅓ cup in Loose.
- New and existing recipes start on Loose. No helper line under the switch.
- The shopping list always uses Exact so you buy enough. Editors (recipe form, list item form) keep showing the raw amount.
- Agents can set the mode with update_recipe.
