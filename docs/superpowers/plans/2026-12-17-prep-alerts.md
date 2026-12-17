# Long-prep Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A recipe can need prep ahead (overnight, or more than 1 hour). The app's server sends a web-push notification to each phone that turned notifications on, in time to start that prep for a planned dinner.

**Architecture:**
- Pure domain code reads prep ahead from step text and turns a dinner's day and the household dinner time into a send time.
- Core services list the alerts that are due, remember the ones sent, and keep each phone's push sign-up.
- The web server checks every minute and sends with `web-push`. The service worker shows the notification. The screens add the recipe field and tag, the dinner time, and a Notifications settings screen.

**Tech Stack:** pnpm monorepo, TypeScript, Drizzle on SQLite, zod, Vitest, Next.js (apps/web) with Serwist, Playwright, MCP server (apps/web/src/server/mcp.ts), `web-push`.

**Spec:** `docs/superpowers/specs/2026-12-17-prep-alerts-design.md`

## Global Constraints

- Prep ahead is `PrepAhead = { kind: 'overnight' } | { kind: 'hours'; hours: number } | null`. Hours must be over 1 and at most 72, in steps of 0.5.
- Send times use the household time zone:
  - Overnight: 20:00 on the day before the dinner.
  - Hours: dinner time minus the hours. If that lands at 22:00 or later, it moves to 20:00 the same date. If it lands before 07:00, it moves to 20:00 the date before.
- Dinner time is stored as minutes after midnight, `household.dinner_time`, default `1080` (6:00 pm).
- An alert is sent only when `sendAt <= now` and `now - sendAt <= 60 minutes`. It is remembered by household, day, recipe and send time, and never sent twice.
- An alert is marked sent before it is pushed, so a crash never sends it twice.
- Several recipes on one planned dinner with the same send time make one notification.
- Migration: one file, `packages/database/migrations/0020_prep_alerts.sql`. It only uses `ALTER TABLE … ADD` and `CREATE TABLE`/`CREATE INDEX`. Never accept a drizzle rebuild of `household` (the migrator runs in one transaction with foreign keys on).
- Copy, exactly as written:
  - Tag: `Overnight`, or `{h} h ahead` (`4 h ahead`, `1.5 h ahead`).
  - Notification title: `Prep ahead`.
  - Overnight body: `Start {names} tonight for tomorrow’s {dinner}.`
  - Hours body: `Start {names} now for {dinner} at {time}.` `{time}` looks like `6:00 pm`.
  - `{names}` is `A`, `A and B`, or `A, B and C`.
  - Form field: `Prep ahead`, with choices `None`, `Overnight`, `Hours ahead`, and a number field `Hours`.
  - Hint: `Steps say overnight. Set it?` or `Steps say {h} hours ahead. Set it?`, with a button `Set it`.
  - Settings field: `Dinner time`.
  - Notifications screen:
    - Title `Notifications`; intro `Get a notification when a dinner needs prep ahead, like marinating overnight.`
    - Buttons `Turn on`, `Turn off` and `Send a test`; test body `Notifications work on this phone.`
    - Unsupported: `This phone can’t get notifications here. On iPhone, add the app to the Home Screen first.`
    - Blocked: `Notifications are blocked for this app. Allow them in the phone’s settings.`
- Push keys live in `${dataDir}/push-keys.json` (file mode 0600), made on first start. The VAPID subject is `env.appUrl`. No new data folders, and no backups.
- Logs never include notification text, endpoints or keys. They log only an error's status code or kind.
- One new dependency: `web-push` (with `@types/web-push`) in apps/web. Nothing else.
- Run everything with `nix develop -c …`.
  - Core suite: `nix develop -c pnpm exec vitest run packages/core`.
  - Web unit tests: `nix develop -c pnpm exec vitest run apps/web`.
  - Browser tests need `nix develop -c pnpm --filter @planner/web build` first, then from apps/web: `nix develop /home/cameron/projects/household-planner -c pnpm exec playwright test`.
- No household names, records or real domains in tests or docs. The household's database copy never enters the repo.
- Code style:
  - Booleans are named `isX`.
  - Comments only for a non-obvious why, or JSDoc on exported API.
  - Use `it.each` for data-only variations.
  - All animation uses `motion`.

## Review Focus

1. **A dinner swapped or moved after planning.** The new day or recipe gets its own alert, and the old one sends nothing. Test in Task 3.
2. **A recipe made entirely from a batch at home.** It sends no alert. A batch that covers only part of the servings still alerts. Test in Task 3.
3. **A day around a clock change.** The send time follows the local clock, so 20:00 the night before a DST change is still 20:00 local. Test in Task 1.
4. **A removed member's phone, or a phone the push service says is gone.** The removed member's phone gets nothing. The gone phone is forgotten after its first failure, and other phones still get the alert. Test in Task 3.
5. **An app opened before this update saves a recipe or the weekly plan.** Its save works and keeps the stored prep ahead and dinner time. Test in Task 2.

---

### Task 1: Read prep ahead from steps, and work out send times

**Files:**
- Create: `packages/core/src/domain/prep.ts`, exported from `packages/core/src/domain/index.ts`
- Modify: `packages/core/src/domain/dates.ts` (add `instantAt`)
- Test: `packages/core/src/domain/prep.test.ts`

**Interfaces:**
- Produces:
  - `type PrepAhead = { kind: 'overnight' } | { kind: 'hours'; hours: number }`
  - `prepFromSteps(steps: readonly { text: string; minutes?: number | null }[]): PrepAhead | null`
  - `prepLabel(prep: PrepAhead): string`. Returns `Overnight` or `4 h ahead`.
  - `prepSendAt(prep: PrepAhead, day: Day, dinnerMinutes: number, timeZone: string): number`. Returns epoch ms.
  - `clockText(minutes: number): string`. Returns `6:00 pm`, `12:30 pm` or `12:00 am`.
  - `instantAt(timeZone: string, day: Day, minutes: number): number` in dates.ts. Epoch ms of that local wall-clock time.

- [ ] **Step 1: Write the failing tests** (`it.each` tables)
  - `prepFromSteps`:
    - `['Marinate the chicken overnight.']` → overnight.
    - `['Make the dough the night before.']` → overnight.
    - `['Chill at least 4 hours.']` → `{ hours: 4 }`.
    - `['Marinate 4 to 6 hours.']` → `{ hours: 4 }`, the lower number.
    - `['Rest 90 minutes.']` → `{ hours: 1.5 }`.
    - `['Brine for 2 days.']` → `{ hours: 48 }`.
    - `['Bake for 1 hour.']` → `null`, because 1 hour is not over 1.
    - `['Simmer 30 minutes.']` → `null`.
    - `[{ text: 'Braise.', minutes: 180 }]` → `{ hours: 3 }`, from the step timer.
    - `['Marinate overnight.', 'Brine 24 hours.']` → `{ hours: 24 }`, because hours of 24 or more beat overnight.
    - `['Brown {i:3e5c} onions for 2 minutes.']` → `null`, because `{i:…}` tokens are ignored.
    - `['Rest 100 hours.']` → `{ hours: 72 }`, capped.
  - `prepSendAt` with `America/Toronto` and dinner `1080`:
    - Overnight on `2026-12-10` → `instantAt('America/Toronto', '2026-12-09', 1200)`.
    - 4 h on `2026-12-10` → 14:00 that day.
    - 16 h on `2026-12-10` → 02:00, moved to 20:00 on `2026-12-09`.
    - 1.5 h with dinner `1430` (23:50) → 22:20, moved to 20:00 the same date.
    - 30 h → 12:00 on `2026-12-09`.
    - Overnight on `2027-03-14` (the DST change) → 20:00 local on `2027-03-13`, checked by formatting the result in the zone.
  - `prepLabel`: overnight → `Overnight`; 4 → `4 h ahead`; 1.5 → `1.5 h ahead`.
  - `clockText`: `1080` → `6:00 pm`; `750` → `12:30 pm`; `0` → `12:00 am`.

- [ ] **Step 2: Run and see them fail**
  Run: `nix develop -c pnpm exec vitest run packages/core/src/domain/prep.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement**
  - `prepFromSteps` strips `\{i:[^}]*\}` before matching.
    - Overnight: `overnight`, `night before`, `day before`.
    - Hours: the first number before `hours?|hrs?`, `minutes?|mins?` (over 60 only) or `days?` (×24). Number words one to twelve count too.
    - Take the longest duration across steps, including step timers over 60 minutes.
    - Overnight wins unless some duration is 24 hours or more. Round hours to 0.5, cap them at 72, and drop anything 1 or under.
  - `prepSendAt` works in local wall-clock minutes (`dinnerMinutes - hours*60`, carried across days with `addDays`). It applies the night rule, then calls `instantAt`.
  - `instantAt` makes a first guess as UTC, reads the zone's offset at that instant with `Intl.DateTimeFormat` parts, subtracts it, then checks the offset once more at the result.

- [ ] **Step 4: Run and see them pass.** Same command. Expected: PASS.

- [ ] **Step 5: Commit**: `git commit -m "Read prep ahead from recipe steps and work out when to remind"`

---

### Task 2: Store prep ahead and dinner time, and check existing recipes once

**Files:**
- Modify: `packages/database/src/schema.ts`
  - `recipe` near :410: `prepAhead: json<PrepAhead>('prep_ahead')`, nullable.
  - `household` near :21: `dinnerTime: integer('dinner_time').notNull().default(1080)`.
  - `databaseInfo` near :864: `prepCheckedAt: time('prep_checked_at')`.
  - New tables `pushPhone` and `prepAlert` (shapes below).
- Create: `packages/database/migrations/0020_prep_alerts.sql`, plus `meta/0020_snapshot.json` and a journal entry. Generate them with drizzle-kit as the last two plans did, then check the SQL has no rebuild.
- Modify: `packages/core/src/services/mutations/recipes.ts`
  - `newRecipe` and `updateRecipe` accept optional `prepAhead`.
  - `insertRecipe` stores it, defaulting to `null`.
- Modify: `packages/core/src/services/mutations/settings.ts`. `setWeeklyPlan` accepts optional `dinnerTime: z.int().min(0).max(1439)`.
- Modify: `packages/core/src/services/queries.ts`
  - `recipe` returns `recipe.prepAhead`.
  - `dinner` returns `prepAhead` on each of its recipes.
  - `settings` returns `dinnerTime`.
- Create: `packages/core/src/services/prep-check.ts`, exported from `packages/core/src/index.ts`
- Modify: `apps/web/src/server/db.ts`. Call `checkPrepOnce` right after `migrateDatabase`.
- Modify: `apps/web/src/server/mcp.ts`
  - The `update_recipe` text adds "prep ahead".
  - The `set_weekly_plan` text adds "dinner time, in minutes after midnight".
- Test: `packages/core/src/services/prep.test.ts`

**Interfaces:**
- Consumes: `PrepAhead` and `prepFromSteps` from Task 1.
- Produces:
  - `pushPhone` table:
    - Columns: `household_id`, `id` (uuid), `member_id`, `endpoint` (text, unique), `p256dh`, `auth`, `created_at`.
    - Primary key `(household_id, id)`.
  - `prepAlert` table:
    - Columns: `household_id`, `day`, `recipe_id`, `send_at` (integer ms), `sent_at`.
    - Primary key `(household_id, day, recipe_id, send_at)`.
  - `checkPrepOnce(db: Database, now: number): number`. Returns how many recipes it marked.

- [ ] **Step 1: Write the failing tests**
  - Saving prep ahead:
    - `addRecipe` with `prepAhead: { kind: 'hours', hours: 4 }` stores it.
    - `updateRecipe` with `prepAhead: null` clears it, and `undo` puts it back.
  - It is refused (`it.each`) for `{ kind: 'hours', hours: 1 }`, `{ kind: 'hours', hours: 72.5 }` and `{ kind: 'hours', hours: 2.3 }`.
  - Old apps (Review Focus 5):
    - `updateRecipe` without `prepAhead` keeps the stored value.
    - `setWeeklyPlan` without `dinnerTime` keeps the stored value.
  - Dinner time:
    - `setWeeklyPlan` with `dinnerTime: 1110` shows in `settings`.
    - A new household reads `1080`.
  - Reading prep ahead: `recipe` and `dinner` return `prepAhead`.
  - `checkPrepOnce`:
    - It marks a live recipe whose steps say overnight, and returns 1.
    - It leaves a recipe whose steps say nothing at `null`.
    - It leaves alone a removed recipe and one that already has a value.
    - A second call returns 0 and changes nothing, even for a recipe cleared in between.

- [ ] **Step 2: Run and see them fail.** Run: `nix develop -c pnpm exec vitest run packages/core/src/services/prep.test.ts`.

- [ ] **Step 3: Implement.** Write the schema, generate the migration and check its SQL, then make the mutation, query and `checkPrepOnce` changes.
  - The `prepAhead` zod schema lives in `packages/core/src/services/inputs.ts` as `prepAhead`.
  - `checkPrepOnce` does nothing when `prepCheckedAt` is set. It does its writes and sets `prepCheckedAt` in one transaction.

- [ ] **Step 4: Run the core suite.** Run: `nix develop -c pnpm exec vitest run packages/core`. Expected: PASS.
  Also run `nix develop -c pnpm types`. Expected: exit 0.

- [ ] **Step 5: Commit**: `git commit -m "Store prep ahead on recipes and the household dinner time"`

---

### Task 3: Due alerts and push sign-ups

**Files:**
- Create: `packages/core/src/services/prep-alerts.ts`, exported from `packages/core/src/index.ts`
- Test: `packages/core/src/services/prep-alerts.test.ts`

**Interfaces:**
- Consumes:
  - Task 1: `prepSendAt`, `clockText`.
  - Task 2: the tables, and `recipe.prepAhead` and `household.dinnerTime`.
  - Existing: `recipesToCook`, `plannedBetween` and `dayIn`.
- Produces:
  - `interface PushPhone { id: string; endpoint: string; p256dh: string; auth: string }`
  - `interface PrepAlert { householdId: string; plannedId: string; day: Day; recipeIds: string[]; sendAt: number; title: 'Prep ahead'; body: string; url: string }`. `url` is `/dinner?planned=${plannedId}`.
  - `dueAlerts(db: Reader, now: number): PrepAlert[]`.
    - It covers every household, days `today` to `today + 4` in each household's zone, and uncooked planned dinners only.
    - A recipe counts when it has prep ahead and `fromBatch < planned.servings`.
    - It applies the 60-minute window, skips keys already in `prepAlert`, and groups by planned dinner and `sendAt`.
  - `sendPrepAlerts(db: Database, now: number, push: (phone: PushPhone, payload: string) => Promise<'sent' | 'gone' | 'failed'>): Promise<number>`.
    - It records each alert in `prepAlert` before pushing.
    - The payload is `JSON.stringify({ title, body, url })`.
    - It pushes to every phone of every live member of that household.
    - It deletes a phone on `'gone'`, and returns the number of alerts.
  - `savePushPhone(db: Database, actor: Actor, phone: { endpoint: string; p256dh: string; auth: string }, now: number): void`. It inserts, or moves an existing endpoint to this member.
  - `removePushPhone(db: Database, actor: Actor, endpoint: string): void`.
  - `pushPhoneOf(db: Reader, actor: Actor, endpoint: string): PushPhone | null`. It only finds the actor's own phone.

- [ ] **Step 1: Write the failing tests.** Use `testHousehold` with a recipe that has prep ahead, on a planned dinner.
  - Overnight: due at 20:00 the night before, and still at 20:59. Not due at 19:59 or at 21:01.
  - The body is `Start Marinated chicken tonight for tomorrow’s Tacos.`
  - Hours (4 h, dinner 1080): due at 14:00, with body `Start Marinated chicken now for Tacos at 6:00 pm.`
  - Two recipes due at the same time make one alert. Its `recipeIds` has both, and the names read `A and B`.
  - Nothing is due (`it.each`) when the dinner is cooked, eating out, removed, all its servings come from a batch at home, or the recipe has no prep ahead.
  - A batch that covers only part of the servings still alerts.
  - Review Focus 1:
    - After the dinner moves to another day, the old day sends nothing.
    - A day-swapped recipe with prep alerts.
    - The recipe it replaced does not.
  - `sendPrepAlerts`:
    - It pushes once to each phone of Alex and Sam, and a second call pushes nothing.
    - A `'gone'` phone is deleted while the others still get it.
    - A removed member's phone gets nothing (Review Focus 4).
    - A push that throws still leaves the alert recorded.
  - `savePushPhone`: the same endpoint saved by Sam after Alex belongs to Sam. `removePushPhone` by Alex leaves Sam's phone. `pushPhoneOf` does not find another member's phone.

- [ ] **Step 2: Run and see them fail.** Run: `nix develop -c pnpm exec vitest run packages/core/src/services/prep-alerts.test.ts`.

- [ ] **Step 3: Implement.** The functions and behaviour are set out above.

- [ ] **Step 4: Run the core suite and types.** Same commands as Task 2. Expected: PASS, exit 0.

- [ ] **Step 5: Commit**: `git commit -m "Work out due prep alerts and keep phones' push sign-ups"`

---

### Task 4: Push from the server, and show it on the phone

**Files:**
- Modify: `apps/web/package.json`. Add `web-push` and `@types/web-push` with `nix develop -c pnpm --filter @planner/web add web-push` and `add -D @types/web-push`.
- Create: `apps/web/src/server/push.ts`
- Create: `apps/web/src/server/prep-loop.ts`
- Modify: `apps/web/src/instrumentation.ts`. Start the prep loop always, and the reading loop only with `READER_URL`.
- Create: `apps/web/src/app/api/push/route.ts`
- Create: `apps/web/src/app/api/push/test/route.ts`
- Modify: `apps/web/src/app/sw.ts`
- Test: `apps/web/src/server/push.test.ts`

**Interfaces:**
- Consumes: from Task 3, `sendPrepAlerts`, `savePushPhone`, `removePushPhone` and `pushPhoneOf`.
- Produces:
  - `pushKeys(dataDir: string): { publicKey: string; privateKey: string }` in push.ts. It reads the keys file, or makes one with `webpush.generateVAPIDKeys()` and writes it with mode 0600.
  - `pushTo(phone: PushPhone, payload: string): Promise<'sent' | 'gone' | 'failed'>`.
    - It uses `webpush.sendNotification` with `TTL: 3600` and `urgency: 'high'`, using `vapidDetails` from `env.appUrl` and `pushKeys(env.dataDir)`.
    - A `WebPushError` with status 404 or 410 is `'gone'`. Any other error is `'failed'`, and only its status code is logged.
  - `startPrepAlerts()` in prep-loop.ts.
    - It runs `sendPrepAlerts(db(), Date.now(), pushTo)` once a minute.
    - Like `reading-loop.ts`, it is guarded on `globalThis` so it starts once, and a fault is logged by kind and never stops the loop.
  - The `/api/push` route checks `isFromApp` and `whoIs`, as `/api/import` does.
    - `GET` returns `{ publicKey }`.
    - `POST { endpoint, keys: { p256dh, auth } }` saves the phone. The body is checked with zod: the endpoint is an https URL of at most 2000 characters.
    - `DELETE { endpoint }` removes it.
  - `POST /api/push/test { endpoint }` pushes `{ title: 'Prep ahead', body: 'Notifications work on this phone.', url: '/settings/notifications' }` to that phone if it is the caller's. Otherwise it answers 404.
  - In the service worker:
    - On `push`, show `self.registration.showNotification(title, { body, data: { url }, icon: '/icon-192.png' })`.
    - On `notificationclick`, close it, then focus an open window and navigate it to `url`, or open one.

- [ ] **Step 1: Write the failing tests** (push.test.ts)
  - `pushKeys` in a temp folder:
    - It makes a file with mode 0600.
    - A second call returns the same keys.
  - `pushTo` maps errors to results (`it.each`, with `web-push` mocked by `vi.mock`):
    - A 410 error is `'gone'`.
    - A 404 error is `'gone'`.
    - A 500 error is `'failed'`.
    - A network error is `'failed'`.
    - Success is `'sent'`.

- [ ] **Step 2: Run and see them fail.** Run: `nix develop -c pnpm exec vitest run apps/web/src/server/push.test.ts`.

- [ ] **Step 3: Implement** the files above.

- [ ] **Step 4: Run** the web unit tests, `nix develop -c pnpm types` and `nix develop -c pnpm --filter @planner/web build`. Expected: PASS, exit 0, exit 0.

- [ ] **Step 5: Commit**: `git commit -m "Send prep alerts as web push and show them on the phone"`

---

### Task 5: Screens, demo and docs

**Files:**
- Modify: `apps/web/src/screens/dinner-forms.tsx`, in `RecipeForm`
  - `about` gains `prepAhead`, so `saveEdit` sends it through `updateRecipe` and `saveNew` through `addRecipe`.
  - `fill` sets `prepAhead` from `prepFromSteps` of the imported steps.
  - A `Prep ahead` field goes under Steps.
  - The hint shows when `prepAhead` is null and `prepFromSteps` of the typed steps finds one.
- Modify: `apps/web/src/screens/recipe.tsx`. Show the tag near the recipe's name.
- Modify: `apps/web/src/screens/dinner.tsx`. Show the tag on the open recipe tab, beside its other details.
- Modify: `apps/web/src/screens/settings-shopping.tsx`. Add a `Dinner time` field (`<Input type="time">`) to `WeeklyForm`, sent as `dinnerTime`.
- Create: `apps/web/src/screens/notifications.tsx`. Route `/settings/notifications` in `apps/web/src/client/app.tsx`, and add a link under "Just you" in settings.tsx with the lucide `Bell` icon.
  - States:
    - Unsupported (no `PushManager` or no service worker).
    - Blocked (`Notification.permission === 'denied'`).
    - Off: `Turn on` asks permission, subscribes with the `GET /api/push` key, then POSTs.
    - On: `Send a test` and `Turn off`. Turn off unsubscribes and sends DELETE.
- Modify: `packages/cli/src/demo.ts`. Give one demo dinner's recipe a marinate-overnight step and `prepAhead: { kind: 'overnight' }`.
- Modify: `docs/food.md` (prep ahead and alerts) and `docs/design.md` (one line on notifications).
- Test: `apps/web/e2e/dinners.spec.ts` and a new `apps/web/e2e/notifications.spec.ts`.

**Interfaces:**
- Consumes:
  - Task 1: `prepFromSteps`, `prepLabel` and `PrepAhead`.
  - Task 2: query fields and mutation inputs.
  - Task 4: the routes.

- [ ] **Step 1: Write the failing browser tests**
  - Import: importing a recipe page whose steps say `Marinate overnight.` sets `Prep ahead` to `Overnight`. After saving, the recipe page shows `Overnight`.
  - Hint:
    - Typing a new recipe's step `Chill 4 hours.` shows `Steps say 4 hours ahead. Set it?`.
    - Pressing `Set it` sets `Hours ahead` with `4`.
    - Choosing `None` afterwards hides the hint until the steps change.
  - Clearing: editing a recipe with `Overnight` to `None` and saving removes the tag.
  - Dinner tab: a dinner whose Main recipe needs 4 hours shows `4 h ahead` on that tab.
  - Dinner time: `Dinner time` `18:30` on the weekly plan saves, and reads back `18:30`.
  - Notifications: on a page where `PushManager` is removed by `addInitScript`, the screen shows the unsupported text.

- [ ] **Step 2: Build and run them, and see them fail.** Build, then run `pnpm exec playwright test dinners notifications`.

- [ ] **Step 3: Implement** the screens, demo and docs.

- [ ] **Step 4: Build and run all browser tests, then `nix develop -c pnpm test` and `pnpm types`.** Expected: all pass, exit 0.

- [ ] **Step 5: Commit**: `git commit -m "Prep ahead on the recipe form, dinner time, and a Notifications screen"`

---

### Task 6: Rehearse the one-time check on the household's copy

No code. This is done by the controller, outside the repo.
- Copy the owner's latest database attachment into the scratchpad.
- Run all migrations, then `checkPrepOnce`.
- List each recipe it marked, with its prep ahead and the step that set it, and check each one by eye for false alarms.
- Show the owner the list one short piece at a time, and fix any wrong pattern in Task 1's reader (with a test) before finishing.
- Delete the copies when the owner says so.
