# Home money card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Home's "Left to spend" card into a "Money" card with budgets, savings against the goal, extra to cards and alerts.

**Architecture:** The `home` query gains a `money` summary taken from the same `forecastFor` the Budget screen uses, gated like every other money read. `BudgetCard` in `home.tsx` renders it.

**Tech Stack:** Next.js 16, TypeScript, SQLite + Drizzle, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-home-money-card-design.md`

## Global Constraints

- Figures come from the same month forecast as Budget, so the two always agree.
- ChatGPT's overview keeps returning only what it does today; these figures stay behind Full budget access.
- Use invented amounts in tests and docs.

## Review Focus

- A month not started yet: the card shows "Plan <month>" linking to month setup, never zeros.
- No goal set: savings shows the figure and dot space only, no bar or goal line.
- A shortfall: "Short $X this month" alert, goal line hidden.
- A chat without Full budget access reading `home`: `money` is `null`.
- More than two alerts: two lines, then "and N more" linking to Budget.

---

### Task 1: Money summary in the Home read

**Files:**
- Modify: `packages/core/src/services/queries.ts` (the `home` query, about line 141)
- Test: `packages/core/src/services/grants.test.ts`, `packages/core/src/services/budget-month.test.ts`

**Interfaces:**
- Produces, on `read(db, actor, 'home', …)`:
  `money: null | { month: string; label: string; plan: null | { netCents: number; goalCents: number | null; tone: number | null; extraCents: number; lenders: { lenderId: string; name: string; totalCents: number }[]; gapCents: number; rowsToReview: number; incomplete: { receiptId: string; title: string }[]; setupIssues: SetupIssue[]; isFinal: boolean } }`
  where `month` is `currentMonth(db, householdId, now)` and `plan` is null before that month is started. Lender names come from the `lender` table; only lenders with `totalCents > 0`.

- [ ] **Step 1: Write the failing tests**
  - In `budget-month.test.ts`: `it('gives Home the month’s savings, extra to cards and what needs checking, as Budget does')`: start the current month with a bill to review, read `home` and `budgetPlan`, and expect `home.money.plan` to match `{ netCents: plan.forecast.savings.netCents, extraCents: sum of plan.forecast.lenders totalCents, gapCents: plan.forecast.gapCents, rowsToReview: 1, isFinal: plan.isFinal }`.
  - Same file: `it('tells Home a month is not started yet')`: no started month, expect `home.money` to equal `{ month, label, plan: null }`.
  - In `grants.test.ts`: `it('keeps the Home money summary from a chat without full budget access')`: read `home` as a connected chat without the grant, expect `money` to be `null`; with the grant, expect it not null.
- [ ] **Step 2:** Run `nix develop -c pnpm vitest run budget-month grants`; expect the three new tests to FAIL.
- [ ] **Step 3:** Add `money` to the `home` query. Gate with `actor.agentId && !hasBudgetGrant(db, actor) ? null : …`.
- [ ] **Step 4:** Run the same command; expect PASS.
- [ ] **Step 5:** Commit.

### Task 2: The Money card on Home

**Files:**
- Modify: `apps/web/src/screens/home.tsx` (`BudgetCard`, about line 205)
- Modify: `apps/web/src/screens/budget-plan.tsx`: export `toneColour`, `SETUP_ALERTS`, `setupHref`, `settleHref`, `cashHref` if not already exported
- Test: `apps/web/e2e/money.spec.ts` (the Home test at about line 262)

**Interfaces:**
- Consumes: `HomeData['money']` from Task 1.

- [ ] **Step 1: Write the failing browser test** `test('Home’s money card shows savings against the goal, extra to cards and what needs checking')` on the demo household:
  - The card's heading is `Money`.
  - A link named `/^Savings/` holds `formatMoney(netCents)` and `formatMoney(goalCents - netCents)` (or "over the goal"); clicking it shows the `Settle up` heading.
  - A link named `/^Extra to cards/` holds `formatMoney(extraCents)`.
  - If `rowsToReview > 0`, a link `N bill(s) to check` opens Cash flow.
  Update the existing test's `Left to spend` text check to `Money`.
- [ ] **Step 2:** Build and run `nix develop -c pnpm --filter @planner/web build && nix develop -c pnpm --filter @planner/web test:browser money`; expect FAIL.
- [ ] **Step 3:** Build the card to the spec:
  - Title `Money`; budget rows unchanged.
  - Below a rule, a two-column row: Savings (tone dot, figure, `Bar` toward the goal, "$X to the $goal goal" or "$X over the goal") and Extra to cards (total, then `Name $x · Name $y`). Both link to `settleHref(month)`.
  - `plan === null`: one link `Plan <label>` to `setupHref(month)` in place of that row.
  - Alerts in this order, each a link: bills to check (Cash flow), shortfall `Short $X this month` (Settle up), set-up issues (`SETUP_ALERTS`, Settle up for `debt-split`, else month setup), receipts without a method (`/receipt?id=`). Show the first two, then `and N more` to `/budget`. Hide the goal line while `gapCents > 0`.
  - `money === null` (never for a person): render only the budget rows.
- [ ] **Step 4:** Rerun the build and browser tests for `money` and `budget`; expect PASS. Run `nix develop -c pnpm types`.
- [ ] **Step 5:** Commit.
