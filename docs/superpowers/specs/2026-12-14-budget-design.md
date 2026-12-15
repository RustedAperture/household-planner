# Household budget v3

- [ ] Enter an expense once and see its effect on spending and payments.
- [ ] Start a month from the previous plan and review changing bills.
- [ ] See category balances, savings, extra payments and anything needing attention.
- [ ] Decide what to send each lender and what to keep in savings.
- [ ] Let either adult manage the budget and approve exact changes in chat.

The household wants to stop retyping receipts into a spreadsheet. The app should answer two different questions at a glance. How much can we spend? How much should we send each lender? A debit purchase changes the first answer without adding to the second.

This is a household forecast. People move money themselves. No bank connections, interest calculations, automatic transfers, payroll engine or spreadsheet import. The app must work without ChatGPT.

## 1. First use

Use normal monthly setup to enter the current month by hand and compare it with the sheet. Start the next full month in the app. Leave older spreadsheet history alone. Keep all existing planner history, including receipts, categories, notes and split costs. Never re-enter spending as an opening total.

## 2. Starting a month

Either adult can start a month early. Until then existing spending views still work. Copy both halves’ income, bills, review preferences, spending limits, automatic saving amounts, savings settings, payment destinations and both percentage splits. Keep usual take-home pay separately from temporary increases. Start January with usual pay.

Use the existing two pay periods and their editable boundaries. Copy planned dates by day of month. Keep previously assigned receipts and split shares. Start with fresh review flags, no copied transactions, bank corrections, overage reductions or confirmed transfers. Starting twice must leave the first plan intact.

## 3. Bills and reimbursements

Show dated income and outgoings in each half with a running remainder. Enter regular statement payments as bills, separate from advances and extra payments. Let people add, change or remove rows. Only bills selected for monthly review start flagged. Count the copied amount until edited or confirmed unchanged. Show the outstanding count above the list.

Enter reimbursements separately as income using the relevant lines of the bill. Keep the full bill as an outgoing and the reimbursement in its expected period even if it arrives late.

## 4. Savings balances

For each account, copy the prior projected close into an editable opening amount. Enter openings manually on first use. Reconcile by replacing an opening with the actual balance. Neither side of this copy changes when the other month is later edited.

## 5. Receipts

Keep the existing photo and blank receipt flows, category defaults, item overrides, tax, discount and confirmation checks. Use the receipt’s existing Paid with choice, including the usual card. Before confirming any new spending receipt, require a method classified as debit or credit. If the selected method is unclassified, ask the person to classify it or choose another. A draft contributes nothing.

For each confirmed line use the final allocated cents, effective category and receipt payment method. Derive totals from current confirmed records. Recompute affected totals after corrections, removal, undo or re-confirmation. Changing only the assigned period moves spending and credit obligations but leaves the debit deduction on the purchase date (section 19). Manual bank corrections stay untouched. Keep pantry, price and shopping behaviour intact.

## 6. Advance payments

Choose the regular credit card receiving advances. Plan a payment on the 1st and 15th even when shopping periods move. Each payment includes that half’s grocery and leisure allowances plus half the sum of both halves’ base pet allowances. Use the base allowances before carry. Keep one source of spending limits across Settings, Budget, Home and shopping.

First-half surplus or excess changes second-half spending room. It never changes the second advance. At month-end unspent advances have already reduced debt. Start the new month fresh.

## 7. Debit and adjustments

Debit spending counts toward the category and reduces chequing once for the full purchase. It never generates a card payment. Show the automatic deduction separately from signed manual bank corrections in either half. Corrections affect only chequing. A debit Additional Expense is already paid.

## 8. Overages

For each advance-funded category, compare the month’s spending on the advance card with that category’s advances. Add the positive differences without netting against underspending elsewhere. Plan that amount for the advance card before dividing the remaining money.

Allow a dollar reduction for the month. Preserve that reduction when receipts change. The payment is at least zero. For example, an excess of $63 with a $17 reduction gives $46. Another $8 of card spending raises it to $54. Another $8 by debit changes spending and chequing only.

## 9. Additional Expenses

On credit, reserve the full purchase for the card used in the assigned budget month by default. For an explicit split, use the existing consecutive pay-period shares. Sum only the shares belonging to each month for that month’s payment. Before confirming show how much will remain unpaid beyond month-end. Two shares within the same month are both due that month.

## 10. Car charging

Track provider and amount. Show provider totals by pay period and month. Home charging is informational, already covered by the utility bill. Default away charging to the designated card regardless of provider. Plan one separate payment per pay period for each card actually used, subject to section 18. Exclude those charges from advances, Additional Expenses and month-end payments.

## 11. Dividing the remainder

Work in integer cents. The monthly remainder before the split is the sum of both halves.

- Add income, reimbursements, signed corrections and confirmed returns from savings.
- Subtract bills including regular card payments, automatic savings and advances.
- Subtract debit purchases and away charging payments.
- Reserve all card purchases due this month under sections 9 and 17 and the adjusted overage once.

Split a positive remainder by percentage among additional savings, travel and extra debt repayment. Divide the debt portion by a second set of percentages across cards and other lenders. People choose those weights. Preview dollar changes immediately. Require each split to total 100% on save.

For each lender show one month-end amount equal to its reserved purchases, applicable overage and share of extra debt repayment. The first two components have already been reserved. Never subtract the displayed payment again.

**Illustration with invented amounts.** After regular outgoings, advances, automatic savings, debit and charging, $863 remains. Reserve $91 of purchases and $32 of overages. Of the remaining $740, allocate 45% to savings ($333), 15% to travel ($111) and 40% to debt ($296). A 75/25 debt split gives $222 and $74. If the first card has both reserves, send $345 and $74. Payments plus new allocations total $863.

## 12. Savings

Show automatic savings plus additional savings and travel, less confirmed returns to chequing. Count the investment contribution inside automatic savings once. Show each projected close and their sum.

- Investments gain the investment contribution.
- General savings gain automatic savings less the investment contribution, plus additional savings, less confirmed returns to chequing.
- Travel gains its allocation.

Show the usual monthly goal beside net savings. Keep a gradual red through yellow to green scale with a readable amount. The goal guides decisions and never blocks a lower allocation.

## 13. Shortfalls

For a negative remainder keep percentages unchanged, allocate zero and show the gap. Suggest returning the gap from savings to chequing. Count only a confirmed transfer, increasing chequing and reducing savings by the same amount. Recompute the gap after every change. A suggestion alone has no effect.

## 14. People and ChatGPT

Both adults can see and edit everything in their household. Require a person to explicitly grant the connection full budget access before exposing income, balances or debt. Check that grant on every financial read, proposal preview and application. Existing connections retain only their prior read scope by default. Keep expanded data out of legacy responses without this grant. Present the old and new values and impact on totals in the same conversation. Either adult may confirm the exact preview there. Never move money.

Require a trusted human confirmation bound to the proposal in that chat. A model-supplied yes, a retry key or knowledge of a proposal ID is insufficient. The first gate for chat writes is to verify in the actual client that a trusted event identifies the approving adult, the conversation and the exact preview. If unavailable, keep proposals read-only and report the gap. In-chat confirmation remains a delivery requirement.

Recheck household membership, agent permissions, proposal identity and affected values at apply time. If inputs changed, show a fresh preview and require fresh confirmation. Apply once through the change runner. Cover existing direct budget writes including set_budgets so they cannot bypass confirmation. Suspend direct budget writes even if trusted confirmation is unavailable. Preserve human-only receipt confirmation and other existing restrictions.

## 15. Budget on a phone

Open on Month. Show alerts first only when present for unchecked bills, receipts awaiting review and shortfalls. Give category balances and side-by-side projected savings and extra payment totals priority on the first screen. Tap a category for store details, notes and splits. Keep pay-period income and expenses one tap away. Retain current Home links and the shared figures on tablet.

## 16. Settling up

Either projected total opens the same breakdown. Expand each lender’s amount to see purchases, overages and extra repayment. Keep updated savings and payment totals visible while editing reductions or percentages. Preview before saving. Keep statement bills, advances and charging in their own periods outside this list. When a goal is set and there is money to share, one button fills in the smallest savings share that reaches the goal, keeps travel's share and gives the rest to extra debt payments. If even all but travel falls short, it says by how much. Nothing is saved until Save.

## 17. Keeping payments complete

Keep older receipts with missing payment details in spending totals. Flag affected forecasts as incomplete until those details are supplied. Offer a link to review the affected receipts. Never infer a missing payment method from the current usual card.

For credit purchases outside the advance and charging rules, plan full repayment to the selected card using section 9, including its explicit split option. Apply exactly one payment rule per line.

## 18. When the payment method differs from usual

Keep the spending category regardless of payment method. Debit reduces chequing once, including for away charging. For away charging on a different method, ask the person to verify the choice and use that confirmed method. Only credit charges enter the separate charging payment for the actual card.

Only spending on the advance card in an advance-funded category enters its overage calculation. Purchases in those categories on another credit card follow section 17 and go to the card used. For example, groceries on a second card reduce grocery spending room and are due on the second card at month-end. They never increase the advance card’s payment.

## 19. Purchases near month-end

Use the assigned receipt period for category spending and credit obligations, including overages, away charging and other card purchases. Start any split there and count each share in its own period. Moving the assignment moves these effects and recalculates the old and new periods.

Deduct debit in full on the purchase date, in its calendar month, even if shopping periods move. Use the actual date relative to the 15th for its half. Changing the assignment alone leaves that deduction in place. Correcting the purchase date moves it.

For example, a May 30 purchase assigned to the first half of June counts toward June spending. Without a split, the full credit charge belongs to June. With three equal shares, two count in June and one in July. In either case a debit purchase instead reduces chequing once in May and adds no card payment.

## 20. House pool

Some bills come only every few months or once a year, such as property tax or a vet visit. The household pays toward them monthly into a pool, a separate account. That money is already spoken for, so it is not savings.

- A "Set aside" line leaves chequing on its day like a bill. Each new month copies it.
- It never counts in net savings, general savings or the savings sum.
- When a big bill comes due, pay it as usual from chequing or a card. Then record the money moved back as a "From the pool" line, which adds to chequing. It is not copied to the next month.
- The pool has its own opening balance in month setup and its own projected close: the opening, plus money set aside, less money taken out. A close below zero is a warning, never a block.

**Illustration with invented amounts.** The pool opens at $900. Setting aside $200 and taking out $80 for a tax instalment closes it at $1,020, and net savings do not change.

## 21. Cash back

Cash back redeemed on a card is a statement credit, so less is owed on it.

- Settle up takes a cash back amount per lender for the month. It is not copied to the next month.
- It comes off that lender's purchases to send, at most what was bought on its cards.
- The money it frees is shared by the household's percentages, so part may still go to the cards as extra.
- Category spending stays as bought.

**Illustration with invented amounts.** A lender has $300 of purchases and $50 of cash back. It is sent $250 plus its share of the extra, and $50 more is shared.

## Design calls for the builder

- Use household-scoped monthly inputs and the existing receipt and period records. Derive forecasts once in core for web and MCP. Avoid a parallel ledger of receipt copies.
- Preserve explicit future limits. Snapshot both halves when starting a month so later edits to a prior month cannot silently rewrite a started plan. Show where a from-period limit edit stops, including the next started month. Let people edit that month separately. Keep existing date-change confirmations.
- Map payment method and category roles by stable IDs. During setup classify existing methods explicitly. Each debit method draws from chequing. Each credit method links to a household lender. Loans can be lenders without a card. Limit new spending methods to debit and credit for this version. Leave any unclassified historical method unresolved rather than assuming cash is debit. Use user-entered labels only. Keep legacy unknown payments visible for review and never guess a lender.
- Apply split timing to spending. Book the full debit once by purchase date under section 19. For historical data show incomplete forecasts wherever missing payment details matter.
- Round by largest remainder with stable ties, including odd cents across halves. Keep draft edits local until valid. Reject stale saves and refresh both adults’ views.
- Use household-entered amounts for goals and colour thresholds. Keep all real workbook details out of code, examples, fixtures, logs and documentation.
- Follow the existing transaction, sync, permission and undo rules. Keep all data in the single bind-mounted folder. No new backup jobs or containers. Only free self-hostable dependencies, no required sign-ups. Keep the app address in environment configuration only. Never process credentials, payment numbers or loyalty numbers as budget data.

Leave schema names, component boundaries and exact styling to the builder. Check calculations with invented examples, including mixed receipts, debit-only excess, late changes, cross-month splits, zero and negative remainders and rounding. Verify month setup over existing receipts, stale and repeated confirmations, household isolation and phone and tablet review flows.
