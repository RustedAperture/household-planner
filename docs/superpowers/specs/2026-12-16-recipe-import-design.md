# Recipe import

- [ ] "Import from link" at the top of the New Dinner, New Baking and New Sauce forms
- [ ] The server reads the page's recipe data and fills the form. Nothing saves on its own
- [ ] When the link fails, a paste box reads copied recipe text instead
- [ ] Italian and French recipes keep their language, and their amounts still scale
- [ ] The server only fetches public http/https addresses, within time and size limits

## Why

The household finds recipes on their phones and laptops, on about 18 favourite sites, and types each one into the app by hand. Importing from the link takes out the typing. The add form stays the place where a recipe is checked and finished.

## Goals

- Paste a recipe link and get the add form filled in: name, servings, ingredients, steps, photo, source and link.
- Work for the household's sites (list below). In testing, 14 of the 18 import from a link.
- When a link fails, paste the recipe's text and get the same filled-in form.
- Typing a recipe in by hand still works exactly as it does today.

## Non-goals

- No translation. Italian and French recipes stay in their own language. LibreTranslate on the Unraid box could do it later, but it is not part of this.
- No notes, tags, categories, step times or ratings from the page.
- No unit conversion. Units stay as the page writes them.
- No bookmarklet or share-sheet target.
- No import through the MCP server. Claude can already add a dinner from a link with `add_dinner`.

## Anti-goals

- Nothing saves without the person pressing Save on the form.
- The server must never fetch an address inside the home network.
- No pretending to be a browser. The app fetches as itself (see Findings).
- No live tests against the real sites, and no saved copies of their pages in the repo, because the repo is going public.

## Findings (tested 2026-12-15 from the home connection)

| Site | Link import | Notes |
|---|---|---|
| The Woks of Life, Spend With Pennies, Natasha's Kitchen, Omnivore's Cookbook, Bon Appétit, Swasthi's (indianhealthyrecipes.com), RecipeTin Eats, Made With Lau | works | Standard recipe data in the page |
| Just One Cookbook, Mexico in My Kitchen | fails | Found while building (2026-12-16): Cloudflare answers 403 to every request from Node, whatever the headers. They worked from curl with a browser user agent, so they check the connection itself |
| GialloZafferano, La Cuisine de Géraldine | works | Italian and French |
| Red House Spice, Hey Grill Hey, Sally's Baking Addiction, Budget Bytes | works from Node | Behind Cloudflare. A plain request from Node gets the page. A Chrome user agent from Node gets the "Just a moment…" challenge, because the connection does not match the browser it claims to be |
| Serious Eats | fails | Answers 402 to every request from Node, whatever the user agent |
| J. Kenji López-Alt | fails | New recipes are Patreon posts behind a login, with no recipe data. His Serious Eats recipes fall under Serious Eats |

What the recipe data looks like across these sites:

- A `<script type="application/ld+json">` block holds a schema.org `Recipe`. It can be the top level, inside an array, or inside an `@graph`, and its `@type` can be a string or an array.
- `recipeYield` is a number, a string, or an array such as `["8", "8 servings"]` or `["2", "2 to 4"]`.
- `recipeInstructions` is a list of `HowToStep`, a list of `HowToSection` (each with a `name` and an `itemListElement` of steps), a mix of both, or a list of plain strings (GialloZafferano).
- `recipeIngredient` is a list of strings, with HTML entities, doubled brackets such as `((read notes))`, and note markers such as `*SEE NOTES` or `(Note 1)`.
- `image` is a URL, a list of URLs, or an `ImageObject` (or a list of them).

## Approaches

1. **Link box with a paste fallback** (chosen). The server fetches the link. If that fails, the person pastes the recipe text and it is read line by line. If they skip both, they type it in. This is the smallest build and covers every site.
2. **Link box plus a "Send to Planner" bookmark.** The bookmark reads the open page in the person's own browser, which gets past any blocking. It costs a bookmark set up on every device, and since the Node test showed the Cloudflare sites work, it would only help Serious Eats.
3. **Bookmark only.** The server never fetches anything, so there is no safety work. But every import needs the bookmark, which is awkward on phones.

The owner picked 1. They asked to try disguising the request first. That showed the plain Node request was enough for the Cloudflare sites.

## Design

### The form

- An "Import from link" box sits at the top of the New Dinner, New Baking and New Sauce forms (`RecipeForm` in `apps/web/src/screens/dinner-forms.tsx`). It is not on the edit form.
- Paste a link and press Import. The form fills in: name, servings (dinners only), ingredients, steps, photo, source and link.
- The person checks it, sets Type and tags, and presses Save as usual.
- When the link fails, a short reason shows and a "Paste the recipe text" box opens in its place. The link stays in the Link field.
- Skipping both leaves the form empty for typing, as today.
- If a dinner, baking recipe or sauce already has that link, a line says so and links to it. Import still works.
- Offline, Import is greyed out with "Needs a connection". The paste box still works, because it runs in the browser.
- Source is the site's own name from the page (`publisher.name`, or the `og:site_name` meta tag), else the host without `www.`.

### Reading a page

- Name, servings, ingredients, steps and the first image.
- Servings is the first number in `recipeYield`: "8 servings" is 8, "2 to 4" is 2.
- Grouped steps become one list in page order. Each group's name starts its first step, for example "For the sauce: Whisk the soy sauce…".
- Grouped ingredients become one list without the group names.
- Note markers are dropped: `(Note 1)`, `((read notes))`, `*SEE NOTES`, `(*Footnote 1)` and the like. Doubled brackets become single ones.
- A range such as "1.6 - 2.2kg / 3.2 - 4.4lb lamb shoulder" takes the first number and its unit.
- After the ingredients are read, the steps get their amounts linked with `linkStep`, exactly as typed recipes do. This is how amounts in steps scale.
- The photo is downloaded and saved with `savePhoto` as a dinner photo when Import runs, the same as picking a photo on the form. The form shows it in its photo field. An import that is never saved leaves a spare photo, just as an abandoned upload does today. *(My call, from the builder check.)*
- Ingredient details that `parseIngredient` puts in `detail`, such as "finely chopped" or "or stock", go into the recipe's note as `food: detail` lines, as the Notion import does (`packages/cli/src/import.ts`). The food name stays clean so the shopping list still merges it. The new-recipe form shows a Note box only when an import filled one, and saves it as `note`, which all three add changes already accept. *(My call.)*

### Reading pasted text

- An "Ingredients" heading and a "Method", "Instructions", "Directions" or "Steps" heading split the text into two lists.
- With no headings, lines that start with an amount are ingredients and the other lines are steps.
- The first line is the name when it is not an ingredient or a heading. Otherwise the name stays empty.
- Stray page text that gets pasted in becomes extra steps for the person to delete. There is no filtering.
- It uses the same line-reading as the Notion import. `parseQuantity`, `parseIngredient` and `parseSteps` move from `packages/cli/src/notion.ts` into `packages/core/src/domain` so the web app can use them. The CLI imports them from there.

### Italian and French

- Words stay as written.
- An amount after the food is read: "Patate 350 g" is 350 g of patate.
- "q.b." means no amount, like salt to taste.
- "de" or "d'" after a unit is dropped: "200 g de lardons" is 200 g of lardons.
- A decimal comma is read only before one or two digits: "1,2 kg" is 1.2 kg, while "1,500 g" stays 1500 g.
- These rules apply to every line, with no language setting. Each one only matches text an English line never has, so the Notion import reads its recipes as before. *(My call.)*
- "gousse" and "spicchio" (with their plurals) are our existing clove unit: "2 gousses d'ail" is 2 cloves of ail. No new units are added. *(My call.)*
- Spoon words map to ours: "c. à soupe", "cuillère à soupe" and "cucchiaio" are tbsp, and "c. à café", "cuillère à café" and "cucchiaino" are tsp, with their plurals. Any other unit word stays as text in the food name.
- Only Italian and French.
- The shopping list shows foods as written, so "patate" does not merge with "potatoes" until someone renames it.

### The server

- A signed-in route, `POST /api/import`, takes `{ url }` and answers with the filled-in recipe, or a reason it failed. It follows the existing routes (`isFromApp`, `whoIs`, `respond`).
- It fetches with `User-Agent: HouseholdPlanner/1.0` and no other disguise.
- Only `http` and `https` URLs, fetched over IPv4 only. Home devices can have public IPv6 addresses that would pass a "public" check, and IPv4-only rules them out. *(My call.)*
- It refuses the app's own host (`APP_URL`), because the router can loop a request to the home's public address back inside. *(My call.)*
- It looks up the host and refuses private, loopback, link-local and other non-public addresses. The check repeats for every redirect, and the fetch connects to the address that was checked, so a DNS answer cannot change between the check and the fetch.
- It gives up after 10 seconds or 5 MB, for the page and for the photo.
- Reasons it gives: the site refused (401, 402, 403, 429 or a challenge page), no recipe found on the page, the page could not be reached, or the address is not allowed.
- Nothing about the page is stored except the photo (see Reading a page).

## Testing

- Unit tests for the line-reading: English, Italian and French lines, ranges, note markers and decimal commas. Write them as table tests.
- Unit tests for the recipe data: the shapes of yields, the shapes of steps (including grouped steps), finding the recipe in `@graph` and in arrays, and images.
- Unit tests for the address check: private, loopback and link-local addresses, a redirect to a private address, and non-http schemes.
- One browser test: import fills the form from a fake page served by the test itself.
- Test pages are small hand-written pages in the shape of each site's data, never copies of real pages.

## Left to the builder

- How the fetch pins to the checked address (an undici `Agent` with a custom `lookup` or something similar), and the full list of refused address ranges.
- Where the import code lives in `core`, and the route's exact response shape.
- The import box's layout and wording, within the existing form's style.
- How to find the page's recipe data without adding an HTML parsing library, if a regex over the `ld+json` blocks is enough.
