# Receipt reading design

**In short**

- [ ] Take one or more receipt photos in the app, then put the phone away
- [ ] A small local AI (GLM-OCR) on the household's own server copies the text
- [ ] Plain rules turn the text into items, tax and a total, and check that they agree
- [ ] Names come from the shopping list, then from names fixed before
- [ ] A person still confirms every receipt

Status: every part was agreed with the household on 2026-12-14. Lines marked *(call)* were decided by the writer and not discussed one by one.

## Why

Receipts reach the app today through ChatGPT, or by typing. The household wants this to work without ChatGPT, on their own server, for free. It is the first part of version 2. Moving the whole budget into the app comes later and needs its own design.

**It works when:** someone in a parked car photographs a few receipts in a row, with one hand and maybe weak signal, and finds drafts that are nearly right when they next look.

**It has failed if:** it invents a price, a date or a name; a wrong receipt looks fine; the app needs the reader to run; or the pantry fills with names like `OAT CRKR RND`.

**Not in this round:** the budget move, barcode lookups, receipts by email, one receipt over two photos, any AI for names.

## Limits

- Free, with no sign-ups. GLM-OCR is under the MIT licence, llama.cpp too.
- The server is an Intel i5-13400 with 32 GB of memory, about 22 GB free, and no graphics card. The desktop it was tested on is similar, but nothing has been timed on the server.
- The app is in daily use. Existing receipts, budgets and pantry counts must not change.
- Photos never leave the server. No real receipt, or text from one, goes into this repo. Tests use made-up receipts.
- Everything follows `docs/design.md`: one mutation runner, a household on every row, nothing hard-deleted.

## Approaches

Tested on 10 real receipts with 68 prices, on the processor only. The same rules were used for the first two rows.

| Approach | Fully right | Time each | Peak memory |
| --- | --- | --- | --- |
| **GLM-OCR copies the text, rules read it (picked)** | 10 of 10 | 39 s | 4.4 GB |
| A text reader (PaddleOCR) inside the app, rules read it | 7 of 10 | 3 s | 1.3 GB |
| The text reader with a small text model (0.8B to 4B) | 1 to 5 of 10 | 13 to 25 s | 3 to 9 GB |
| A general vision model answers in one step (4B to 9B) | 4 to 8 of 10 | 30 to 92 s | 7.5 to 13 GB |

- The text reader is faster and needs no container, but curled paper and print showing through from the back threw it off.
- General models left out discounts. One called the subtotal the total and left out the tax, so its wrong answer added up.
- For names, four kinds of matching were tried on 29 lines that were on the shopping list. Rules got 21 right with 1 wrong guess. The best model got 24 right with 4 wrong, and was far slower.
- The rules were written while looking at those same 10 receipts. Expect new ones to do somewhat worse.

## 1. Taking the photo

1. Receipts has a main button, "Add receipt photos". "Type in a receipt" stays as a smaller button.
2. It takes a photo or picks several. Each photo is its own receipt.
3. Nothing is typed.
4. Once the photos are sent, the app can be closed. The server reads one at a time, oldest first.
5. With no signal, the photos wait on the phone. They are sent the next time the app is open with a connection. Closing the app loses nothing. While they wait, the row says "Waiting for signal".
6. The same photo sent twice, after a lost answer, makes one receipt.

Photos that a connected agent or a person adds to an existing receipt work as they do now and are not read. *(call)*

## 2. While it reads

1. Each photo is a row under "To review" straight away, as "Reading…". Both phones see it.
2. When it is read, the row becomes a normal draft with its store, date and total.
3. Items, tax and total agree: it is ready to check and confirm, as today.
4. They do not agree: the row says by how much, such as "$3.09 still to add". It can be fixed with the photo in view, and cannot be confirmed until it adds up.
5. A store, date or total that cannot be read is left empty and marked. The person fills it in, in the form that exists today, with everything else already there. Nothing is made up.
6. A photo that cannot be read at all offers "Take it again" and "Type it in". The photo is kept.
7. No phone notifications. Home already counts receipts to review. Receipts that are still being read do not count until they need a person. *(call)*

A person can remove a photo that is waiting or being read. *(call)* A restart in the middle of a reading starts that photo again. A photo is tried three times before it counts as unreadable. The reader being off is not a try: the photo waits. *(call)*

## 3. Reading the text

The model gets the stored photo as it is: at most 2400 by 3600, with no cropping or straightening. In the tests that did better than a cropped one. The prompt is `OCR:` with temperature 0. The answer is plain text, one printed row per line.

A pure function in `packages/core/domain` turns that text into a receipt. It has to handle:

- A price on the line below its item, such as `1 @ $1.50 ea  1.50`, and sold by weight.
- One price for several items above it, such as `2 @ $1.75 ea  3.50`.
- A discount under an item, with or without a minus sign. The item's price is what was paid after it.
- A store that prints prices with the discount already off. Try both readings, and keep the one that adds up.
- Rows that are not items: departments, points, stamps, savings notes, return amounts, deposits that are zero.
- One or several tax rows, and a `TAX TOTAL` row that must not count twice.
- The taxed mark beside a price, for `isTaxed`, where the store prints one. If unsure, no line is marked, and the app already shares the tax over all of them.
- Count, weight and unit price, where printed.

**When it is ready.** Items minus discounts must equal the printed subtotal, where there is one. Subtotal plus tax must equal the total. The app checks only the total today, so a tax row read as an item would pass.

When the items fit the total but not the printed subtotal and tax, the receipt says "Check the tax and items" with the photo. It cannot be confirmed until a person edits it so that it fits, or taps "It's right". The printed subtotal is kept for this. *(call)*

**Dates.** `23/10/26` can be read more than one way. Take the real date closest to the day the photo was taken, and never one after it. Phones often store that day in the photo. Read it before the photo is saved, because saving removes it. Without it, use the day the photo was added on the phone.

**Store.** Match the printed name to a store the household has: the same name, or a printed name that holds every word of the household's name for it. If nothing matches, the store is marked, with the printed name already in the box. No store is added until a person saves it. What they pick is remembered for that printed name. *(call)*

**Filling in a gap.** When a person sets or corrects the store or the date, the trip, the pay period, the names and the starting budget are worked out again. Anything a person chose stays. A name given while the store is still empty is remembered once there is one. *(call)*

**What is kept.** Each line's printed text, and the store's printed name, date, subtotal, tax and total. The rest of the text, with card numbers and points, is dropped once it is read. *(call)*

Possible duplicates, the nearest trip, the pay period question and the usual card all work as they do for any draft.

## 4. Names

For each line, the first that fits:

1. A name the household has fixed for that printed text at that store. This exists today, as `product_alias`.
2. A clear match to an item on the trip's list.
3. A clear match to a food the app knows from lists, the pantry, dinners or earlier receipts.
4. A shaky match to either. It is filled in and asks "Is this correct?", as today.
5. None. The line is unnamed and shows its printed text.

The list was agreed as coming before fixed names. A fixed name goes first here because it is exact and a person chose it, and it then still finds its list item. *(call)*

Matching is by rules that know how receipts shorten words: dropped vowels, cut endings, joined brand letters such as `NN` for No Name. `CORN` must not become cornstarch. A wrong match costs more than a missing one, so when in doubt it is shaky or unnamed.

**"Name these".** Unnamed lines sit together in one group on the receipt, each with its printed text, price and a box to type in, with suggestions. All can be typed and saved in one go. The group stays on a confirmed receipt until it is empty.

**Remembering.** A name a person gives is remembered for that store and printed text, wherever they change it: in this group, in the item's sheet or in the edit form.

**Only groceries ask.** Lines in a budget other than groceries never ask for a name. A new receipt starts in the budget that the last confirmed receipt from that store used, if it used only one, and in groceries otherwise. *(call)*

**Confirming with names missing is allowed.** The money counts in the budget at once. A line that is unnamed, or still waiting on "Is this correct?", stays out of the pantry until it has a name. Naming it later adds it as if it had been named on the day. *(call)*

Today, a ticked item that is missing from a confirmed receipt adds nothing until someone answers a Check entry. While that receipt still has grocery lines that are unnamed or waiting on "Is this correct?", the missing item may be one of them. So the tick keeps counting and no Check entry appears until the last of them is settled. A shaky line's link to a list item does not count either, until someone says yes. A tick and a receipt still never count twice. *(call)*

**Only for receipts the app read.** The pantry rules, the starting budget and "Name these" apply only to them, so each receipt has to know where it came from. Typed receipts, ones from an agent, and everything already in the app work exactly as they do now. *(call)*

## 5. The server

1. One more container, `household-planner-ocr`, in the same compose file: the llama.cpp server image, processor only. What was tested, and is to be pinned: image `ghcr.io/ggml-org/llama.cpp@sha256:9547102e04ebb17443c8251ee0dd7fddfe4ecfe5a770d8a8dfba6ad12abc84b0` (build 13258), with `GLM-OCR-Q8_0.gguf` and `mmproj-GLM-OCR-Q8_0.gguf` from `ggml-org/GLM-OCR-GGUF` at `65a42de1148dbed2297e922b5dbc7d9b70c36578`, a context of 12288 and one photo at a time.
2. It downloads the two model files once, about 1.4 GB, pinned and checked. After that it needs no internet.
3. Only the app can reach it. It opens no port and is not on the `cloud` network that the tunnel uses.
4. It lets go of its memory when idle and loads again for the next photo. llama.cpp does this with `--sleep-idle-seconds`. Tested on the desktop: about 2.7 GB after a receipt, 0.2 GB when asleep, and it woke by itself with the same answer.
5. The model files do not go in `DATA_FOLDER`, so the server's backup does not carry 1.4 GB that can be downloaded again. *(call)*
6. If it is off, missing or broken, everything else works. Photos wait, and the page says the reader is not running.
7. Without its setting in `.env` or compose, the app shows no reading at all, so anyone can run the app without it. *(call)*
8. It uses at most 8 threads, so the server stays usable. *(call)*

The steps for the household to update are part of the work: what to change in the compose file, and how to check that it runs.

## 6. Checking it

- Unit tests for the rules, with made-up receipts covering each case in part 3, and for name matching, with the wrong matches that were seen.
- Service tests for the queue: restart, reader off, sent twice, removed while reading.
- Service tests for the pantry: unnamed, named later, ticked and unnamed.
- Browser tests with a stand-in for the reader: several photos, no signal, a receipt that does not add up, naming and confirming.
- The 10 real receipts run outside the repo, with the real model. They must still all be right. Where the photos, the answers and the trial rules are is in `notes/receipt-test.md`, which git ignores.
- The real container, started from the compose file: first download, reading with no internet, letting go of memory, and reading again.

## Left to the builder

Table and route names, how the queue is stored, the exact matching scores, and how the waiting photos are kept on the phone.
