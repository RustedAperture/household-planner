# Week start Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each person chooses whether Home's 14 days start on shopping day, Sunday or Monday.

**Architecture:** A `week_start` column on `member`, a `setWeekStart` personal mutation, and one branch in the `home` query that picks the start day. Appearance gets a Segments switch.

**Tech Stack:** SQLite + Drizzle, zod, Vitest, Next.js, Playwright.

**Spec:** docs/superpowers/specs/2026-12-15-week-start-design.md

## Global Constraints

- Values exactly `Shopping day`, `Sunday`, `Monday`; default `Shopping day`.
- Only the `home` query changes; `Plan this trip` keeps its grid.
- `setWeekStart` uses area `personal`.

## Review Focus

- Today is the chosen weekday: page 0 starts today.
- `day` input with a weekday start opens the page holding that day, before and after today.
- Default member with trips: days still start on shopping day.

---

### Task 1: Store and use the week start

**Files:**
- Create: `packages/database/migrations/0016_member_week_start.sql` (drizzle-kit generate)
- Modify: `packages/database/src/schema.ts` (member), `packages/core/src/services/mutations/settings.ts`, `packages/core/src/services/queries.ts` (session, home), `packages/core/src/index.ts`
- Test: `packages/core/src/services/dinners.test.ts` (describe 'the 14-day plan')

**Interfaces:**
- Produces: `WEEK_STARTS = ['Shopping day', 'Sunday', 'Monday'] as const` exported from core; mutation `setWeekStart({ weekStart })`; session field `weekStart`.

- [ ] **Step 1: Failing tests** — `it.each` over `[weekStart, now, firstDay]`: Sunday on Tue 2026-12-15 → `2026-12-13`; Monday on Tue 2026-12-15 → `2026-12-14`; Sunday on Sun 2026-12-13 → `2026-12-13`. Plus one test: with `Monday`, `{ day: '2026-12-28' }` gives page 1 and contains that day.
- [ ] **Step 2: Run** `nix develop -c pnpm --filter @planner/core exec vitest run src/services/dinners.test.ts` — Expected: FAIL (unknown mutation `setWeekStart`).
- [ ] **Step 3: Implement** column, migration, mutation, session field, and the `home` start: for `Sunday`/`Monday`, `addDays(today, -((weekdayIndex(today) - target + 7) % 7))`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 2: Appearance switch

**Files:**
- Modify: `apps/web/src/screens/settings.tsx` (Appearance)
- Test: `apps/web/e2e/screens.spec.ts` or the settings e2e that covers Appearance

**Interfaces:**
- Consumes: `WEEK_STARTS`, `setWeekStart`, session `weekStart`.

- [ ] **Step 1: Failing browser test** — pick "Monday" under "Week starts on", go Home, first day cell is a Monday.
- [ ] **Step 2: Run** it — Expected: FAIL (no "Week starts on" radiogroup).
- [ ] **Step 3: Implement** a `Segments label="Week starts on"` under Mode, saving with `setWeekStart` and updating the session cache.
- [ ] **Step 4: Run** it — Expected: PASS; then types.
- [ ] **Step 5: Commit.**
