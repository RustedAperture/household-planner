# Week start on Home

- [x] Each person picks the day their Home calendar starts on
- [x] Shopping day stays the default, so nothing changes until someone picks
- [x] Only Home follows it; Plan this trip stays one trip per grid

## Why

Home's 14 days start on the shopping day, so each page is one trip. One person reads weeks from Sunday and the other from Monday, and a Saturday start reads oddly to both.

## Approaches

- **Two calendar weeks from the chosen day (picked).** Each page holds today and starts on the most recent chosen day. The cart shows wherever the shopping day falls; a trip can run onto the next page. Simple and familiar.
- Keep one trip per page and line the columns up under the chosen day. The trip then spans three rows with blank cells. Rejected: harder to read and a different grid from every other one.

## Design

- `member.week_start`: `Shopping day`, `Sunday` or `Monday`, default `Shopping day`.
- Settings > Appearance gets a "Week starts on" switch, like Mode. Its own change, `setWeekStart`, in the personal area, so a chat cannot change it.
- Home with `Sunday` or `Monday`: page 0 starts on the most recent such day on or before today. Pages step 14 days; `day` opens the page that holds it, as now.
- Home with `Shopping day`: unchanged.
- The session returns `weekStart`.
- The chat's overview reads Home as the person who connected it, so it follows their choice too. It can still ask for any dates.

## Left to the builder

- Copy and placement on the Appearance screen.
