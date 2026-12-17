# Long-prep alerts design

**At a glance**
- [ ] A recipe can need prep ahead: overnight, or a number of hours over 1.
- [ ] The recipe form suggests it from the steps; the owner keeps, changes or clears it.
- [ ] The household sets a dinner time (6:00 pm until changed).
- [ ] Phone notifications, sent by the app's own server as web push: 8 pm the night before for overnight; dinner time minus the hours for the rest.
- [ ] Each person turns notifications on per phone in Settings, with "Send a test".
- [ ] Existing recipes are checked once when this ships.

## Why

The owner asked for "an overnight marinade alert and/or greater than 1 hour alert". A dinner that needs marinating overnight, or chilling or resting for hours, is easy to forget until it is too late to cook it. The alert has to reach a phone at the moment the prep must start, so it is a real notification, not a note inside the app.

## Goals

- A phone notification in time to start any prep that takes more than 1 hour.
- Few false alarms: the app only alerts for recipes the owner has confirmed need it.
- No stale alerts: a dinner moved, swapped, cooked or taken off the plan sends nothing.

## Non-goals

- Alerts inside the app (a banner or a day-card warning). The owner chose phone notifications. A small tag on the recipe is the only in-app sign.
- Other notifications (shopping, budget, receipts). Only prep alerts.
- Choosing the 8 pm time, or per-person dinner times.
- Prep of 1 hour or less.

## Anti-goals

- An alert for a dinner that is no longer planned that day, or whose recipe comes from a batch already at home.
- The same alert twice, including across a server restart.
- An alert in the middle of the night because the server was down at the right time.
- Push keys, subscriptions or household records in the repo.

## Approaches

- **A: Web push from the app's own server (chosen).** The server already runs all the time and has a start-up hook (`apps/web/src/instrumentation.ts`, like `server/reading-loop.ts`), so it can check every minute what is due and push to each signed-up phone. The service worker (`apps/web/src/app/sw.ts`, Serwist) shows it. Adds one library for push encryption. iPhone needs iOS 16.4 or later and the app added to the Home Screen.
- **B: A calendar feed** with events and alarms, added to iPhone Calendar. No sign-up, but iPhone refreshes subscribed calendars slowly, so a dinner planned or swapped late can alert wrongly or not at all.
- **C: A notification app** (ntfy or Pushover). Reliable and simple on the server, but every phone needs another app, and ntfy's public server sees the text unless self-hosted.

The owner picked A.

## What the owner decided

### Which recipes need prep

- A recipe has an optional **prep ahead**: none, overnight, or a number of hours greater than 1.
- It belongs to the recipe, so every dinner using that recipe gets the alert.
- The app reads the steps to suggest it ("marinate overnight", "the night before", "chill at least 4 hours", "rest 2 hours"). The owner keeps, changes or clears the suggestion. A step timer over 60 minutes counts as hours too.
- Existing recipes are checked once when this ships, and marked where the steps say so. The owner can clear any.
- A recipe that needs prep shows a small tag on its page and on the dinner's tab for it: "Overnight" or "4 h ahead".

### When the alert comes

- The household has a **dinner time**, set in Settings; 6:00 pm until someone changes it. It uses the household's time zone.
- Overnight: a notification at 8:00 pm the evening before the dinner's day, such as "Marinate the chicken tonight for tomorrow's Tacos".
- Hours: a notification at dinner time minus the hours, such as 4 hours before 6:00 pm at 2:00 pm: "Start the chicken now for Tacos at 6:00".
- The server checks the plan at send time: only a dinner still planned for that day, not cooked, whose recipe (after any day swap) still needs the prep, and that does not come from a batch at home.
- If the alert time has already passed when the dinner gets planned, nothing is sent (beyond the 1-hour grace under My calls).
- Tapping the notification opens that day's dinner.

### Who gets it

- Each person turns notifications on for their own phone in Settings. It is off until they do, and a person can turn it off again.
- Every phone of every person who turned it on gets the alert.
- Settings has "Send a test".
- On iPhone, notifications only work when the app is on the Home Screen. Settings says so when the app is open in Safari, or when the phone cannot do notifications.

## My calls (the owner can overturn them)

- 8 pm is fixed, not a setting.
- Hours can be up to 72. A long brine of 24 hours alerts at dinner time the day before, which the hours rule already covers. "2 days" in a step reads as 48 hours.
- Several recipes on one dinner needing prep at the same time make one notification naming them all.
- An alert is sent once it is due and at most 1 hour late; later than that, it is skipped. This covers a server that was down and a dinner planned just after its alert time alike, so no record of when a dinner was planned is needed.
- An hours alert that would fall between 10 pm and 7 am is sent at 8 pm the evening before instead, like overnight prep.
- An alert is remembered by day, recipe and send time. A recipe swapped in or added later gets its own alert if it is still due; an alert already sent is never sent again.
- A phone whose sign-up the push service reports as gone is forgotten.
- The push keys are made on first start and kept in the app's data folder, beside the database. The push contact is the app's address from the environment.
- The form only fills prep ahead in itself when an import brings steps that mention it. When steps are written by hand and prep ahead is empty, the form shows a hint ("Steps say overnight. Set it?") instead of setting it.
- The one-time check is recorded, like the breakfast move, so it never runs again and never overrides a value the owner cleared.
- Agents can read and set prep ahead on a recipe like any other recipe field, and read the dinner time.

## Constraints

- Migrations only add columns or tables. Never accept a drizzle rebuild of the `household` table (the migrator runs in one transaction with foreign keys on).
- No backups or extra data folders: everything lives in the one app data folder.
- The app's address lives only in `.env`.
- All animation uses the motion library.
- Notification text is household data: it never goes to logs beyond an error's kind.

## Left to the builder

- Where prep ahead is stored (a recipe column or inside the recipe document) and how sent alerts are remembered.
- The exact words and patterns the step reader recognises, beyond the examples above.
- The push library, and how the minute check is scheduled inside the server.
- The layout of the Settings controls and the tag.
