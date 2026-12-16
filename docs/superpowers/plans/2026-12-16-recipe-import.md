# Recipe Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An "Import from link" box on the New Dinner, New Baking and New Sauce forms. It fills the form from a recipe page, or from pasted text when the page can't be read.

**Architecture:** Pure reading lives in `@planner/core/domain`: ingredient lines, the page's schema.org `Recipe` JSON-LD, and pasted text. The web server gets one route, `POST /api/import`. It fetches the page through a guarded fetch that only reaches public IPv4 addresses, reads it, saves the photo, and answers with the recipe. The form fills its own state from that answer. Pasted text is read in the browser with the same core code.

**Tech Stack:** TypeScript, Next.js route handlers, React, `undici` (new, for a fetch with a checked DNS lookup), `node:net` `BlockList`, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-recipe-import-design.md`

## Global Constraints

- The server fetches with `User-Agent: HouseholdPlanner/1.0` and no other disguise headers.
- Only `http:` and `https:`. IPv4 only. Public addresses only. Never the app's own host (`env.host`).
- 10 seconds and 5 MB, for the page and for the photo.
- Nothing saves until the person presses Save. The photo is the exception: it is saved at Import.
- Italian and French text stays as written. No translation.
- Test pages are small hand-written HTML. Never copies of real pages, and no live tests against real sites.
- The Notion import must read exactly as before. The existing `packages/cli/src/import.test.ts` must pass unchanged.
- Code style follows `~/.codex/AGENTS.md`: booleans start with `is`, and comments only explain a why or document an API.

## Review Focus

1. **Recipe data that isn't the top level.** WordPress sites put the `Recipe` inside `@graph`, and `@type` can be an array. It must still be found (Task 3).
2. **HTML entities and tags inside the data.** `&#39;`, `&amp;`, `&nbsp;`, `<a>` and `<strong>` must come out as plain text, never shown raw (Task 3).
3. **A redirect to a private address.** A public page that answers 302 to `http://192.168.1.10/` must be refused, not followed (Task 4).
4. **A site that answers but blocks.** 402, 403, 429, or a 200 page that says "Just a moment…" must give the "refused" reason and open the paste box, never "no recipe found" (Tasks 4 and 5).
5. **A page with no photo, or a photo that fails.** The import still fills the form. The photo stays empty (Task 5).

---

## File structure

- Create `packages/core/src/domain/ingredients.ts`: `parseQuantity`, `parseIngredient`, `parseSteps`, `listItems`, moved from the CLI (Task 1).
- Create `packages/core/src/domain/recipe-import.ts`: `ImportedRecipe`, `readIngredientLine`, `servingsOf`, `siteName`, `readRecipePage`, `readRecipeText` (Tasks 2 and 3).
- Create `packages/core/src/domain/recipe-import.test.ts`.
- Create `apps/web/src/server/public-fetch.ts` and `public-fetch.test.ts` (Task 4).
- Create `apps/web/src/app/api/import/route.ts` (Task 5).
- Modify `apps/web/src/server/env.ts`, `apps/web/src/server/body.ts`, `apps/web/src/screens/dinner-forms.tsx`, `apps/web/e2e/app.ts`, and `apps/web/e2e/dinners.spec.ts`.

---

### Task 1: Move the line-reading into core

**Files:**
- Create: `packages/core/src/domain/ingredients.ts`
- Modify: `packages/core/src/domain/index.ts`, `packages/cli/src/notion.ts:154-188`

**Interfaces:**
- Produces, from `@planner/core/domain`:
  - `parseQuantity(text: string): Amount & { rest: string }`
  - `parseIngredient(line: string): { food: string; amount: number | null; unit: string; isOptional: boolean; detail: string }`
  - `listItems(text: string): string[]`
  - `parseSteps(text: string): string[]`
  - They behave exactly as today, minus Notion's backslash unescaping (`plain`).

- [ ] **Step 1:** Move the four functions and `PREPARED` into `ingredients.ts`. Export it from `domain/index.ts`.
- [ ] **Step 2:** In `notion.ts`, keep the same exported names as thin wrappers that apply `plain` first: `parseIngredient = (line) => core.parseIngredient(plain(line))`, and `parseSteps = (text) => core.parseSteps(text).map(plain).filter(Boolean)`. `parseQuantity` and `listItems` are re-exported unchanged. `plain` stays private to `notion.ts`. Core's `parseSteps` still trims each step and drops empty ones.
- [ ] **Step 3:** Run `pnpm vitest run packages/cli/src/import.test.ts`. Expected: every test passes, unchanged.
- [ ] **Step 4:** Run `pnpm types`. Expected: no errors.
- [ ] **Step 5:** Commit: "Move ingredient line-reading into core".

### Task 2: Read one imported ingredient line

**Files:**
- Create: `packages/core/src/domain/recipe-import.ts`, `packages/core/src/domain/recipe-import.test.ts`
- Modify: `packages/core/src/domain/index.ts`

**Interfaces:**
- Consumes: `parseIngredient` (Task 1).
- Produces: `readIngredientLine(line: string): { food: string; amount: number | null; unit: string; isOptional: boolean; detail: string }`. It rewrites the line, then calls `parseIngredient`. Only the import uses it, which keeps Notion unchanged.

- [ ] **Step 1: Write the failing table test** `describe('readIngredientLine')` with `it.each`. Each row is `[line, expected]`, checked with `toMatchObject`:

```ts
['1 block extra firm tofu ((anywhere from 14-16 oz. is fine))', { amount: 1, unit: '', food: 'block extra firm tofu', detail: 'anywhere from 14-16 oz. is fine' }],
['1 cup aged basmati rice ((read notes))', { amount: 1, unit: 'cup', food: 'aged basmati rice', detail: '' }],
['1 lb Tejocotes* (SEE NOTES)', { amount: 1, unit: 'lb', food: 'Tejocotes', detail: '' }],
['10 oz Chinese eggplant ((about 2 small eggplant) , chopped to bite-size pieces (*Footnote 1))', { amount: 10, unit: 'oz', food: 'Chinese eggplant' }],
['2 cups water ((Note 2))', { amount: 2, unit: 'cup', food: 'water', detail: '' }],
['1.6 - 2.2kg / 3.2 - 4.4lb  lamb shoulder (, bone-in (Note 1))', { amount: 1.6, unit: 'kg', food: 'lamb shoulder', detail: 'bone-in' }],
['2–3 carrots', { amount: 2, unit: '', food: 'carrots' }],
['2 to 3 cloves garlic', { amount: 2, unit: 'clove', food: 'garlic' }],
['Patate 350 g', { amount: 350, unit: 'g', food: 'Patate' }],
['Aceto di vino bianco q.b.', { amount: null, unit: '', food: 'Aceto di vino bianco' }],
['200 g de lardons', { amount: 200, unit: 'g', food: 'lardons' }],
['1,2 kg de bœuf (type paleron, coupé en morceaux de 4 cm)', { amount: 1.2, unit: 'kg', food: 'bœuf', detail: 'type paleron, coupé en morceaux de 4 cm' }],
['1,500 g flour', { amount: 1500, unit: 'g', food: 'flour' }],
['2 gousses d’ail (entières et aplaties)', { amount: 2, unit: 'clove', food: 'ail' }],
['2 c. à soupe d\'huile d\'olive', { amount: 2, unit: 'tbsp', food: 'huile d\'olive' }],
['1 cucchiaino di sale', { amount: 1, unit: 'tsp', food: 'sale' }],
['3 spicchi di aglio', { amount: 3, unit: 'clove', food: 'aglio' }],
['2 eggs', { amount: 2, unit: '', food: 'eggs' }],
```

- [ ] **Step 2:** Run `pnpm vitest run packages/core/src/domain/recipe-import.test.ts`. Expected: FAIL, because `readIngredientLine` is not defined.
- [ ] **Step 3: Implement `readIngredientLine`** as a short list of rewrites before `parseIngredient`, in this order:
  1. Note markers: drop `*`, `(see notes)`, `(read notes)`, `(note N)` and `(*footnote N)`, case-insensitive.
  2. Doubled brackets `((x))` become `(x)`. An empty `()` or `(, x)` is cleaned to `(x)` or removed.
  3. Decimal comma: `(\d),(\d{1,2})(?!\d)` becomes `$1.$2`. Thousands commas: `(\d),(\d{3})(?!\d)` becomes `$1$2`.
  4. A leading range `N (-|–|—|to|or) N` keeps the first N. A following `/ N[ - N]unit` alternate measure is dropped.
  5. Amount at the end: when the line has no leading number and ends in `N unit` or `N`, move it to the front.
  6. `q.b.` is dropped.
  7. Spoon and clove words, with plurals, become `tbsp`, `tsp` or `clove`: `c. à soupe`, `cuillère(s) à soupe`, `cucchiaio`/`cucchiai`, `c. à café`, `cuillère(s) à café`, `cucchiaino`/`cucchiaini`, `gousse(s)`, `spicchio`/`spicchi`.
  8. After a unit, a leading `de `, `d'`, `d’` or `di ` is dropped.
- [ ] **Step 4:** Run the test again. Expected: PASS.
- [ ] **Step 5:** Commit: "Read imported ingredient lines, including Italian and French".

### Task 3: Read a recipe page and pasted text

**Files:**
- Modify: `packages/core/src/domain/recipe-import.ts`, `recipe-import.test.ts`

**Interfaces:**
- Consumes: `readIngredientLine` (Task 2), `parseSteps` and `listItems` (Task 1), `NUMBER_PATTERN` and `parseNumber` (`amounts.ts`).
- Produces:

```ts
export interface ImportedRecipe {
  name: string
  servings: number | null
  ingredients: { food: string; amount: number | null; unit: string; isOptional: boolean }[]
  steps: string[]
  /** One "food: detail" line for each ingredient with extra words. */
  note: string
  source: string
  imageUrl: string | null
}
export function servingsOf(recipeYield: unknown): number | null
export function siteName(url: URL): string                       // host without a leading "www."
export function readRecipePage(html: string, pageUrl: URL): ImportedRecipe | null
export function readRecipeText(text: string): ImportedRecipe      // source '' and imageUrl null
```

- [ ] **Step 1: Write the failing tests.** Use small inline HTML strings built with a helper `page(jsonLd: unknown, head = '')`, which wraps the JSON-LD in `<script type="application/ld+json">`.
  - `servingsOf`, as a table: `8 → 8`, `'12 servings' → 12`, `['8', '8 servings'] → 8`, `['2', '2 to 4'] → 2`, `'' → null`, `undefined → null`, `'0' → null`, `'200' → null`. Servings must be between 0.5 and 50 to match the `servings` input.
  - Finds the recipe, as a table over three wrappings of the same `Recipe`: top level, inside an array, and inside `{ '@graph': [{ '@type': 'WebPage' }, { '@type': ['Recipe', 'NewsArticle'], ... }] }`. Each gives `name: 'Chow Mein'`.
  - Grouped steps: `recipeInstructions: [{ '@type': 'HowToSection', name: 'For the sauce', itemListElement: [{ '@type': 'HowToStep', text: 'Whisk.' }, { '@type': 'HowToStep', text: 'Set aside.' }] }, { '@type': 'HowToStep', text: 'Fry.' }]` reads as `['For the sauce: Whisk.', 'Set aside.', 'Fry.']`.
  - Plain-string steps: `recipeInstructions: ['Boil.', 'Drain.']` reads as `['Boil.', 'Drain.']`.
  - Entities and tags: name `'Mom&#39;s &amp; Dad&#8217;s'` reads as `"Mom's & Dad’s"`. A step `'Add <strong>2 cups</strong>&nbsp;water.'` reads as `'Add 2 cups water.'`.
  - Image, as a table: `'https://x/a.jpg'`, `['https://x/a.jpg', 'https://x/b.jpg']`, `{ '@type': 'ImageObject', url: 'https://x/a.jpg' }` and `[{ url: 'https://x/a.jpg' }]` all give `'https://x/a.jpg'`. A relative `'/a.jpg'` resolves against `pageUrl`.
  - Note: ingredients `['1 onion (diced)', '2 cups water']` give `note: 'onion: diced'`.
  - Source: `publisher: { name: 'RecipeTin Eats' }` gives `'RecipeTin Eats'`. With no publisher, `<meta property="og:site_name" content="The Woks of Life">` gives that. With neither, `https://www.budgetbytes.com/x` gives `'budgetbytes.com'`.
  - `readRecipePage('<html>no data</html>', url)` gives `null`. A `<script type="application/ld+json">` holding broken JSON is skipped, not thrown.
  - `readRecipeText` with headings: `'Garlic pasta\n\nIngredients\n- 200 g spaghetti\n- 4 cloves garlic\n\nMethod\n1. Boil the spaghetti.\n2. Fry the garlic.'` gives `name: 'Garlic pasta'`, 2 ingredients (200 g spaghetti, 4 clove garlic) and steps `['Boil the spaghetti.', 'Fry the garlic.']`.
  - `readRecipeText` without headings: `'200 g spaghetti\n4 cloves garlic\nBoil the spaghetti.'` gives `name: ''`, 2 ingredients and 1 step.
  - `readRecipeText` skips group lines ending in `:` inside the ingredients, such as `'For the sauce:'`.
- [ ] **Step 2:** Run the test file. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - Find `<script[^>]*type=["']?application/ld\+json[^>]*>([\s\S]*?)</script>` blocks with a regex, then `JSON.parse` each, skipping failures.
  - Walk arrays and `@graph` to the first object whose `@type` is or includes `Recipe`.
  - One `plainText(html: string): string` helper strips tags and decodes `&amp; &lt; &gt; &quot; &#39; &apos; &nbsp; &#N; &#xH;`, then collapses whitespace. Apply it to every string read from the page.
  - Headings for pasted text are a whole line matching `/^ingredients?:?$/i` or `/^(method|instructions|directions|steps|preparation):?$/i`. Bullets `-`, `*`, `•`, `▢` and `□` are stripped from ingredient lines.
  - Ingredients with an empty `food` are dropped.
- [ ] **Step 4:** Run the test file. Expected: PASS. Then run `pnpm types`. Expected: no errors.
- [ ] **Step 5:** Commit: "Read recipes from a page's recipe data and from pasted text".

### Task 4: Guarded fetch of public pages

**Files:**
- Create: `apps/web/src/server/public-fetch.ts`, `apps/web/src/server/public-fetch.test.ts`
- Modify: `apps/web/package.json` (add `undici`, the latest version that context7 or npm shows; Node 24 is in use), `apps/web/src/server/body.ts`, `apps/web/src/server/env.ts`

**Interfaces:**
- Produces:

```ts
export type FetchProblem = 'not-allowed' | 'refused' | 'unreachable' | 'too-big'
export class PublicFetchError extends Error { constructor(readonly problem: FetchProblem, message: string) }
export function isPublicAddress(ipv4: string): boolean
/** Follows up to 5 redirects, checking each one. `extraHosts` are "host:port" pairs allowed even though they are private, only for tests. */
export async function fetchPublic(url: string, options: { mostBytes: number; ownHost: string; extraHosts?: string[] }): Promise<{ url: URL; status: number; contentType: string; body: Buffer }>
```

- `body.ts`: `readBody` takes `{ body: ReadableStream<Uint8Array> | null }`, so it accepts a `Request` or a `Response`. Existing callers don't change.
- `env.ts`: `get importPrivateHosts(): string[]` comes from `IMPORT_PRIVATE_HOSTS`, comma-separated and lower-cased. Document it as "Only for tests: hosts the recipe import may fetch although they are not public."

- [ ] **Step 1: Write the failing tests.**
  - `isPublicAddress`, as a table: `93.184.216.34 → true`, `8.8.8.8 → true`. False for `10.0.0.1`, `172.16.0.1`, `172.31.255.255`, `192.168.1.10`, `127.0.0.1`, `169.254.169.254`, `100.64.0.1`, `0.0.0.0`, `224.0.0.1`, `255.255.255.255` and `198.18.0.1`.
  - `fetchPublic` refuses, with problem `'not-allowed'`, as a table: `'ftp://example.com/'`, `'file:///etc/passwd'`, `'http://127.0.0.1:9/'`, `'http://[::1]/'`, `'http://localhost/'`, and `'https://planner.example/'` with `ownHost: 'planner.example'`.
  - A redirect to a private address is refused. Start a local `node:http` server A on 127.0.0.1 that answers 302 to `http://127.0.0.2:<port of A>/`. Call `fetchPublic(A, { extraHosts: ['127.0.0.1:<portA>'], ... })`. Expected: `PublicFetchError` with `'not-allowed'`.
  - Too big: server A sends 6 MB with `mostBytes: 5_000_000`. Expected: `'too-big'`.
  - Blocked: server A answers 403, then 402, then 429, then a 200 whose body contains `<title>Just a moment...</title>`. Expected for each: `'refused'`.
  - The request carries `user-agent: HouseholdPlanner/1.0`: server A records the header.
- [ ] **Step 2:** Run `pnpm vitest run apps/web/src/server/public-fetch.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `BlockList` from `node:net` holds `0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24, 192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/4, 240.0.0.0/4`.
  - Use an undici `Agent` with `connect: { lookup }`. The `lookup` calls `dns.lookup(host, { family: 4, all: true })` and fails the connection when any address is not public, unless `host:port` is in `extraHosts`. Honour `options.all` in the callback shape.
  - A host that is an IP literal skips `lookup`, so check it before connecting. Any IPv6 literal is `'not-allowed'`. So is a hostname equal to `ownHost` or `localhost`.
  - Use undici `fetch` with `dispatcher`, `redirect: 'manual'`, `AbortSignal.timeout(10_000)` and `headers: { 'user-agent': 'HouseholdPlanner/1.0', accept: 'text/html,application/xhtml+xml,image/*;q=0.9,*/*;q=0.8' }`. Check every `location` again.
  - Map failures: refused statuses, or a 200 with a challenge title, give `'refused'`. Other non-2xx, DNS or connection errors, and the timeout give `'unreachable'`. The body is read with `readBody` at `mostBytes`, and its `RuleError` becomes `'too-big'`.
- [ ] **Step 4:** Run the test. Expected: PASS. Then run `pnpm types`.
- [ ] **Step 5:** Commit: "Fetch public pages only, within limits".

### Task 5: The import route and the form

**Files:**
- Create: `apps/web/src/app/api/import/route.ts`
- Modify: `apps/web/src/screens/dinner-forms.tsx` (`RecipeForm`), `apps/web/e2e/app.ts`, `apps/web/e2e/dinners.spec.ts`

**Interfaces:**
- Consumes: `fetchPublic` and `PublicFetchError` (Task 4); `readRecipePage`, `readRecipeText`, `siteName` and `ImportedRecipe` (Task 3); `savePhoto` (`apps/web/src/server/photos.ts`); `post` and `ApiError` (`apps/web/src/client/api.ts`).
- Produces: `POST /api/import` with body `{ url: string }`.
  - It answers `{ recipe: Omit<ImportedRecipe, 'imageUrl'>, photoId: string | null, saved: { id: string; name: string } | null }`.
  - On failure it answers `problem(422, code, message)` with one of these codes and messages:
    - `refused`: "That site turned the app away."
    - `no-recipe`: "There’s no recipe on that page the app can read."
    - `unreachable`: "That page couldn’t be reached."
    - `not-allowed`: "The app can’t open that address."
    - `too-big`: "That page is too big to read."

- [ ] **Step 1: Write the failing e2e tests** in `dinners.spec.ts`. Add a `pages` fixture in `app.ts`: a `node:http` server on 127.0.0.1 serving a map of path to `{ status, type, body }`, with an `importApp` fixture that starts `App` with `IMPORT_PRIVATE_HOSTS` set to that server's `127.0.0.1:port`, the same way `readerUrl` is passed.
  - `test('a recipe link fills the new dinner form')`
    - `/chow-mein` serves a `Recipe` with name "Chow mein", yield `['4', '4 servings']`, ingredients `['18 oz thick chow mein noodles', '1 onion (sliced)']`, one `HowToStep` "Boil 18 oz noodles.", publisher "Made With Lau", and an image `/photo.jpg` (a JPEG made with `sharp`).
    - Open New Dinner, fill "Import from link" with the page's URL, and press Import.
    - Expect Name "Chow mein", Servings "4", an ingredient "chow mein noodles" with amount "18 oz", a step "Boil 18 oz noodles.", From "Made With Lau", the Link field holding the URL, a Note box containing "onion: sliced", and the photo shown.
    - Pick Type, press Save, and expect the saved dinner (via `app.read`) to have 2 ingredients and its step linked (`{i:`).
  - `test('a site that refuses the app opens the paste box')`
    - `/blocked` answers 403.
    - Import shows "That site turned the app away." and a "Paste the recipe text" box.
    - Paste `'Toast\n\nIngredients\n2 slices bread\n\nMethod\nToast the bread.'` and press "Fill in".
    - Expect Name "Toast", one ingredient "bread" with amount "2 slices", and the Link field still holding the URL.
  - `test('a link that is already saved says so')`
    - Add a dinner with that `sourceUrl` through `app.run`. Import shows "Already saved as Chow mein." with a link to `/dinner?id=…`.
- [ ] **Step 2:** Run `pnpm build && pnpm --filter @planner/web test:browser -- dinners.spec.ts`, with output to a log. Expected: the 3 new tests FAIL.
- [ ] **Step 3: Implement the route.**
  - Use `isFromApp`, `whoIs` and `respond`, the same as `api/photos/route.ts`. Read `{ url }` with `readJson`. A missing or unparseable `url` gives `not-allowed`.
  - Fetch the page with `fetchPublic(url, { mostBytes: 5_000_000, ownHost: env.host, extraHosts: env.importPrivateHosts })`, then `readRecipePage`. `null` gives `no-recipe`.
  - When `imageUrl` is set, fetch it the same way and save it with `savePhoto(actor, randomUUID(), 'dinner', body)`. Any failure there leaves `photoId: null`.
  - `saved` is the first `schema.dinner` row with the same `householdId` and `sourceUrl`, where `removedAt` is null.
- [ ] **Step 4: Implement the form.**
  - At the top of `RecipeForm`'s first column, add `Field label="Import from link"` with an `Input type="url"` and a `Button` "Import". Busy while waiting.
  - Disable it with the hint "Needs a connection" when `navigator.onLine` is false. Track it with `online` and `offline` events in a small `useIsOnline()` hook in the same file.
  - On success, fill everything in. Ingredient rows are `{ key: newKey(), amount: formatAmount(i), food: i.food, isOptional: i.isOptional, exact: { text: formatAmount(i), amount: i.amount, unit: i.unit } }`. Step rows are `{ key: newKey(), typed: text, minutes: '' }`. Servings is filled only when it isn't null. `sourceUrl` is set to the URL that was typed.
  - A new `note` state shows a `TextArea` labelled "Note" only when it isn't empty, and is sent as `note` in all three add changes.
  - When `saved` is set, show "Already saved as {name}." with a link to `/dinner?id={id}`.
  - On an `ApiError`, show its message plus " Paste the recipe text instead." Then show a `TextArea` labelled "Paste the recipe text" and a "Fill in" button that fills the form from `readRecipeText(text)`. Source is `siteName(new URL(url))` when the URL parses.
  - On a `NoSignalError`, show its message and nothing else.
  - Typing by hand still works when the import box is never used.
- [ ] **Step 5:** Rebuild and run the e2e file. Expected: PASS. Then run `pnpm types` and `pnpm vitest run packages/core apps/web/src/server`. Expected: PASS.
- [ ] **Step 6:** Commit: "Import a recipe from a link on the new recipe forms".

### Task 6: Check it against the real sites, once, by hand

**Files:** none committed.

- [ ] **Step 1:** In the scratchpad, write a script that runs the built route's logic (`fetchPublic` and `readRecipePage`) on one recipe URL from each of the 18 sites in the spec's Findings table. Print the name, servings, the ingredient count, the step count, whether there's an image, and the first 3 ingredients as read.
- [ ] **Step 2:** Expected: 16 sites give a recipe. Serious Eats gives `refused` and Kenji's Patreon gives `no-recipe`. Fix any reading bug the output shows with a new table row in the Task 2 or Task 3 tests, never a saved page.
- [ ] **Step 3:** Commit any fixes: "Fix recipe import on real pages".
