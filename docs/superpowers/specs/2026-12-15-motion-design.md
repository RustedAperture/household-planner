# Motion

- [ ] Every change on screen moves, so it is clear what just happened.
- [ ] All of it uses the `motion` library, short and calm, and none of it runs with Reduce Motion on.

## Why

Nothing in the app moves. Tabs jump, sheets vanish, rows pop in and out, and the money bars snap to new values. Motion shows where something went and what changed.

## Approaches

1. **`motion` for every animation (chosen).** One widely used tool, used the same way everywhere.
2. Tailwind animation classes (the shadcn way) for simple things, and motion only for lists. Smaller, but two ways of doing one job.
3. React 19.3's built-in `ViewTransition`. Adds no code, but ticks on the shopping list are not React transitions, so it cannot animate those rows.

## Design

Tabs and nav
- The highlight slides to the new choice: Plan/Food/Pantry, Shopping/Receipts, the budget views, Food's areas, every `Segments` control, pantry stock levels, and the nav pill (in the side band and on desktop). The bottom bar has no pill, so it stays as it is.

Things that come and go
- Sheets slide down and the backdrop fades when they close, not only when they open.
- The toast slides up into view and drops away when it leaves.

Small controls
- Checkbox tick: the box fills and the check pops.
- Switch: the knob slides.
- Money and progress bars grow or shrink to the new amount.
- Folding groups (shopping stores, Skipped, pantry groups, budget categories) open and close in height, and the chevron turns.

Home
- The ring moves to the picked day, and the dinner card fades to the new day.
- ‹ › slides the 14 days left or right, in the direction moved.

Lists
- Shopping rows slide in when added and close up when skipped, ticked into another group, or removed. Rows below glide to their new place.
- Removed receipt lines close up.
- Receipt photos fade between "Sending…", "Reading…" and the result, and leave smoothly when read.

## Constraints

- Short: 120 to 220 ms, with one easing curve used everywhere. The highlight that moves between tabs may take up to 280 ms.
- Nothing animates when a screen first opens. Only changes animate.
- Reduce Motion on: nothing slides or resizes. At most, things fade.
- Screens do not slide on every navigation, because it feels slow on a phone you tap all day.
- Changes from the other phone still wait for a quiet moment as they do now. They then animate like your own.
- Drag to reorder and swipe rows keep their own movement as they are.

## Left to the builder

Exact curves and distances within those limits, and which motion features each spot uses.
