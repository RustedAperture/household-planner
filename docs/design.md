# Data model and sync design

**Checklist**

- [x] One choke point for every change: the mutation runner
- [x] Every row has a household, every query filters by it
- [x] Shopping works from the phone; the server settles conflicts
- [x] The original plan is computed from history, so arrival order does not matter
- [x] Bought stock is a target that is recomputed, so nothing is added twice

## Layout

- `packages/database`: Drizzle schema, migrations, connection (SQLite, WAL, foreign keys, busy timeout).
- `packages/core/domain`: pure rules, no database. The phone and the server both import these.
- `packages/core/services`: queries and mutations over the database. All synchronous, in one transaction.
- `apps/web`: Next.js screens, API, live sync, MCP. `packages/cli`: install, backup, restore, import.
- Screens are static pages that read JSON, so the service worker can save every page. Record ids go in the query string, not the path.

## One path for every change

`POST /api/mutations` (and each MCP write tool) sends `{ id, name, input, at }` to the mutation runner. In one `BEGIN IMMEDIATE` transaction it:

1. Finds the caller's active household. Nothing in the input can choose a household.
2. Returns the saved result if this `id` was already applied. An `id` used by another person is refused.
3. Checks the agent permission for the mutation's area. People and agent-permission changes are never allowed for agents.
4. Validates the input with Zod and runs the handler.
5. Saves the result, adds one to `household.rev`, and after commit tells open devices.

A rule failure (such as "the total does not add up") is a saved, final result. A network or server failure is not saved, so the phone tries again.

`at` is when the person acted. The phone corrects its clock using the server's time from its last sync, and the server never accepts a time in the future.

## Live sync

- `GET /api/live` is a server-sent event stream carrying the household `rev`. A device that sees a newer `rev` fetches its open screens again. On reconnect or wake it compares `rev`, so nothing is missed.
- Only the shopping list is saved on the phone. IndexedDB holds the last server snapshot and the waiting changes, keyed by person and household.
- What the screen shows is always `waiting changes applied to snapshot`. The apply function is in `core/domain` and has the same rules as the server.
- `POST /api/shopping/sync` takes the waiting changes and returns results plus a fresh snapshot. The phone saves the snapshot and deletes the settled changes in one IndexedDB transaction, so closing the page at any point loses nothing.
- Only one tab sends at a time (Web Locks). Sending twice is safe anyway because of the change `id`.
- 401 means the login expired: keep everything and ask to sign in. 410 means the person was removed: clear the saved data. Sync sends the person id, so a removed phone gets 410 even though its session is gone.

## Conflict rules

**Purchased and Skip are marks, not a status field.** `item_mark` rows have an id, kind, person and time. A change lists the marks its device could see:

| Action | Effect |
| --- | --- |
| Tick | add a purchased mark, remove the skip marks it saw |
| Untick, Put back | remove the marks it saw |
| Skip | add a skip mark, remove the purchased marks it saw |

An item is purchased if any purchased mark is left, else skipped if any skip mark is left, else still to buy. So two ticks count once, Purchased beats an unseen Skip in either order, and undoing my tick never removes yours.

**Other details are latest-wins per field.** `change_log` stores each field change: old value, new value, person, `at`, mutation id. A field change only applies if its `at` is not older than the last applied change to that field. Otherwise it is stored as superseded, and the person is told who won.

**Undo** takes a mutation id. Only the same person can undo it. Marks: remove the ones it added, restore the ones it removed. Fields: restore the old value only if that mutation is still the last change to the field. If not, return who changed it since.

**Recipe text** carries the version it was edited from. A mismatch is refused with the other person's name, and the screen offers to overwrite.

**Same item added twice** stays as two rows with a Check entry. Merge is a person's choice.

**Rows stay put.** Order is department, then creation order. Ticking never moves a row. Added or removed rows from the other phone wait until the screen has not been touched for a moment.

## The original plan

- Shopping starts at the earliest tick, skip or extra item that has not been undone.
- The original plan is every planned item rebuilt from `change_log` using only changes with `at` before that moment.
- It is stored in `trip_baseline_item` and rebuilt only when an earlier start, an earlier plan change or an undone start arrives. Later edits cannot alter it.
- So it depends on the set of changes, not the order they arrive in.
- An item typed in on the shopping day or later is an extra. One typed in before that is part of the plan.

## Pantry

- An item is counted in dinners left, or is only in stock, low or out.
- `stock_source` records how much each trip item or receipt line has put into the pantry. On every tick, untick, skip, undo, receipt confirm or correction, the app works out the target for that source and applies only the difference. Target: the confirmed receipt's amount if there is one, else the dinners it covers if purchased, else zero.
- Cooking saves exactly what it took from each item, so Undo puts back the same amount. It is stored on the planned dinner, so two taps count once.

## Dinners

- A dinner's ingredients and steps are one JSON document with stable ids. Step text holds tokens such as `{i:ID}` where an amount goes, so only linked amounts scale.
- A one-day change is a patch by ingredient and step id on the planned dinner. An all-dates change edits the dinner; patched details keep their one-day value.
- Cooking copies the final version onto the planned dinner. The first edit of a dinner keeps the original.

## Receipts and budget

- Money is integer cents. Tax is shared across taxable lines by largest remainder, so lines always add up to the total.
- A receipt is a draft until a person confirms it. It cannot be confirmed while the sum is wrong or a possible duplicate is unanswered. Agents can only create and edit drafts.
- Each line is planned, a substitution, a stock-up, or not on the plan, with an extra quantity. The trip summary is a pure function: planned total plus each group always equals what was spent.
- Pay periods are an endless sequence named by year, month and half. A start date is the default day, moved by a nearby trip or set by hand. Nothing is stored for a period until its date is changed.
- Each receipt stores its period and whether a person chose it. A date change that would move receipts returns the list and needs a second, explicit confirm.
- A split stores only the number of periods. Shares are computed from the line's current cost.

## Tables

Auth (Better Auth): `user`, `session`, `account`, `verification`, `passkey`, `jwks`, OAuth client, token and consent tables.

Household: `household`, `member`, `invite`, `mutation_log`, `change_log`, `photo`.
Settings: `budget_category`, `budget_amount`, `pay_period_start`, `payment_card`, `store`, `preferred_item`.
Dinners: `dinner`, `planned_dinner`. Pantry: `pantry_item`, `stock_source`.
Shopping: `trip`, `trip_item`, `item_mark`, `trip_baseline_item`, `check_ignore`.
Receipts: `receipt`, `receipt_line`, `product_alias`, `price_point` (imported prices without a receipt).

Foreign keys between household tables include `household_id`, so SQLite itself refuses a link to another household's row.

## Sign-in

- Better Auth with passkeys. We keep our own `household`, `member` and `invite` tables instead of the organization plugin, so there is no endpoint that can create a household.
- Invite codes: 8 letters and digits, stored hashed, one use, 10 minutes, limited guesses. An invite creates a person. A new-phone code only adds a passkey to an existing person.
- Magic link with sign-up off, through our own SMTP sender.
- MCP uses Better Auth's OAuth provider. Every request checks that the person is still a member and the agent is still approved, so removing either takes effect at once.
