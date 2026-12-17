# Data model and sync design

**Checklist**

- [x] One choke point for every change: the mutation runner
- [x] Every row has a household, every query filters by it
- [x] Shopping works from the phone; the server settles conflicts
- [x] The original plan is computed from history, so arrival order does not matter
- [x] The pantry replays dated movements, so nothing is added twice

## Layout

- `packages/database`: Drizzle schema, migrations, connection (SQLite, WAL, foreign keys, busy timeout).
- `packages/core/domain`: pure rules, no database. The phone and the server both import these.
- `packages/core/services`: queries and mutations over the database. All synchronous, in one transaction.
- `apps/web`: Next.js screens, API, live sync, MCP. `packages/cli`: install, backup, restore, import.
- Screens are static pages that read JSON, so the service worker can save every page. Record ids go in the query string, not the path.

## One path for every change

`POST /api/change` (and each MCP write tool) sends `{ id, name, input, at }` to the mutation runner. In one `BEGIN IMMEDIATE` transaction it:

1. Finds the caller's active household. Nothing in the input can choose a household.
2. Returns the saved result if this `id` was already applied. An `id` used by another person is refused.
3. Checks the agent permission for the mutation's area. People and agent-permission changes are never allowed for agents.
4. Validates the input with Zod and runs the handler.
5. Saves the result, adds one to `household.rev`, and after commit tells open devices.

A rule failure (such as "the total does not add up") is a saved, final result. A network or server failure is not saved, so the phone tries again.

An `id` sent again with different input is refused, so a reused id cannot hide a new change.

**Whose clock.** The server's order decides every change except the four that work offline: tick, skip, undo and quick-add. Those carry `at`, when the person acted. It is corrected by the server time of the phone's last sync, and kept between that time and now. MCP always uses server time.

## Live sync

- `GET /api/live` is a server-sent event stream carrying the household `rev`. A device that sees a newer `rev` fetches its open screens again. On reconnect or wake it compares `rev`, so nothing is missed.
- Only the shopping list is saved on the phone. IndexedDB holds the last server snapshot and the waiting changes, keyed by person and household.
- What the screen shows is always `waiting changes applied to snapshot`. The apply function is in `core/domain` and has the same rules as the server.
- `POST /api/shopping/sync` takes the waiting changes in order and returns results plus a fresh snapshot. The phone saves the snapshot and deletes the settled changes in one IndexedDB transaction, so closing the page at any point loses nothing. If the trip was deleted meanwhile, the results come back without a snapshot, so no change waits for ever. Changes waiting on any list are sent while the app is open, not only those of the list on screen.
- A snapshot carries `rev` and a database id. The phone never replaces a newer `rev` with an older one, unless the database id changed because a backup was restored.
- A change the server refuses moves to a visible "couldn't be saved" list. It is never dropped silently.
- Only one tab sends at a time (Web Locks). Sending twice is safe anyway because of the change `id`.
- 401 means the login expired: keep everything and ask to sign in. 410 means this membership was removed: clear its saved data. The phone sends its random membership id, so a removed phone gets 410 even though its session is gone. Removing someone also closes their live streams.

## Conflict rules

**Purchased and Skip are marks, not a status field.** An `item_mark` has an id, kind, person and time. A change lists the marks its device could see, and each removal is stored with the change that made it:

| Action | Effect |
| --- | --- |
| Tick | add a purchased mark, remove the skip marks it saw |
| Untick, Put back | remove the marks it saw |
| Skip | add a skip mark, remove the purchased marks it saw |

A mark is live if its own change is not undone and nobody's removal of it stands. An item is purchased if any purchased mark is live, else skipped if any skip mark is live, else still to buy. So two ticks count once, Purchased beats an unseen Skip in either order, and undoing my tick never removes yours. If both people put an item back, both removals are kept, so one undo does not bring the tick back.

**Other details: the latest change to reach the server wins.** They need a connection. `change_log` stores every field change with old value, new value, person and mutation. If someone replaces a value I set, I see who did it and can undo.

**Undo** takes a mutation id, and only for my own change. Fields go back only if that change is still the last one to the field; the undo is itself a new dated change. Marks: if someone else has acted on the item since, only my own mark is removed and nothing is restored. Either way the answer says who changed it. Undoing twice does nothing more.

**A person's "no" stays.** An item someone took off while it was needed, for a dinner or to keep on hand, stays off when the list is made again. One the app took off, or that nothing needed, can come back.

**Nothing is hard-deleted.** List items are removed or merged with a marker. Marks follow a merge, and an item with a live purchased mark stays visible, so an offline tick on a removed row is never lost. A tick, skip or quick-add on a deleted trip brings the trip back.

**Recipe text** carries the version it was edited from. A mismatch is refused with the other person's name, and the screen offers to overwrite.

**Same item added twice** stays as two rows with a Check entry. Merge is a person's choice.

**A changed dinner never changes a list by itself.** Nor does a changed recipe, batch, number of servings or an undo. The open list offers what would be added, changed and removed. "Update list" does exactly what was offered, and "Not now" is remembered for exactly that, so a later change asks again.

**Rows stay put.** Order is department, in the order the household chose in Settings, then store, then creation order. Ticking never moves a row, and skipping moves it to the end of its department. Anything from the other phone that changes a row waits until the rows have not been touched for a moment. So do the checks and the connection banner above them.

## The original plan

- It is computed when read, never stored, so it cannot go stale and later edits cannot change it.
- Shopping starts at the earliest tick or skip that was not undone, unticked or put back. The original plan is every list item rebuilt from `change_log` as it was just before that moment. Anything added later is an extra.
- An item added to an older list during the 10 minutes before that, and anything added after it, is also an extra. A swap made in those 10 minutes is a substitution, so the plan keeps the item it replaced. A list that was all written in those 10 minutes is the plan.
- It depends only on the set of changes, so two phones that started offline agree.

## Screens

- Only `[data-frame]` scrolls. The window never does, so the bars stay where they are whatever the browser's own bars and the keyboard do.
- `--keyboard` is how much of the page the keyboard covers. Android makes the page shorter by itself, so there it is 0. On an iPhone it is measured.
- A folding iPhone can report a height of 0 or -33554432 after it is opened or closed, and taps then stop landing. Two things prevent it, and both are needed: `interactive-widget` is taken off on an iPhone, and `html` and `body` are as tall as the window. Nothing here can imitate a real fold, so try it on the phone after changing either.
- Two sizes change the layout: `wide` (800 px) has two columns, and `desk` (1100 px) has the menu on the left.
- Everything a swipe does, a button does too.
- An own accent colour is stored as typed. The shades for text, buttons and bars are worked out from it, each with enough contrast.

## Pantry

- An item is counted in dinners left, or is only in stock, low or out.
- `use_soon_since` is when someone chose Use soon. Buying more or running out after that makes it Good again. This is worked out from the movements, so an undone or late one needs nothing extra.
- `pantry_movement` holds dated movements: bought, cooked, counted, level set. The current value is worked out by replaying them in time order, never below zero. So a tick that syncs late still lands before the count or the cooking that came after it. Cooking is written down even when the pantry shows none left, and a purchase that arrives late checks for dinners already cooked since.
- A receipt only knows the day. So a purchase is dated by its tick, or by noon if nobody ticked it that day. Lines without a list item look for one again when they are renamed and when the receipt is confirmed.
- Each list item owns one "bought" movement, or one a day if it is on receipts from several days. Its amount is the confirmed receipt's lines if there are any, else the dinners it covers if purchased, else zero. Receipt lines that match no list item own their own movement. Changing a match recomputes both.
- A swapped item goes in the pantry as what was bought. The dinner it was for uses that (`standIns`), and the two foods stay apart for every other dinner. A renamed item is the same food, so the pantry remembers both names.
- Once a receipt from that store and day or later is confirmed, a ticked item that is not on it adds nothing until someone answers a Check entry.
- Cooking adds one movement per counted ingredient, keyed by the planned dinner, so two taps count once and Undo removes exactly those.

## Dinners

- A dinner's ingredients and steps are one JSON document with stable ids. Step text holds tokens such as `{i:ID}` where an amount goes, so only linked amounts scale.
- A one-day change is a patch by ingredient and step id on the planned dinner. An all-dates change edits the dinner. Saved from a day with a patch, it takes that patch along. The patches of other days stay.
- A recipe lives in the shared `recipe` table. A dinner lists recipes, each with a label (`dinner.recipes`), and one planned day can list others. See [recipes.md](recipes.md).
- Sauces and baking are recipes tagged `Sauce` and `Baking`. Any recipe can be made as a batch, counted in servings in the pantry, or put on a shopping trip. See [the baking design](superpowers/specs/2026-12-15-baking-design.md) for how trips started.
- Breakfasts and snacks are a rotation, never planned by day. A breakfast is made of labelled library recipes; a snack can have kinds with their own foods. See [food.md](food.md).
- A recipe can need prep ahead, and the app sends a phone notification when it is time to start. Push keys are made on first start and kept in the data folder, and a phone's push sign-up is stored per person. See [food.md](food.md).
- Cooking copies the final version onto the planned dinner, with the recipes it used. Ratings are per recipe, and a dinner's stars are their average. The first edit of a dinner keeps the original.

## Receipts and budget

- Money is integer cents. Tax is shared across taxable lines by largest remainder, so lines always add up to the total.
- A receipt is a draft until a person confirms it. It cannot be confirmed while the sum is wrong, a possible duplicate is unanswered, or the draft has changed since the person opened it. Agents can only create and edit drafts.
- Each line is planned, a substitution, a stock-up, or not on the plan. Extra quantity is worked out across all the trip's receipts, and the user picks which ones were extra. The trip summary is a pure function: planned total plus each group always equals what was spent.
- Pay periods are an endless sequence named by year, month and half. A start date is the default day unless it is set by hand. A shopping trip never moves it. A start is stored when its date is changed or it gets its first receipt, so changing the usual days never moves the past.
- What a budget's first half of the month leaves, or goes over by, moves to the second half. Nothing moves to the next month. It is worked out from the receipts each time, never stored.
- Each receipt stores its period and whether a person chose it. A date change that would move receipts returns the list and needs a second, explicit confirm of exactly those receipts.
- A shop up to 4 days before a pay period starts can already be for that period. The trip shows that period's budget, and each receipt from those days asks which of the two it is for.
- Each line can have a short budget note, such as "Christmas", which the budget shows under the store. Costs from one store with different notes are separate rows there. The receipt page sets it for all items in a category, or for one item.
- A split stores only the number of periods. Shares are computed from the line's current cost.

## Money plan

- A month has a plan once someone starts it (`budget_month`, id `YYYY-MM`). Starting copies the last started month: income, reimbursements, bills, savings and money set aside for the house pool, cards, percentages and goals. Bills marked "check each month" start flagged. January starts without temporary pay increases. Openings, including the house pool (outside savings), are the earlier month's worked-out closing balances, stored then, so later edits never reach back.
- A started month also keeps its own amount for each budget in each of its two halves, so changing a budget from an earlier period stops at it, even at its own second half. Settings shows where. Each half copies the same half of the month before, unless someone set an amount to start after that month.
- Each line (`budget_row`) belongs to a half and a day. Only a bank correction can be below zero. A "back from savings" line is made only by returning money in Settle up, and can be removed but not changed. A chat's preview follows the same rules as saving.
- Every change to a month takes the version the person saw, and is refused if someone else changed it since. The version goes up outside `change_log`, so undo still works on lines.
- The figures come from one pure function, `domain/forecast.ts`, given the plan, the month's limits and the confirmed receipts. Nothing it works out is stored.
- Each payment method is debit or credit. A credit card is paid back to a lender. Debit spending counts in the calendar month it was bought, and leaves chequing in the cash flow on that day. Credit spending counts when its share falls in the month: on the advance card for a budget tagged grocery, leisure or pet, it is overage; otherwise it is kept aside for that card's lender.
- Advances go out on the 1st and 15th from the tagged budgets' limits. A budget's role (grocery, leisure, pet, charging) is a tag on a budget the household already has.
- Only the charging bought at the home charger store is left out; anything else bought there is paid as usual. Away charging is paid on the month's charging card: a draft goes on it once its category becomes charging, unless someone already chose how it was paid. Confirming a charging receipt on another card asks once.
- A receipt without a classified card, or a credit card without a lender, does not guess: the month lists it and says the payments are incomplete.
- A month without a usable advance card, or whose lenders' shares no longer add up, still reserves its advances and says its totals are not final. A card or lender that this or a later month uses cannot be removed or made debit until a person picks another, and a new month never copies one that was. Past months keep theirs.
- What is left after bills, advances, debit, charging, card purchases and overage is shared by percentage between more savings, travel and extra debt payments, with largest remainder. Extra debt payments are shared between lenders the same way.
- Budget changes are a separate area that no agent can ever be allowed. A chat can read the plan and preview a change only with Full budget access, which only the person who connected it can turn on, and either adult can turn off. Disconnecting turns it off too. The preview runs the same function on a copy and saves nothing.

## Reading receipts

- A photo on a phone is saved there first, with the ids it will have on the server, and sent when there is signal. So a lost answer or a closed app makes neither a second receipt nor a lost one.
- On the server it becomes a `receipt_reading`. Its id is the photo's id, and later the receipt's. One loop in the app sends the oldest waiting photo to the reader (llama.cpp with GLM-OCR) and saves the answer as an ordinary change. The reader being off is not a failed try. After three failed tries a person has to look.
- The text that was read is never saved or logged, because it can hold card numbers. Only what the rules took out of it is kept: the store's printed name, date, money and items.
- The rules in `domain/reading.ts` read the text two ways where a printed discount can mean two things, and keep the one that adds up. A date is the closest real one that is not after the photo.
- A reading without a store, date or total is not a receipt. The edit form fills it in and saves it under the same id. So no receipt ever has a gap or a guess in it.
- When the items fit the total but not the printed subtotal, a person has to look before it can be confirmed. A tax row that was taken for an item looks like that.
- A store's printed name is remembered in `store_alias` once someone says which store it is. A read receipt starts in the budget of that store's last confirmed receipt, or in groceries if that one was mixed.
- A line's name comes from what a person said before about that text (`product_alias`), else from the list, the pantry and the other foods the household knows, if the shortened text fits one of them clearly better than the rest. `name_from` says which. A weaker match is asked about.
- A line without a name does not stop anyone from confirming. It counts in the budget, but stays out of the pantry and the prices until someone names it. Items that were ticked on the list wait for that too, so they are not reported as missing from the receipt.
- Only a person can add photos to be read, name lines or accept a tax. Agents can still make and edit drafts of their own.

## Tables

Auth (Better Auth): `user`, `session`, `account`, `verification`, `passkey`, `jwks`, OAuth client, token and consent tables.

Household: `household`, `member`, `invite`, `mutation_log`, `change_log`, `photo`.
Settings: `budget_category`, `budget_amount`, `pay_period_start`, `payment_card`, `store`, `preferred_item`.
Dinners: `recipe`, `dinner`, `planned_dinner`, `recipe_batch`, `usual` (breakfasts and snacks). Pantry: `pantry_item`, `pantry_movement`.
Shopping: `trip`, `trip_item`, `trip_item_need` (dinner and amount), `item_mark`, `mark_removal`, `check_answer`.
Receipts: `receipt`, `receipt_line`, `receipt_reading` (photos on their way to a receipt), `product_alias` and `store_alias` (what printed names mean), `price_point` (imported prices without a receipt).
Money plan: `budget_month`, `budget_row`, `lender`, `agent_budget_grant`.

Foreign keys between household tables include `household_id`, so SQLite itself refuses a link to another household's row.

## Sign-in

- Better Auth with passkeys. We keep our own `household`, `member` and `invite` tables instead of the organization plugin, so there is no endpoint that can create a household.
- Invite codes: 8 letters and digits, stored hashed, one use, 10 minutes, limited guesses. An invite creates a person. A new-phone code only adds a passkey to an existing person.
- Magic link with sign-up off, through our own SMTP sender.
- MCP uses Better Auth's OAuth provider. Every request checks that the person is still a member and the agent is still approved, so removing either takes effect at once.
- An agent picks its own name, so the approval page also shows the site its access goes to, from the signed address.
- Every request body is read only up to a limit, also before sign-in.

## MCP

- `POST /mcp` answers Streamable HTTP requests with no session. Write tools are made from the same Zod inputs as the app's own changes, and go through the same runner.
- A tool for people, permissions, confirming a receipt or undo is not registered at all, and the runner refuses those for an agent anyway.
- An agent can tick an item as bought. It cannot untick, skip or undo.
- No chat can change budgets. `get_money_plan` and `preview_budget_change` check Full budget access on every call, in core. Without it `get_receipt` answers as before v3, with no debit or credit and no debt left after the month.
- Every write tool needs a `retryKey`. The same key gives the same change id, so a repeated call counts once.
- Photos arrive as ChatGPT file parameters. The server only downloads them over https from `AGENT_FILE_HOSTS`, then draws them again as plain JPEGs.

## Backup, restore and import

- A backup is SQLite's own online copy, checked before it is kept. Photos never change, so all backups share one folder of them.
- A restore is refused while anything has the database open. It gives the database a new id, which is how phones know that older data is right.
- The Notion import replays the records through the normal changes, each at its real date, in one transaction. A trial run does the same on a copy and throws it away. Rows keep their Notion ids.
- Old lists come over as finished trips. Notion kept only what was bought, so their "planned" amounts are not the first plan.
- Old receipts are imported with the prices Notion has, and the rest of the total as one line named "Not itemised in Notion". Nothing is guessed.
