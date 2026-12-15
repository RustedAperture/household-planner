# Home money card

- [ ] One glance at Home shows what is left, savings against the goal and what goes to the cards.
- [ ] Anything needing attention shows on Home and opens the screen that fixes it.

## Why

Since v3 the budget covers savings, card payments, bills to check and set-up problems. Home's "Left to spend" card only shows budgets, so checking savings or a shortfall means opening Budget. The household wants the same priorities as the Budget screen (what is left, savings and extra payments, anything needing attention) on Home.

## Approaches

1. **Grow the existing card into "Money" (chosen).** One card, so Home stays one glance and dinners stay high.
2. A second "Savings and cards" card. Cleaner split, but taller on a phone.
3. Reuse the Budget screen's summary. Matches Budget but is taller than Home needs.

## Design

- Title "Money", with the receipts "to review" badge as today.
- The first three budgets as today: amount left, a bar, and "of $limit" or "over $limit" (over in the over and danger colours). Pay period and month rows stay as today, one row in a second half.
- Below a rule, side by side:
  - **Savings**: the goal-tone dot, net savings, a bar toward the goal, and "$X to the $goal goal" or "$X over the goal". No bar or goal line without a goal.
  - **Extra to cards**: the month-end total, with each lender's amount underneath.
  - Both open Settle up. Before the month's plan is started, the row reads "Plan <month>" and opens month setup.
- Alerts only when something needs attention, each opening what fixes it: bills to check (Cash flow), receipts with no payment method (the receipt), set-up problems (month setup, or Settle up for the lender split), a shortfall "Short $X this month" (Settle up). While short, the savings goal line is hidden. At most two lines, then "and N more" linking to Budget.

## Constraints

- Figures come from the same month forecast as Budget, so the two always agree.
- ChatGPT's overview keeps returning only what it does today; these figures stay behind Full budget access.
- Use invented amounts in tests and docs.

## Left to the builder

Component structure, the exact query shape, and styling within the app's existing card, bar, badge and warning styles.
