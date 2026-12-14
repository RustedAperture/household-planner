# Receipt Reading Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**In short**

- [ ] 1. Rules that turn the reader's text into a receipt
- [ ] 2. Rules that match shortened names and stores
- [ ] 3. The queue: a photo becomes a draft, or asks for help
- [ ] 4. Names, remembering, the starting budget and the tax check
- [ ] 5. The pantry leaves out what has no name yet
- [ ] 6. The server sends photos to the reader
- [ ] 7. The phone: several photos, with or without signal
- [ ] 8. The screens for checking and naming
- [ ] 9. The container, the settings and the household's update steps
- [ ] 10. The 10 real receipts, and every check together

**Goal:** Photograph receipts in the app and find nearly finished drafts, read on the household's own server.

**Architecture:** A photo becomes a `receipt_reading` row. A loop in the app's server sends the oldest one to a llama.cpp container and hands the text to the mutation runner, where pure rules turn it into a draft. A reading with no store, date or total stays a reading, and the edit form turns it into a receipt. So the `receipt` table never holds a half-filled row.

**Tech Stack:** TypeScript, Next.js 16, SQLite with Drizzle, Zod, sharp, idb, Vitest, Playwright, llama.cpp server with GLM-OCR. No new npm packages.

**Spec:** `docs/superpowers/specs/2026-12-14-receipt-reading-design.md`. Read it first. Also read `docs/design.md`.

## Global Constraints

- Work on the branch `receipt-reading`, made from `main`. A push to `main` builds a new `latest` image, so push nothing.
- Free, no sign-ups, no new npm packages.
- No real receipt, or text from one, in the repo. All test receipts are made up. Never write the real app address anywhere.
- Every change goes through the mutation runner. Every row has a household. Nothing is hard-deleted.
- Existing receipts, budgets and pantry counts must not change. Typed and agent receipts work exactly as now: every new rule checks `receipt.isRead`.
- Migrations only add tables and columns. If drizzle-kit writes a table rebuild (`__new_`), stop and change the schema so that it does not.
- The model gets the stored photo as it is (at most 2400 by 3600), the prompt `OCR:` and temperature 0.
- The reader's full text is never stored, logged or returned: it can hold card numbers.
- Three tries make a photo unreadable. The reader being off is not a try.
- Words on screen are given in quotes here. Use them as written, with curly apostrophes as in the rest of the app.
- Commands run in `nix develop`. During a task run only the tests it names. Browser tests need `pnpm build` first.

## Review Focus

1. A confirmed receipt whose printed subtotal does not match: a person can still correct it later. Nothing gets stuck. (Task 4)
2. Both people open the same half-read receipt and save: the second is told it changed, and does not overwrite the first. (Task 4)
3. The same product is on a receipt twice with no name: naming one names both. (Task 4)
4. The person who sent a photo leaves the household before it is read: it is still read. (Task 3)
5. One of several chosen files is not a photo: that one is reported, and the rest are sent. (Task 7)

## Files

| File | What it does |
| --- | --- |
| `packages/core/src/domain/reading.ts` (new) | Text to printed receipt. Pure. |
| `packages/core/src/domain/naming.ts` (new) | Shortened names to foods, headings to stores. Pure. |
| `packages/core/src/services/reading.ts` (new) | The queue, known foods, working out names, the starting budget |
| `packages/core/src/services/mutations/reading.ts` (new) | `addReceiptPhoto`, `finishReading`, `removeReading`, `nameLines`, `acceptTax` |
| `apps/web/src/server/reader.ts`, `apps/web/src/instrumentation.ts` (new) | The loop, and talking to the container |
| `apps/web/src/client/receipt-photos.ts` (new) | Photos waiting on the phone |
| `apps/web/src/screens/reading-rows.tsx` (new) | Rows for photos that are not receipts yet |
| `apps/web/src/screens/name-lines.tsx` (new) | The "Name these" group |

---

### Task 1: Read the text

**Files:**
- Create: `packages/core/src/domain/reading.ts`, export it from `domain/index.ts`
- Test: `packages/core/src/domain/reading.test.ts`

**Interfaces:**
- Produces:

```ts
export interface PrintedLine {
  rawText: string; count: number; amount: number | null; unit: string
  weightGrams: number | null; unitPriceCents: Cents | null; cents: Cents; isTaxed: boolean
}
export interface PrintedReceipt {
  /** The rows above the first item. Only used to find the store, never saved. */
  headings: string[]
  boughtOn: Day | null; subtotalCents: Cents | null; taxCents: Cents; discountCents: Cents; totalCents: Cents | null
  lines: PrintedLine[]
}
/** Null when the text has neither a priced item nor a total. */
export function readPrinted(text: string, seenOn: Day): PrintedReceipt | null
export function readDate(text: string, seenOn: Day): Day | null
/** The items fit the total, but not the printed subtotal. A tax row read as an item looks like this. */
export function isSubtotalOff(lines: readonly LineMoney[], receipt: { subtotalCents: Cents | null; discountCents: Cents }): boolean
```

- [ ] **Step 1: Write the failing tests.** `readPrinted` is one `it.each` over these rows. `seenOn` is `2026-12-14`.

| Case | Text (rows split by `/`) | Expected |
| --- | --- | --- |
| price on the next row | `MAPLE FOODS / 21-GROCERY / 06000000001 TOM SOUP MRJ 1.49 / 06000000002 RND CRACKERS MRJ / $1.50 lmt 2, $2.25 ea / 1 @ $1.50 ea 1.50 / SUBTOTAL 2.99 / TOTAL 2.99` | `TOM SOUP` 149, `RND CRACKERS` 150, subtotal 299 |
| by weight | `4012 PEARS MRJ / 0.500 kg @ $3.00/kg 1.50 / TOTAL 1.50` | `PEARS` 150, `weightGrams` 500, `unitPriceCents` 300 |
| weight with tare | `4636 PLUMS MRJ / 1.010 kg Gross / -0.010 kg Tare 5.00 / 1.000 kg Net @ $5.00/kg 5.00 / TOTAL 5.00` | one line, `PLUMS` 500, 1000 g |
| several of one | `(3)06000000003 OAT SHAKE 2RQ / 3 @ $1.20 3.60 / TOTAL 3.60` | one line, count 3, 360, each 120 |
| one price for two items | `(1)06000000004 BEAN BITES MRJ / (1)06000000005 PEPPER BITES MRJ / 2 @ $1.75 ea 3.50 / TOTAL 3.50` | two lines of 175 |
| discount with a minus | `GREEN TEA 6.00 / MULTIPLE BUY -1.00 / TOTAL 5.00` | `GREEN TEA` 500 |
| discount without a minus | `GREEN TEA 6.00 / COUPON 1.00 / TOTAL 5.00` | `GREEN TEA` 500 |
| price already net | `GREEN TEA 5.00 / MULTIPLE BUY -1.00 / TOTAL 5.00` | `GREEN TEA` 500 |
| discount on the whole receipt | `LAMP 50.00 / SUBTOTAL 50.00 / DISCOUNT -5.00 / TOTAL 45.00` | `LAMP` 5000, `discountCents` 500 |
| rows that are not items | `GROCERY / JAM 4.00 / Saving 0.40 / POINTS 60 Points / Return Amount $3.20 / 24000 STAMP EARN Q 0.00 / TOTAL 4.00` | only `JAM` |
| several taxes and their total | `MUG 10.00 / SUBTOTAL 10.00 / GST 0.50 / PST 0.70 / TAX TOTAL 1.20 / TOTAL 11.20` | tax 120 |
| taxed marks | `NN SODA HMRJ 2.00 / BREAD MRJ 3.00 / SUBTOTAL 5.00 / H=HST 13% 2.00 @ 13.000% 0.26 / TOTAL 5.26` | only `NN SODA` is taxed |
| marks that do not explain the tax | the same with tax `0.65` and total `5.65` | no line is taxed |
| total with gaps or misread | `MUG 10.00 / T Q T A L $ 10.00` | total 1000 |
| payment rows after the total | `MUG 10.00 / TOTAL 10.00 / MCARD 10.00 / Card Number: *****0000` | one line, and `JSON.stringify` of the result has no `0000` |
| a total and no items | `TOTAL 12.00` | no lines, total 1200 |
| nothing readable | `120km / 8%` | `null` |
| a refund | `MUG -10.00 / TOTAL -10.00` | total `null` |

`readDate`, also `it.each`, with `seenOn`:

| Text | Seen on | Expected |
| --- | --- | --- |
| `23/10/26 09:15 a.m.` | 2026-11-02 | 2026-10-23 |
| `26/10/23 17:40:00` | 2026-11-02 | 2026-10-23 |
| `11/09/2026` | 2026-11-12 | 2026-11-09 |
| `11/09/2026` | 2026-09-20 | 2026-09-11 |
| `Nov 9,2026 16:20` | 2026-11-12 | 2026-11-09 |
| `23/10/2026 / RETURN BY 21/01/2027` | 2026-11-02 | 2026-10-23 |
| `31/02/2026` | 2026-12-01 | `null` |

`isSubtotalOff`: items 1000 and 130 with subtotal 1000 is true, items 1000 with subtotal 1000 is false, items 1000 with discount 100 and subtotal 900 is false, subtotal `null` is false.

- [ ] **Step 2: Run them.** `pnpm vitest run packages/core/src/domain/reading.test.ts`. Expected: FAIL, no such module.
- [ ] **Step 3: Implement.**
  - Read the rows twice, with discounts taken off the item above and with them ignored. Keep the first reading where items, discount and tax make the total. If neither does, keep the first.
  - `rawText` drops a leading product number or `(2)06…` and the trailing code such as `MRJ` or `HMRJ`.
  - A line is `isTaxed` when its code starts with `H`, and only if 5, 12, 13, 14 or 15 percent of all such lines is within 2 cents of the tax.
  - A date row gives every real date its numbers can mean, as year, month, day in any order. The answer is the one closest to `seenOn` and not after it, over the whole text.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Turn the text of a receipt into items, tax and a total"`

### Task 2: Match names and stores

**Files:**
- Create: `packages/core/src/domain/naming.ts`, export it from `domain/index.ts`
- Test: `packages/core/src/domain/naming.test.ts`

**Interfaces:**
- Produces:

```ts
/** The food a shortened name most likely stands for. Null when nothing is close. */
export function matchFood(rawText: string, foods: readonly string[]): { name: string; isClear: boolean } | null
export interface KnownStore { id: string; name: string; /** Printed names a person has tied to it, as rawKey text. */ printed: readonly string[] }
/** `printed` is the heading it was found by, or the best guess at the store's name. */
export function findStore(headings: readonly string[], stores: readonly KnownStore[]): { storeId: string | null; printed: string }
```

- [ ] **Step 1: Write the failing tests** as two `it.each` tables.

| Printed | Foods | Expected |
| --- | --- | --- |
| `NN BLUBRY WAFFLS` | No Name blueberry waffles, Belgian waffles | the first, clear |
| `LETTUCE ROMAINE` | Romaine lettuce | clear |
| `PEPPER GRN` | Green peppers, Red peppers | Green peppers, clear |
| `PC MSHRM OYSTR` | PC oyster mushrooms | clear |
| `TRKY SOUP` | Turkey noodle soup | shaky |
| `APPLE JCE` | Apple juice box, Apple juice frozen | shaky |
| `GOLDEN CORN MIX` | Cornstarch | `null` |
| `SWT CORN` | Cornstarch | `null` |
| `CHKN BROTH` | Chicken thighs | `null` |
| `ORANGE JUICE` | Oranges | `null` |

| Headings | Stores | Expected |
| --- | --- | --- |
| `NORTHERN`, `SUPERMART`, `(555) 555-0100` | Supermart | Supermart |
| `FRESHCORNER` | Fresh Corner | Fresh Corner |
| `MAPLE FOODS #12`, `1 King St` | Maple Foods | Maple Foods |
| `GREEN GROCER` | Green | Green |
| `GREEN GROCER` | Green, Green Grocer | Green Grocer |
| `BRAN`, `TOOLS` | Hardware Barn, with `BRAN` tied to it | Hardware Barn |
| `8%`, `CORNER SHOP`, `1 King St` | Maple Foods | no store, printed `CORNER SHOP` |
| `MAPLETON` | Maple | no store |

- [ ] **Step 2: Run them.** `pnpm vitest run packages/core/src/domain/naming.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `matchFood` scores words both ways, and brand words (`no`, `name`, `pc`, `selection`, `compliments`) count for less. A printed word fits a food word when it is equal, a cut-off start of 3 letters or more, or its letters in order with the same first letter. A food word never fits because the printed word is only the start of a compound such as `cornstarch`.
  - Refuse a food that fails `isSameShelf` against the matched words, or whose last word nothing fits.
  - It is clear only when the score is high and the next food is well behind. When in doubt, shaky or null.
  - `findStore` tries tied names first, then the same name with spaces ignored, then a heading, or two neighbours joined, that holds every word. The longest name wins.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Match shortened receipt names to foods and stores"`

### Task 3: From a photo to a draft

**Files:**
- Modify: `packages/database/src/schema.ts` (`photo`, `receipt`, `receiptLine`, two new tables), `packages/core/src/services/change.ts` (`ENTITIES`), `packages/core/src/photos.ts` (`savePhoto`, `store`), `packages/core/src/services/mutations/receipts.ts` (`saveReceipt`), `packages/core/src/services/mutations/undo.ts` (`CAN_UNDO`), `packages/core/src/services/queries.ts` (`toReview`, `receipts`, new `reading`), `packages/core/src/index.ts`
- Create: `packages/database/migrations/0012_receipt_reading.sql`, `packages/core/src/services/reading.ts`, `packages/core/src/services/mutations/reading.ts`
- Test: `packages/core/src/services/reading.test.ts`, `packages/core/src/photos.test.ts`

**Interfaces:**
- Consumes: `readPrinted`, `findStore`.
- Produces, in the schema:
  - `photo.takenOn`: text, null.
  - `receipt.isRead`: bool, default false. `receipt.printedSubtotalCents`: integer, null. `receipt.isTaxAccepted` and `receipt.isCategoryChosen`: bool, default false.
  - `receiptLine.nameFrom`: text enum `person | fixed | match | none`, null on receipts the app did not read.
  - `receiptReading`: household key, `id` (also the photo's id, and later the receipt's), `addedOn`, `status` enum `waiting | incomplete | unreadable | done` default `waiting`, `tries` default 0, `printed` json `SavedPrint | null`, `createdBy`, `createdAt`, `removedAt`.
  - `storeAlias`: household key, `printed`, `storeId` linked to `store`, `removedAt`, and a unique index like `product_alias_text`.
- Produces, in code:

```ts
export interface SavedPrint { store: string; boughtOn: Day | null; subtotalCents: Cents | null; taxCents: Cents; discountCents: Cents; totalCents: Cents | null; storeId: string | null; lines: (PrintedLine & { id: string })[] }
// services/reading.ts
export function nextReading(db: Database): { readingId: string; actor: Actor } | null
// mutations
addReceiptPhoto { photoId, addedOn }        finishReading { readingId, text: string | null }        removeReading { readingId }
// queries
receipts.readings: { id; status: 'waiting' | 'incomplete' | 'unreadable'; store: string; boughtOn: Day | null; totalCents: Cents | null; missing: ('store' | 'date' | 'total')[] }[]
reading { readingId } -> { id; photoId; status; printed: SavedPrint | null }
```

- [ ] **Step 1: Write the failing tests** in `reading.test.ts`. Add helpers to `household.testing.ts`: `addPhoto(takenOn?)` puts a `photo` row in and returns its id, and `readText(photoId, text)` runs `addReceiptPhoto` and `finishReading`.
  - `a read photo becomes a draft with its store, date, items and total`: the store Maple Foods exists. The receipt has the photo's id, `isRead` true, `photoId` set and a difference of 0. The reading is gone from `receipts`.
  - `the same photo sent twice makes one receipt`: `addReceiptPhoto` twice with different change ids, then finish. One receipt.
  - `it.each(store, date, total)`: without that part the reading is `incomplete`, `missing` names it, the items are in `reading`, no receipt and no store was made, and `home.toReview.count` is 1.
  - `a photo being read does not count as one to review`: count 0 while `waiting`.
  - `saving a half-read receipt keeps its items and ties the printed name to the store`: `saveReceipt` with the reading's id and the store `Corner Shop` makes the receipt with `isRead` true. A second photo with the same heading finds Corner Shop by itself.
  - `three failed tries make a photo unreadable, and text with nothing in it does so at once`.
  - `an unreadable photo can be typed in`: `saveReceipt` with its id keeps the photo and has `isRead` false.
  - `a photo removed while it is read stays away`: `removeReading`, then `finishReading`. No receipt. `undo` brings the photo back as `waiting`.
  - `the oldest photo is next, also after its sender left the household`: `nextReading` gives the older of two. With that sender removed, its actor is the other person.
  - `nothing but the kept parts is stored`: text with `CARD 4111222233334444` and `POINTS BALANCE 987`. Neither number is in any row of `receipt_reading`, `receipt`, `receipt_line`, `change_log` or `mutation_log`.
  - In `photos.test.ts`: `the day a photo was taken is kept, and everything else the phone adds is not`. Write `DateTimeOriginal` `2026:10:23 16:20:00` with sharp's `withExif`. `takenOn` is `2026-10-23`, and the saved file has no EXIF.
- [ ] **Step 2: Run them.** `pnpm vitest run packages/core/src/services/reading.test.ts packages/core/src/photos.test.ts`. Expected: FAIL.
- [ ] **Step 3: Change the schema and make the migration.** `pnpm --filter @planner/database exec drizzle-kit generate --name receipt_reading`. Check: `rg "__new_|DROP" packages/database/migrations/0012_receipt_reading.sql` finds nothing.
- [ ] **Step 4: Implement.**
  - The day taken is the earliest `YYYY:MM:DD HH:MM:SS` text in the uploaded bytes. Phones store it as plain text, in HEIC files too. `seenOn` is `takenOn`, unless that is empty or later than `addedOn`, then `addedOn`.
  - Move the body of `saveReceipt` to `export function writeReceipt(change: Change, input: SaveReceiptInput)`. `finishReading` saves `printed`, and when nothing is missing calls `writeReceipt` with it, so both ways in are one path.
  - `writeReceipt` on an open reading's id: `isRead` is true if the reading has `printed`, the photo is attached, lines keep the ids from `printed`, `printedSubtotalCents` is copied, and the reading becomes `done`. Saving with a store that did not match adds a `storeAlias` for `printed.store`.
  - Until Task 4 a line's name is its printed text with `nameFrom` `none`.
  - `addReceiptPhoto` needs a saved photo of kind `receipt`, and does nothing if the reading exists. All three changes are in the area `receipts` and refuse agents. `finishReading` does nothing unless the reading is `waiting` and not removed.
- [ ] **Step 5: Run the same tests, and `pnpm vitest run packages/core/src/services/receipts.test.ts`.** Expected: PASS.
- [ ] **Step 6: Commit.** `git commit -m "Keep receipt photos in a queue and turn what was read into drafts"`

### Task 4: Names, the starting budget and the tax check

**Files:**
- Modify: `packages/core/src/services/reading.ts`, `packages/core/src/services/receipts.ts`, `packages/core/src/services/mutations/reading.ts`, `packages/core/src/services/mutations/receipts.ts` (`matchLine`, `writeReceipt`, `updateReceipt`, `setReceiptCategory`, `updateReceiptLine`, `confirmName`, `confirmReceipt`), `packages/core/src/services/queries.ts` (`receipt`, `receipts`)
- Test: `packages/core/src/services/reading.test.ts`

**Interfaces:**
- Consumes: `matchFood`, `isSubtotalOff`, `writeReceipt`.
- Produces:

```ts
// services/receipts.ts
export type Ask = 'name' | 'check' | null
/** What a line still needs from a person. `food` holds the ids of the grocery budgets. */
export function askOf(line: LineRow, row: ReceiptRow, food: ReadonlySet<string>): Ask
export function rememberName(change: Change, storeId: string, rawText: string, name: string): void
export function isTaxToCheck(db: Reader, row: ReceiptRow): boolean
// mutations, people only
nameLines { receiptId, names: { lineId, name }[] }        acceptTax { receiptId }
// queries: receipt.lines[].ask: Ask, receipt.isTaxToCheck, receipt.foods: string[] (suggestions)
//          receipts.drafts[].differenceCents, receipts.drafts[].isTaxToCheck, receipts.confirmed[].toNameCount
```

- [ ] **Step 1: Write the failing tests.**
  - `it.each` over where a name comes from, with `nameFrom` and `ask`: a fixed name beats the list (`fixed`, null), clear on the list (`match`, null, linked to the item), clear in the pantry (`match`, null), shaky (`match`, `check`), nothing (`none`, `name`, and the name is the printed text).
  - `a name that is only printed text is never offered as a known food`.
  - `it.each` over `nameLines`, `updateReceiptLine`, `confirmName` and `saveReceipt` with a changed name: the next receipt from that store has the name as `fixed`.
  - `naming one of two lines with the same text names both`.
  - `a corrected store works out names, trip and budget again, and keeps what a person chose`: one line named by a person and one matched by the app, then `saveReceipt` with another store. The person's name stays and is remembered at the new store, and the other line takes the new store's fixed name. The budget follows the new store, or stays after `setReceiptCategory`.
  - `a corrected date moves the trip, the period and the names that came from its list`.
  - `it.each` for the starting budget: the last confirmed receipt from the store was all Pets: Pets. It was mixed: groceries. There is none: groceries.
  - `lines in another budget never ask, and ask once they move to groceries`.
  - `an item that is really the tax has to be checked`: an item equal to the tax, tax 0. `isTaxToCheck` is true and `confirmReceipt` is refused with `check-tax`. After `acceptTax` it is confirmed. A price changed after `acceptTax` and before confirming asks again.
  - `a confirmed receipt with a tax that was accepted can still be corrected`: move 100 cents between two lines. It is saved.
  - `the second of two people filling in the same receipt is told it changed`: the second `saveReceipt` with `version: 0` is refused with `changed-since`.
  - `a name from an agent on a read receipt still asks a person`: `ask` is `check`, and nothing is remembered.
  - `typed and agent receipts are as before`: `isNameUnsure` gives `check`, a rename is not remembered, and the budget starts as groceries at a store whose last receipt was all Pets.
- [ ] **Step 2: Run them.** `pnpm vitest run packages/core/src/services/reading.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Order for a line whose `nameFrom` is not `person`: fixed, clear on the list, clear among known foods, shaky on the list, shaky among known foods, none. Known foods are names from list items, the pantry, preferred items, dinners' ingredients, and lines on confirmed receipts that ask nothing.
  - Names are worked out when the receipt is made, when its store or date changes, and when a line moves into groceries. On a confirmed receipt only lines that still ask are worked out again, and its budget stays.
  - A line with `nameFrom` `none` is never linked to a list item.
  - `acceptTax` sets `isTaxAccepted`. `writeReceipt` clears it when a price, tax, discount or total changes. Only `confirmReceipt` checks it, with the message "Check the tax and items first."
  - `updateReceipt` with a budget, and `setReceiptCategory`, set `isCategoryChosen`.
- [ ] **Step 4: Run them again, with `receipts.test.ts` and `shopping.test.ts`.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Name receipt lines from the list and from names fixed before"`

### Task 5: Keep unnamed lines out of the pantry

**Files:**
- Modify: `packages/core/src/services/stock.ts` (`confirmedLines`, `isMissingFromReceipt`), `packages/core/src/services/prices.ts` (`pricesFor`)
- Test: `packages/core/src/services/reading.test.ts`

**Interfaces:**
- Consumes: `askOf`.
- Produces: `confirmedLines` returns only lines that ask nothing on receipts the app read. Everything that uses it follows.

- [ ] **Step 1: Write the failing tests.** Each uses a read receipt, confirmed with lines that still ask.
  - `an unnamed line counts in the budget and not in the pantry, until it is named`: the budget has the full total at once, and the pantry is empty. After `nameLines` two days later, the pantry has it, and its movement is dated by the receipt's day.
  - `a shaky line adds nothing and its link does not count until a yes`.
  - `a ticked item keeps counting while a line from its store still asks`: the item is ticked and the receipt has an unnamed line. The pantry has the item, and `shopping.checks` has no `not-on-receipt`. Name the line as another food, and the check appears.
  - `naming the line as the ticked item counts it once`.
  - `a dinner cooked before the line was named is taken off`.
  - `the price of a shaky line is not shown as a past price`.
- [ ] **Step 2: Run them.** `pnpm vitest run packages/core/src/services/reading.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `isMissingFromReceipt` looks at every confirmed receipt it finds for that trip and store, and is false while any of them has a line that asks.
- [ ] **Step 4: Run every core test.** `pnpm vitest run packages/core`. Expected: PASS, with no existing test changed.
- [ ] **Step 5: Commit.** `git commit -m "Leave lines without a name out of the pantry until someone names them"`

### Task 6: Send photos to the reader

**Files:**
- Create: `apps/web/src/server/reader.ts`, `apps/web/src/instrumentation.ts`, `apps/web/src/app/api/reader/route.ts`
- Modify: `apps/web/src/server/env.ts` (`readerUrl`, from `READER_URL`, empty means none)
- Test: `apps/web/src/server/reader.test.ts`

**Interfaces:**
- Consumes: `nextReading`, `finishReading`, `openPhoto`, `apply`.
- Produces:

```ts
export const isReaderReady: (url: string) => Promise<boolean>              // GET /health, 200 within 3 s
export const askReader: (url: string, photo: Buffer) => Promise<string>    // throws when there is no whole answer
/** One turn of the loop. The parts are given, so a test needs no server. */
export async function readNext(parts: { next(): ReturnType<typeof nextReading>; isReady(): Promise<boolean>; ask(photo: Buffer): Promise<string>; open(actor: Actor, id: string): Promise<Buffer>; finish(actor: Actor, readingId: string, text: string | null): void }): Promise<'read' | 'failed' | 'off' | 'nothing'>
export function startReader(): void
// GET /api/reader, signed in -> { isSetUp: boolean, isReady: boolean }
```

- [ ] **Step 1: Write the failing tests.**
  - `askReader`, against a small `node:http` server: it sends `temperature` 0, the photo as a JPEG data address, then the text `OCR:`. It throws on status 500, and on `finish_reason` `length`, which is how an endless answer looks.
  - `readNext`: `nothing` without asking `isReady`. `off` without calling `finish` when not ready. `read` with the text. `failed` with `finish(…, null)` when `ask` throws.
- [ ] **Step 2: Run them.** `pnpm vitest run apps/web/src/server/reader.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** POST to `/v1/chat/completions` with `max_tokens` 3500 and a limit of 10 minutes. `register()` starts the loop when `NEXT_RUNTIME` is `nodejs` and `READER_URL` is set. The loop takes one turn at a time, goes on at once after `read`, and waits 5 seconds after anything else. Keep the running flag on `globalThis`, as in `server/db.ts`. Log only the kind of failure, never the text.
- [ ] **Step 4: Run them again, then `pnpm types`.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Read waiting receipt photos one at a time"`

### Task 7: Take several photos, with or without signal

**Files:**
- Create: `apps/web/src/client/receipt-photos.ts`, `apps/web/src/screens/reading-rows.tsx`
- Modify: `apps/web/src/client/saved.ts` (version 2, store `photos`, `clearEverything`), `apps/web/src/client/shopping-store.ts` (`sendAllWaiting`), `apps/web/src/client/api.ts` (`useReader`), `apps/web/src/screens/receipts.tsx` (`Receipts`), `apps/web/e2e/app.ts`
- Test: `apps/web/e2e/reading.spec.ts`

**Interfaces:**
- Consumes: `/api/photos`, `addReceiptPhoto`, `removeReading`, `/api/reader`, `receipts.readings`.
- Produces:

```ts
export interface WaitingPhoto { id: string; changeId: string; memberId: string; photo: Blob; addedOn: string; order?: number }
export function addPhotos(files: readonly File[]): Promise<void>
export function removeWaitingPhoto(id: string): Promise<void>
export function sendPhotos(): Promise<boolean>   // true when none are left
export function useWaitingPhotos(): readonly WaitingPhoto[]
export function useReader(): { isSetUp: boolean; isReady: boolean }
// e2e/app.ts: the fixture `reader`, an app with a stand-in reader
interface FakeReader { answers: string[]; isOn: boolean; asked: number }
```

- [ ] **Step 1: Write the failing browser tests.** `setInputFiles` gives small made-up JPEGs.
  - `several photos become receipts, and the other phone sees them being read`: three files in one go. Both phones show three rows "Reading…", then three drafts.
  - `photos taken with no signal are sent after the app was closed`: offline, two files, rows say "Waiting for signal". Close the page, go online, open the app on Home. `app.read('receipts')` has two, and no more after a reload.
  - `an answer lost on the way back does not make a second receipt`: stop the first answer to `/api/change`, as `shopping.spec.ts` does.
  - `a file that is not a photo is reported and the others are sent`: the toast names the problem and the good file becomes a draft.
  - `the page says when the reader is off, and reads the photo once it is back`: "The receipt reader isn’t running. Photos will be read once it’s back."
  - `a waiting photo can be removed`, `it.each` for on the phone and on the server.
  - `an unreadable photo can be taken again or typed in`.
  - `without a reader the app offers no photos to read`: in the ordinary `app` fixture "Add receipt photos" is not there and "Type in a receipt" is.
- [ ] **Step 2: Build and run them.** `pnpm build && pnpm --filter @planner/web exec playwright test e2e/reading.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Save every photo to IndexedDB before sending, as bytes in a new `Blob`, with its ids made then. Upload, check that it was not removed meanwhile, send `addReceiptPhoto`, then delete it here. A refusal shows a toast and drops only that photo. If the phone cannot save it, say "This phone is out of space. Nothing was added." and keep nothing half-saved.
  - Use `navigator.locks` so only one tab sends. `sendAllWaiting` also sends photos, so opening any screen sends them and signing out warns about them.
  - `useReader` keeps its last answer in `localStorage`, so the button is there with no signal. The Receipts page shows the button and the waiting rows even when `receipts` cannot be loaded.
  - With a reader, "Add receipt photos" is the main button (`multiple`, the same `accept` as `PhotoButton`) and "Type in a receipt" is small. Without one the page is as today.
  - Rows sit under "To review", above the drafts: "Sending…", "Waiting for signal", "Reading…", "Couldn’t read this photo" with "Take it again" and "Type it in". "Take it again" removes the old one once a new photo is chosen. Every row has a small picture and a way to remove it, with Undo for one on the server.
- [ ] **Step 4: Build and run them again, with `shopping.spec.ts`.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add several receipt photos at once, also with no signal"`

### Task 8: Check, fix and name

**Files:**
- Create: `apps/web/src/screens/name-lines.tsx`
- Modify: `apps/web/src/screens/receipts.tsx` (`ReceiptRows`, `Review`, `NameCheck`), `apps/web/src/screens/receipt-form.tsx` (`EditReceipt`, `ReceiptForm`), `apps/web/src/screens/reading-rows.tsx`
- Test: `apps/web/e2e/reading.spec.ts`

**Interfaces:**
- Consumes: `receipt.lines[].ask`, `receipt.foods`, `receipt.isTaxToCheck`, `nameLines`, `acceptTax`, the `reading` query.

- [ ] **Step 1: Write the failing browser tests.**
  - `a receipt that does not add up says by how much and is fixed with its photo in view`: the row says "$3.09 still to add", Confirm is off, the photo shows in the form, and after the fix Confirm works.
  - `a store that is not known is filled in once and known the next time`: the row says "Needs its store", the form has the printed name in a marked box, the items are there, and no store exists before Save.
  - `a date and a total that could not be read are empty and marked`: the form does not offer today, and Save is off until both are filled in.
  - `unnamed items are named in one go and remembered`: three boxes under "Name these", each with printed text and price. Fill two and save once. One is left. Confirm with it missing. It is still there on the confirmed receipt, and the group goes away after it is named.
  - `a tax that looks like an item has to be looked at`: "Check the tax and items" with "Fix" and "It’s right". Confirm works after "It’s right".
  - Add the two new states to the page list that `screens.spec.ts` runs its accessibility checks on.
- [ ] **Step 2: Build and run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - A row with a problem shows it in place of the item count: "$3.09 still to add", "$3.09 too much", "Check the tax and items" or "Needs its store, date and total". A confirmed row adds "2 to name".
  - A half-read row opens `/receipt/edit?reading=<id>`. The form starts from `reading.printed` and saves with that id and `version: 0`. Missing fields use `isMissing`. Item names show the printed text, with the line "Names are filled in after you save."
  - In the form of a read receipt the photo is at the top, at most a third of the screen high, and can be scrolled and opened.
  - "Name these" has an input with suggestions from `receipt.foods` for each line whose `ask` is `name`, and one "Save names" button that sends the filled ones. "Is this correct?" shows lines whose `ask` is `check`.
- [ ] **Step 4: Build and run `reading.spec.ts`, `money.spec.ts` and `screens.spec.ts`.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Fix and name read receipts on one screen"`

### Task 9: The container and the update steps

**Files:**
- Modify: `docker-compose.yml`, `.env.example`, `README.md`, `docs/design.md`

**Interfaces:**
- Consumes: `READER_URL`, `/api/reader`.

- [ ] **Step 1: Add the service `household-planner-ocr`.**
  - Image `ghcr.io/ggml-org/llama.cpp@sha256:9547102e04ebb17443c8251ee0dd7fddfe4ecfe5a770d8a8dfba6ad12abc84b0`, `init: true`, `restart: unless-stopped`, `mem_limit: 6g`, no ports.
  - A new network `reader` with only this container and the app on it. The app stays on `cloud` too.
  - A named volume `reader-models` at `/models`. It can always be downloaded again, so it is not part of the backup.
  - Its command is a short shell script. For each file that is not there: `curl` to a `.part` file from `https://huggingface.co/ggml-org/GLM-OCR-GGUF/resolve/65a42de1148dbed2297e922b5dbc7d9b70c36578/`, check it, then rename it. A wrong file is deleted and the script stops. SHA-256:
    - `GLM-OCR-Q8_0.gguf`: `45bc244a6446aff850521dc41f18bc8d7105ad5f0c2c8c28af04e7cc4f4d50b1`
    - `mmproj-GLM-OCR-Q8_0.gguf`: `9c4b58e33e316ed142eb5dcb41abec3844d3e6e5dc361ffb782c3fa9d175141f`
  - Then `exec /app/llama-server` with both files and `--host 0.0.0.0 --port 8080 -c 12288 -np 1 -t 8 --jinja --reasoning-budget 0 --sleep-idle-seconds 300`.
  - The app gets `READER_URL: ${READER_URL-http://household-planner-ocr:8080}` and no `depends_on`. An empty `READER_URL=` in `.env` turns reading off.
- [ ] **Step 2: Run it from this compose file**, under another project name, with a made `cloud` network and a temporary `DATA_FOLDER`. Use a drawn, made-up receipt. Write down what each shows:
  - The first start downloads both files and `/health` answers 200. A damaged `.part` file is refused.
  - `docker port household-planner-ocr` is empty, and a container on `cloud` cannot reach it.
  - With the network set to `internal`, a restart downloads nothing and the receipt is still read.
  - After 5 idle minutes `docker stats` is under 0.5 GB, and the next photo is read without help.
  - With the container stopped the app works, and the page says the reader is not running.
- [ ] **Step 3: Write the docs.** README: what the reader is, how to update an existing install (the changed compose file, `docker compose pull`, `docker compose up -d`, wait for 1.4 GB, how to check), how to turn it off. `docs/design.md`: the new tables, the queue, names, the pantry rule and the tax check. Nothing personal in either.
- [ ] **Step 4: Clean up the test containers, network and volume. Commit.** `git commit -m "Run the receipt reader next to the app"`

### Task 10: Real receipts, and everything together

**Files:**
- Create, outside the repo: `check-app-rules.ts` in the folder that `notes/receipt-test.md` names
- Modify: whatever rule a real receipt shows to be wrong, with a made-up case for it in Task 1's or Task 2's table

- [ ] **Step 1: Run `readPrinted` over `glm-answers.json`** and compare with `truth.json`. Expected: 68 of 68 prices, and 10 of 10 for tax, total and date.
- [ ] **Step 2: Run the name matching over the same answers and `plan.json`.** Expected: at least 21 of 29 right, and no wrong name that is clear.
- [ ] **Step 3: Send all 10 photos through the running app and container.** Expected: 10 right receipts. Note the time for each.
- [ ] **Step 4: Run everything.** `pnpm types`, `pnpm test`, `pnpm build && pnpm test:browser`, each to a log. Expected: exit status 0.
- [ ] **Step 5: Upgrade check.** On a copy of a database made by the `v1` tag with `pnpm demo`, run the new app. Every budget total, pantry count and receipt is the same before and after.
- [ ] **Step 6: Search the branch for anything personal or from a real receipt.** `git diff main --stat`, and the store names, dates and card endings in `truth.json` and `glm-answers.json` against `git diff main`.
- [ ] **Step 7: Review the branch with the `council` skill.** Fix real problems, check those fixes once, and stop.
