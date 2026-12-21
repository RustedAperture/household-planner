# Plan meals directly from recipes

- [ ] Pick multiple recipes from a calendar day.
- [ ] Choose a main for the icon, name, photos and cooking tabs.
- [ ] Bring Easy meals into Recipes with optional stock tracking.
- [ ] Count freezer food in family meals and use it in date order.
- [ ] Record leftovers by recipe and storage location after cooking.
- [ ] Preserve the calendar, history and shopping data during the move.

The household wants to plan chicken and fries without maintaining a separate dinner that groups them. Keep dinner as the meal on a date. Remove the Dinners menu and the need for saved dinner combinations. Leave out pairing suggestions.

## 1. Planning a day

Keep the current 14-day Plan screen, selected day card and navigation. Tapping an empty date opens the recipe picker. Keep Add recipe on an empty day card, including shopping days. Change and Change recipes reopen the picker with the day's choices checked.

Use the current recipe search and rows with checkboxes. Allow one or more recipes without a two-recipe limit. Keep selections while searching. Save them together and return to the selected day. Keep Eating out, Move and Clear.

The first recipe checked is Main. Show its badge and offer Make main on other checked recipes. Keep rows still. If Main is unchecked, promote the earliest remaining selection. Keep selection order separately from the main choice.

## 2. Display and cooking

Put Main first in the meal name, 45° photo split and recipe tabs. Keep the others in selection order. Give each photo equal area. Open dinner shows the day's recipes together using the current cooking view. Preserve day-only edits, servings, notes, prep alerts, timers, cooking history and recipe ratings.

The main recipe supplies the day icon. Keep Protein, Vegetarian protein, Vegetarian, Carb and Easy. When saving, if the final main lacks a category, ask once and save the category on that recipe with the plan. Never require it for a side.

My call — use only available photos, with the current fallback if none exist. Keep full names accessible when the card needs to truncate. Canceling the category prompt returns to the unsaved selection. Count only the main toward weekly category goals.

## 3. Easy and stock

Easy covers ready-made and quick homemade food. Allow creation without ingredients or steps. Keep optional stock tracking, preferred brands and restocking targets. Show stock alongside recipes in the picker. Track each selected recipe, including sides.

Count frozen groceries and homemade batches in family meals, including halves. Ask once how many people the household usually feeds. Save it in Settings and use it for new days and freezer estimates. Day overrides leave the default alone. With a usual size of two, four people need two meals. Allow adjustments.

My call — for new batches suggest recipe servings divided by household size and let the user adjust before saving. Suggest the nearest half-meal for non-exact amounts and show the source portions. Preserve exact amounts internally until confirmed. Keep the household size used for each saved day and stock entry. A new default applies to new entries. Match supply to demand in portions so a settings change cannot create food or change existing allocations.

## 4. Planning with freezer food

Offer available stock to the earliest upcoming meal first, regardless of planning order. Scale the suggestion by that day's servings divided by household size. Let the household adjust or decline. An accepted suggestion follows date priority if plans change. Recalculate affected days and shopping needs on moves, edits and cancellations. Never double count stock.

With half a meal of frozen chicken, suggest using it and cooking half fresh. Scale ingredients and prep to the fresh share. When stock covers the whole recipe, show the amount to take from the freezer and skip fresh ingredients, cooking steps, timers and prep alerts for that recipe. For ready-made food, shop for the uncovered amount. Preserve manual shopping changes. Deduct stock only when marked cooked. Undo reverses the actual deductions. Keep corrections after cooking.

My call — show the proposed amounts in the picker before saving. Saving accepts visible suggestions. Carry a skip or adjusted maximum with the day. Show changes to other dates when reallocating. Cap use at available stock and actual need, using exact proportions for ingredient calculations. Keep count corrections and existing pantry level tracking available. Avoid charging both a finished item and its ingredients for the same portion.

## 4a. Leftovers after cooking

Show “Any leftovers?” on the rating screen with No preselected for a newly cooked meal. No extra tap is needed to continue. Choosing Yes lets the household select the recipes with leftovers. For each selected recipe, enter the amount in half-meal steps and choose Fridge or Freezer.

Save leftovers with the rating even when no stars are given. Reopening the rating shows the saved choices. Edits update the same stock entries without duplicating them. Undo cooking reverses those additions as well as the original deductions.

## 5. Moving existing data

Use recipe names for upcoming meals. Preserve the effective recipe list including swaps, day edits, notes and servings. Use the existing Main or first recipe. Keep past names, cooked snapshots and ratings intact. Keep eating out distinct from an empty day.

Estimate existing homemade stock from recorded portions and household size. Show each estimate for adjustment before confirmation. Until confirmation, continue allocating and deducting in original portions. Refresh the estimate if the balance changes before confirmation. Already meal-based groceries need no conversion.

My call — convert each Easy dinner into a recipe with its own stock links, retaining accompanying recipes as sides on planned days. Transfer unambiguous main categories. Leave conflicting categories for the next save, keeping the existing icon meanwhile. Preserve old dinner-only notes, photos and metadata in legacy records without a management menu. Keep historical links readable. Ensure repeated migration cannot duplicate stock or meals.

## Builder decisions

Choose storage, migration mechanics, routes and component boundaries. Keep existing planner integrations working, including assistant actions, shopping lists, reminders, offline data and undo. Verify the picker and cooking flow on mobile, date reordering, half-meal use, guest servings, conversions and preserved history with targeted checks.
