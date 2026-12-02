# LeaveDesk bug log

Bugs found while testing LeaveDesk in this session: e2e suite (`scripts/e2e.mjs`), accessibility audit
(`scripts/a11y.mjs`, axe-core 4.14 plus keyboard checks), unit tests and one-off browser probes. All
runs used the production build in headless Chrome with the clock pinned to Tue 1 Dec 2026, 15:58 IST.

Each entry is one of:

- **App bug:** something wrong in LeaveDesk itself.
- **Test bug:** the test or its harness was wrong and the app behaved correctly.

Evidence is quoted from tool output: axe messages, probe output, failing check names. Entries B-21 to
B-26 come from my notes on the earlier part of the session. Their original logs were not re-run for
this file, so the evidence there is only what those notes recorded.

## Summary

| ID | Kind | Area | Short description | Status |
|---|---|---|---|---|
| B-01 | App bug | Employees / policy form | Typing in a number field appended to the old value (10 → "1012") | Fixed |
| B-02 | App bug | Dark mode, all pages | White text on primary, danger and success buttons was below 4.5:1 | Fixed |
| B-03 | App bug | Holidays | Past rows faded with `opacity-70` pushed 69 text nodes below 4.5:1 | Fixed |
| B-04 | App bug | Holidays (HR) | Edit/delete icons dimmed to 60% opacity until hover | Fixed (not measured) |
| B-05 | App bug | Team calendar, month | Day cells' `aria-label` replaced the names and holidays shown in them | Fixed |
| B-06 | App bug | Team calendar, month | Half-day chips: "PM" missing from the name, and "PM" + name ran together | Fixed |
| B-07 | App bug | Team calendar, month | Out-of-month day numbers at 3.59:1 | Fixed |
| B-08 | App bug | Team calendar, month | Weekday headers had no text for assistive tech | Fixed |
| B-09 | App bug | Team calendar, week | Day header buttons' name did not start with the visible "Wed 2" | Fixed |
| B-10 | App bug | Team calendar, week | Half-day chips: "PM" only inside brackets in the name | Fixed |
| B-11 | App bug | Header, all pages | Profile menu button's name did not contain its visible text | Fixed |
| B-12 | App bug | Manager / HR dashboards | Stat-card links had names that did not match their text | Fixed |
| B-13 | App bug | Phone bottom nav | "Home" tab named "Dashboard"; Approvals tab name lost the visible label | Fixed |
| B-14 | App bug | Phones, all pages | Keyboard focus could land under the fixed bottom nav (8 Tab stops on Approvals) | Fixed |
| B-15 | App bug | Reports, Manager dashboard | Scrollable tables could not be scrolled from the keyboard | Fixed |
| B-16 | App bug | Approvals | Heading levels skipped from h1 to h3 | Fixed |
| B-17 | App bug (mine) | Reports | My B-15 fix gave two landmarks the same name | Fixed |
| B-18 | Test bug | e2e, many sections | Fixed `sleep()` delays raced the mock API's 180–420 ms latency | Fixed |
| B-19 | Test bug | e2e, HR section | Clicked the header while a modal drawer made the page inert | Fixed |
| B-20 | Test bug | e2e, theme / CSV | Assumed a light start theme; read the CSV in a way that drops the BOM | Fixed |
| B-21 | Test bug | a11y script | Clicked hidden elements and elements under the bottom nav; crashed | Fixed |
| B-22 | App bug | Header | Role menu did not move focus into the menu when opened | Fixed |
| B-23 | App bug | Notifications | A manager's own leave notification linked to the approvals queue | Fixed |
| B-24 | App bug | Filters | URL-driven text inputs lagged or dropped keystrokes | Fixed |
| B-25 | App bug | Layout | Sidebar background stopped at the viewport height on long pages | Fixed |
| B-26 | App bug | Login | Hero footer text was 3.83:1 over the brightest part of the glow | Fixed |
| B-27 | App bug | Phones: dashboards, week calendar, Reports | Pages scrolled sideways by 37–322 px | Fixed |
| B-28 | Test bug | e2e mobile overflow check | Measured against `innerWidth`, which grows with the overflow, so it always read 0 | Fixed |
| B-29 | App bug | Manager dashboard | "3 requests with a team clash" while Approvals said 4 | Fixed |
| B-30 | App bug | Week calendar, Manager dashboard | "1 person-days" | Fixed |
| B-31 | Test bug | Screenshots | The HR donut was captured part-way through its animation | Fixed |
| B-32 | App bug (build) | CSS build | Tailwind read class names from the docs, so local and Vercel builds differed | Fixed |

State after the accessibility pass (B-01 to B-26):

- Typecheck, lint (oxlint, 0 warnings) and 42/42 unit tests pass.
- The build passes.
- e2e: 125/125 in each of three runs.
- a11y: 96 page audits with 0 violations of any impact, and 102/102 checks.

B-27 to B-31 were found afterwards, while reviewing the full screenshot set. The results after their
fixes are in the "Screenshot review" section below.

---

## App bugs

### B-01 Number fields appended instead of replacing (policy quota saved as 1012)

- **Found by:** e2e "policy saved toast" and "data persists across reload (policy)" failed in 3 of 3 runs.
- **Evidence:** a browser probe clicked into the Sick quota field (value 10) and typed `12`. It read back
  `quota value 1012`, and Save showed no toast (`toasts []`) because 1012 fails the 0–60 validation.
- **Cause:** the e2e "triple-click to select" did not select the value in a `type="number"` input in
  Chrome, so typing went after the existing digits. Anyone who clicks into the field and types gets the
  same result.
- **Fix:** `src/components/ui/Field.tsx`. `Input` selects its contents on focus when `type="number"`,
  then calls any `onFocus` it was given.
- **Verified:** e2e "policy saved toast" and the reload check pass in 3 of 3 runs.

### B-02 Dark-mode button fills too light for white text

- **Found by:** a11y audit, desktop and phone in dark mode, on 14 pages.
- **Evidence (axe):**
  - `Element has insufficient color contrast of 4.46 (foreground color: #ffffff, background color: #6366f1)`
    on primary buttons.
  - `3.8 (… #ffffff, … #fb2c36)` on the Cancel-request confirm button.
  - `3.65 (… #ffffff, … #009966)` on the five Approve buttons.

  Chrome measured the candidate colours as brand-500 4.47, red-500 3.81 and emerald-600 3.65, against
  brand-600 6.29, red-600 4.77 and emerald-700 5.36.
- **Cause:** `Button.tsx` switched to lighter `dark:bg-brand-500`, `dark:bg-red-500` and
  `dark:bg-emerald-600` fills but kept white text.
- **Fix:** files changed:
  - `src/components/ui/Button.tsx`: keep the AA fills (brand-600, red-600, emerald-700) in dark mode.
    Dark-mode hover switches to a light fill with dark text.
  - `CalendarGrid.tsx`, `WeekStrip.tsx` and `CalendarPage.tsx`: the "today" markers used the same pair
    and now use brand-600.
- **Verified:** no colour-contrast violations in any of the 96 audits.

### B-03 Holidays: faded past rows failed contrast

- **Found by:** a11y audit on Holidays (employee and HR), every mode. There were 69 nodes per page.
- **Evidence (axe):**
  - `insufficient color contrast of 3.43 (foreground color: #4c8f8b, background color: #dbfcf5, font size: 7.5pt (10px))`
    on the weekday in the date tile.
  - `3.59 (foreground color: #7e8896, background color: #ffffff, font size: 9.0pt (12px))` on the
    "Public holiday" line.

  Every node was inside `.opacity-70[data-testid="holiday-row"]`.
- **Cause:** past holidays were dimmed with `opacity-70` on the whole row. Opacity blends every colour in
  the row towards the background, so text that passes at full strength (teal-800 on teal-100, ink-muted
  on white) fell below 4.5:1.
- **Fix:** `src/pages/HolidaysPage.tsx`. No opacity. Past rows get a neutral date tile (`bg-surface-2
  text-ink-muted`), a muted name and a visible "· passed" note, plus `data-past` on the row.
- **Verified:** Holidays (employee and HR) and Holiday editor pass in all four modes.

### B-04 Holidays (HR): edit/delete icons dimmed until hover

- **Found by:** code review while fixing B-03. axe does not test icon (non-text) contrast.
- **Evidence:** the actions wrapper used
  `md:opacity-60 md:group-hover:opacity-100 md:group-focus-within:opacity-100`. I did not measure the
  resulting contrast. It is the same blending as B-03, applied to `text-ink-muted` icons that need 3:1
  (WCAG 1.4.11).
- **Fix:** `src/pages/HolidaysPage.tsx`. The icons are always at full strength.
- **Verified:** only by the audit still passing. There is no automated non-text contrast check.

### B-05 Month calendar: day cell names hid what the cell shows

- **Found by:** a11y audit, `label-content-name-mismatch` (serious). There were 14 cells per audit at
  desktop width, in light and dark. The phone audits had not reached the calendar before this was fixed.
- **Evidence (axe):** `div[data-date="2026-12-01"] → Text inside the element is not included in the
  accessible name`, along with 2026-12-03, 2026-12-07 and others.
- **Cause:** each `role="gridcell"` had an `aria-label` such as "Tuesday, 1 December 2026, today, 3
  people away". That replaced its content, so the names on the chips, the holiday names and "+1 more"
  were not part of its name. Screen-reader users also never heard who was away.
- **Fix:** files changed:
  - `src/components/calendar/CalendarGrid.tsx`: no `aria-label` on the cell, which is now named from
    its content. A screen-reader-only summary (full date, today, holidays, count) comes first, and the
    short day number is `aria-hidden`.
  - `src/pages/CalendarPage.tsx`: the visible holiday line is `aria-hidden`, because the summary
    already announces it with its kind.

  Removing the earlier `aria-hidden` wrapper exposes the chips, so names are read.
- **Verified:** the month calendar and hover-card audits pass in all four modes. e2e keyboard
  navigation (arrows, Enter, PageDown) and the "Christmas Day" / "Republic Day" checks still pass.

### B-06 Month calendar: half-day chip names

- **Found by:** a11y audit. One node per mode remained after B-05:
  `div[data-date="2026-12-03"] > … .bg-sky-100.text-sky-900` (Neha Gupta's afternoon half day).
- **Evidence:**
  - The chip showed "PM Neha Gupta" but its `aria-label` was "Neha Gupta, Casual leave, awaiting
    approval", with no "PM".
  - After "PM" was added to the label, axe still failed it. The chip renders
    `<span>PM</span><span>Neha Gupta</span>` with no whitespace between them, so its text content is
    "PMNeha Gupta", one word that no name can contain.
- **Fix:** `src/pages/CalendarPage.tsx`. The name now starts with what is shown, for example "PM Neha
  Gupta, Casual leave, second half, awaiting approval" (on phones the chip shows "PM Neha"). A `{' '}`
  separates the two spans; flex layout collapses it visually.
- **Verified:** 0 violations in the month and hover-card audits in every mode.

### B-07 Month calendar: out-of-month day numbers at 3.59:1

- **Found by:** a11y audit, desktop light.
- **Evidence (axe):** `div[data-date="2026-11-30"] … .text-ink-subtle\/80 → insufficient color contrast of
  3.59 (foreground color: #7a8494, background color: #f8f9fc, font size: 9.0pt (12px))`.
- **Fix:** `src/components/calendar/CalendarGrid.tsx`. Uses `text-ink-subtle` (AA) instead of 80% of it.
  The cell's lighter background still marks the day as outside the month.
- **Verified:** no contrast violations in the calendar audits.

### B-08 Month calendar: weekday headers had no accessible text

- **Found by:** a11y audit, `empty-table-header` (minor). It appeared 8 times, on `div[aria-label="Monday"]`.
- **Cause:** the visible "Mon" was `aria-hidden` and the header relied on `aria-label`. Header text
  needs real content.
- **Fix:** `src/components/calendar/CalendarGrid.tsx`. The visible short form stays `aria-hidden`, a
  screen-reader-only full day name is added, and the `aria-label` is removed.
- **Verified:** the final audit reports 0 minor notes.

### B-09 Week view: day header buttons

- **Found by:** a11y audit, `label-content-name-mismatch`.
- **Evidence (axe):** `.align-top.px-2[scope="col"]:nth-child(2) > .mx-auto → Text inside the element is
  not included in the accessible name`. That is 9 nodes on the week view, including the B-11 node.
- **Cause:** each button showed "Wed 2" but was named only by an `aria-label` like "Wednesday, 2
  December 2026, …".
- **Fix:** `src/pages/CalendarPage.tsx`. No `aria-label`. The visible text comes first, followed by a
  screen-reader-only "December 2026, … Show who is away."
- **Verified:** five new e2e checks pass in 3 of 3 runs:
  - the name starts with "Wed 2";
  - the name keeps the details;
  - the name does not repeat the date;
  - the button opens Wednesday 2 December;
  - focus returns to the button after the day details close.

### B-10 Week view: half-day chips

- **Evidence:** a probe read the flagged chip:
  `label: "Neha Gupta, Thursday 3 December, Casual leave, Second half (PM), awaiting approval"`,
  `text: "PM"`.

  It was still flagged after "(PM)" was added. axe's `curateTokens` calls `removeParentheticals`
  (`str.replace(/\([^()]*\)/g, '')`) before comparing, so text in brackets does not count.
- **Fix:** `src/pages/CalendarPage.tsx`. The name reads "…, Casual leave, PM, second half, …", with no
  brackets.
- **Verified:** the week-view audit passes in all four modes.

### B-11 Profile menu button

- **Found by:** a11y audit. Node `#_r_7_` was flagged on every signed-in page in desktop light.
- **Cause:** `aria-label="Account menu for <name>"` replaced the visible name and role text.
- **Fix:** `src/components/layout/ProfileMenu.tsx`. No `aria-label`. Screen-reader-only text is
  placed so that the name contains the visible text.
- **Verified:** `#_r_7_` no longer appears, and the "Profile menu open" audit passes in all modes.

### B-12 Dashboard stat cards

- **Evidence (axe):** `a[data-testid="stat-pending"]`, `a[data-testid="stat-week"]`,
  `a[data-testid="stat-headcount"]` and `a[data-testid="stat-pending-all"]`, each flagged with "Text
  inside the element is not included in the accessible name".
- **Cause:** a `linkLabel` prop set `aria-label`s such as "Pending approvals: 5. Open approvals".
- **Fix:** files changed:
  - `src/components/ui/StatCard.tsx`: the `linkLabel` prop is removed, so the link is named by the
    card's own text.
  - `src/pages/dashboard/ManagerDashboard.tsx` and `HrDashboard.tsx`: the `linkLabel` props are removed.
- **Verified:** the Manager and HR dashboard audits pass in all modes.

### B-13 Phone bottom nav tab names

- **Evidence (axe, phone):** `a[aria-label="Dashboard"]` (the tab shows "Home") and
  `a[aria-label="Approvals, 5 pending"]`.
- **Fix:** `src/components/layout/MobileNav.tsx`. Tabs are named by their visible text, and
  screen-reader-only ", N pending" text follows the label (the badge is `aria-hidden`).
- **Verified:** phone audits pass. The e2e "bottom nav is shown with 5 tabs" check and the "More" drawer
  checks pass.

### B-14 Keyboard focus hidden under the phone bottom nav (WCAG 2.4.11)

- **Found by:** investigating B-21. A scripted click on a Reject button at 390×844 landed on the bottom
  nav's "Leaves" tab and navigated to `/my-leaves`.
- **Evidence:** a probe pressed Tab 60 times on the phone Approvals page and checked whether each
  focused control was covered by the fixed nav or the sticky header.
  - **Before** (scroll padding forced to 0, as in the old CSS):
    `focused elements hidden behind the nav/header: 8`. The first was `"Reject Sneha Reddy's request"`
    at top 787, bottom 827, behind the nav on an 844 px viewport, followed by Approve Sneha Reddy and
    Reject/Approve Neha Gupta.
  - **After:** `focused elements hidden behind the nav/header: 0`.
- **Cause:** the browser scrolls a focused element into view only if it is outside the viewport. A
  control under a fixed or sticky bar is technically inside the viewport, so it stayed hidden.
- **Fix:** `src/index.css`. `html { scroll-padding-top: 5rem }` (sticky header) and, below 48rem,
  `scroll-padding-bottom: calc(5rem + env(safe-area-inset-bottom))` (bottom nav).
- **Verified:** a permanent a11y check, "focused controls are never hidden under the bottom nav or
  header (phone)", passes.

### B-15 Scrollable tables not reachable by keyboard

- **Found by:** a11y audit, `scrollable-region-focusable` (serious).
- **Evidence (axe):**
  - Reports, desktop: `.max-h-80 → Element should have focusable content / Element should be focusable`.
  - Manager dashboard, phone: the `.overflow-x-auto` week strip.
- **Fix:** each scroll container gets `tabIndex={0}`, `role="region"` and a label:
  - `src/pages/ReportsPage.tsx`: the "By employee" table.
  - `src/components/leave/WeekStrip.tsx`.
  - `src/pages/ReportsPage.tsx`: the monthly table, which scrolls sideways on phones. The audit had
    aborted before reaching Reports at phone width, so this one was fixed preventively.
- **Verified:** 0 violations, including Reports at phone width.

### B-16 Approvals: heading levels skipped (h1 → h3)

- **Found by:** a11y audit, `heading-order` (moderate). It appeared 4 times, on `#req-LV-1114-name`.
- **Fix:** `src/pages/ApprovalsPage.tsx`. A screen-reader-only h2, "Requests waiting for a decision",
  goes above the cards. Each card's employee-name h3 is kept, because e2e matches cards by their h3.
- **Verified:** the final audit reports 0 moderate notes.

### B-17 Duplicate landmark name (regression I introduced)

- **Found by:** a11y audit, `landmark-unique` (moderate). It appeared 4 times, on
  `section[aria-labelledby="top-heading"]`.
- **Cause:** my B-15 fix labelled the new scroll region with `aria-labelledby="top-heading"`, the same
  heading as the section around it.
- **Fix:** `src/pages/ReportsPage.tsx`. The region now has its own name, "Table of approved leave days
  by employee, <year>".
- **Verified:** the final audit reports 0 moderate notes.

---

## Screenshot review (B-27 to B-31)

Found by reviewing the 56 screenshots (`npm run screenshots`: 14 pages, desktop and phone, light and
dark) and probing what they showed.

### B-27 Phone pages scrolled sideways

- **Found by:** the phone screenshots. On the employee dashboard the "Upcoming leaves" header cut off
  "View all" at the right edge, and the week-view table ran off the screen.
- **Evidence:** a probe at 390 px measured `document.documentElement.scrollWidth - clientWidth`:

  | Page | Overflow |
  |---|---|
  | Employee dashboard | 42 px |
  | Manager dashboard | 103 px |
  | Team calendar, week view (all roles) | 322–326 px |
  | Reports (HR) | 37 px |

  The cause showed in the probe output too:
  - On the employee dashboard and Reports, `section[aria-labelledby="upcoming-heading"]` was 420 px
    wide in a grid track of `420.344px`, on a 390 px screen.
  - On the Manager dashboard and the week calendar, screen-reader-only text ended at x = 493 / 566
    with `<body>` as its containing block, for example "Second half, awaiting approval" in the week
    strip and "December 2026, nobody away…" in the week header buttons.
- **Causes:**
  1. Cards are grid items, and a grid item's minimum width defaults to its content's min-content width.
     Charts and the visually hidden data tables inside them made the single grid column wider than the
     screen.
  2. Tailwind's `sr-only` is `position: absolute`. Inside a sideways-scrolling table with no positioned
     ancestor it is placed against `<body>`, so invisible text at the far right of the table widened
     the whole page.
- **Fix:**
  - `src/components/ui/Card.tsx`: cards are `relative min-w-0`.
  - `src/components/charts/Charts.tsx`: chart figures are `relative min-w-0`.
  - `src/index.css`: `.ld-scroll` (every inner scroll area) is `position: relative`, so hidden text
    stays inside the scroller.
- **Verified:**
  - The same probe reads 0 px on all four pages.
  - Full-page phone screenshots show the wide tables scrolling inside their cards.
  - e2e now checks 14 phone routes across the three roles (B-28), all at 0 px.

### B-28 e2e overflow check could never fail

- **Evidence:** on the employee dashboard the probe read `innerWidth: 432, clientWidth: 390,
  scrollWidth: 432`. With mobile emulation Chrome widens the layout viewport to fit overflowing content,
  so the old check `scrollWidth - window.innerWidth` was 0 even with 42 px of sideways scrolling. The
  same was true on every affected page (e.g. week view: `innerWidth 712`, `scrollWidth 712`).
- **Fix:** `scripts/e2e.mjs`.
  - The check uses `scrollWidth - clientWidth` and covers more phone routes: 8 as manager, 2 as
    employee and 4 as HR, switching roles with the role switcher.
  - `clickText` skips elements that are not rendered. After the role switch it had picked the hidden
    sidebar copy of a control ("Node is either not clickable").
- **Verified:** against the build from before B-27, the new check failed exactly on the five affected
  routes: manager dashboard 103 px, manager week view 322 px, employee dashboard 42 px, employee week
  view 322 px, Reports 37 px. After the fix: e2e 133/133.

### B-29 Manager dashboard clash count disagreed with Approvals

- **Evidence:** the Manager dashboard said "3 requests with a team clash" while the Approvals page, for
  the same 5 requests, said "4 requests overlap with teammates' leave".
- **Cause:** the count was taken from `pendingPreview`, the first 4 requests shown on the dashboard,
  not from the whole queue. The 5th request (Karthik, 23–30 Dec) clashes.
- **Fix:** files changed:
  - `src/services/api.ts` and `src/services/mock/mockBackend.ts`: the manager dashboard returns
    `pendingWithClash`, counted over the whole queue.
  - `src/pages/dashboard/ManagerDashboard.tsx`: shows that count.
- **Verified:**
  - New unit test "counts dashboard clashes over the whole queue, matching the Approvals page" (43/43
    pass).
  - The phone screenshot now reads "4 requests with a team clash".

### B-30 "1 person-days"

- **Evidence:** the week calendar read "3 people away in this week · 1 person-days approved". The
  Manager dashboard's "Absences this week" card read "1 person-days · 1 person off".
- **Fix:** `src/pages/CalendarPage.tsx` and `src/pages/dashboard/ManagerDashboard.tsx`. Only exactly 1
  is singular ("1 person-day", "0.5 person-days", "2 person-days").
- **Verified:** the new screenshots read "1 person-day approved" and "person-day · 1 person off".

### B-31 Donut screenshot taken mid-animation

- **Evidence:** the HR dashboard screenshots showed the "Leaves by type" ring with a gap at the
  bottom-right. A probe sampled the sectors' combined box after they appeared: `32x17` at 0 ms,
  `193x110` at 153 ms, then `193x193` (a full ring) from 306 ms on.
- **Cause:** the chart finishes its 550 ms sweep for users. The screenshot script just took the
  picture before the sweep ended.
- **Fix:** `scripts/screenshots.mjs` emulates `prefers-reduced-motion: reduce`, which the app honours by
  turning chart and dialog animation off.
- **Verified:** the new HR dashboard screenshots show a complete ring. All 56 screenshots saved with no
  console errors.

Results after B-27 to B-31:

- Typecheck and lint (0 warnings) pass, and 43/43 unit tests pass.
- The build passes.
- e2e: 133/133.
- a11y: 96 page audits with 0 violations of any impact, and 102/102 checks.
- Screenshots: 56 saved, no console errors.

---

## Deploy check (B-32)

### B-32 Local and Vercel builds produced different CSS

- **Found by:** comparing the live site with a local build of the same commit after the first Vercel
  deploy. The main script and stylesheet had different file names.
- **Evidence:**
  - The JavaScript differed only in the chunk hashes it references: identical once the hashes are
    masked, and the same size (411,181 characters).
  - The stylesheet differed: 85,188 characters live against 85,939 local. The local one had 10 extra
    rules: `invisible`, `container`, `contents`, `text-brand-200`, `ring`, `md:opacity-60`,
    `md:group-focus-within:opacity-100`, `md:group-hover:opacity-100`, `dark:bg-emerald-600` and
    `dark:bg-red-500`. The app's source uses none of them as classes.
- **Cause:** Tailwind 4 detects classes by scanning every text file in the project that git does not
  ignore. That includes `README.md` and `BUG_LOG.md`, which quote old class names such as
  `dark:bg-red-500` (B-02) and `md:opacity-60` (B-04). Those files are left out of the Vercel upload by
  `.vercelignore`, so the two builds saw different files. No page changed; the extra rules were dead
  weight, but a build should not depend on documentation.
- **Fix:** `src/index.css`. Classes now come only from the app: `@import 'tailwindcss' source(none)`
  plus `@source '../index.html'` and `@source '.'` (the `src` folder).
- **Verified:**
  - The local stylesheet now has no class the live one lacks.
  - The live one has a single extra class, `filter`, read from the word "filter" in the README. The
    new deploy drops it.
  - `npm run test:all` passes: lint, typecheck, 43 unit tests, build, e2e 133/133, a11y 102/102 with 0
    violations.

---

## Test bugs

### B-18 e2e: fixed delays raced the mock API latency

- **Evidence:** consecutive runs failed different checks.
  - First run: "row now shows Cancelled", the notification order checks, "notification opens the
    approvals queue", "HR donut renders 3 sectors", "holiday list grows", and
    `TimeoutError: Waiting for selector [data-testid="holiday-editor"][open]`.
  - Next run: "row now shows Cancelled", "HR donut renders 3 sectors", "holiday list grows" and the same
    holiday-editor timeout. The notification checks passed this time.
- **Cause:** checks read the page after a fixed `sleep(300)`, but the mock backend answers after a
  random 180–420 ms.
- **Fix:** `scripts/e2e.mjs`. An `until()` helper polls for the condition itself, used for API-dependent
  checks (cancelled row, HR charts, holiday list, editors closing, balance table, report filter,
  manager tab live update, notification order).
- **Verified:** the failures became the same 5 in 3 of 3 runs, which led to B-01 and B-20. After those
  fixes: 120/120 twice and 125/125 in three later runs.

### B-19 e2e: header clicked while a modal drawer was open

- **Evidence:** `Error: No element found for selector: [data-testid="role-option-hr"]`. The HR section
  aborted.
- **Cause:** the employee tab was still showing the new request's details drawer, a modal `<dialog>`
  that makes the rest of the page inert. The tab was also in the background.
- **Fix:** `scripts/e2e.mjs`. Bring the tab to the front, navigate to `/dashboard`, then wait for the
  role option before clicking.

### B-20 e2e: theme start and CSV BOM checks were wrong

- **Theme:**
  - Evidence: a probe showed the page starting dark (`before [ 'dark', null ]`) because headless Chrome
    reports a dark OS theme. One click switched it to light (`after [ '', 'light' ]`), so the toggle
    worked.
  - Fix: the test records the starting theme, checks that the toggle flips it and saves the choice,
    and makes sure dark is saved before the reload check.
- **CSV:**
  - Evidence: the app's Blob starts with the BOM (`bytes: [239,187,191,97]`), but `Blob.text()` strips
    it (`first: 97`).
  - Fix: the test reads the raw bytes and checks `[239,187,191]`.
- **Verified:** both checks pass in 3 of 3 runs.

### B-21 a11y script: clicked hidden or covered elements

- **Balance editor crash:**
  - Evidence: `Error: Node is either not clickable or not an Element`, at desktop width right after
    "Employees & balances".
  - Cause: `page.click(selectorList)` uses the first match in document order. `Table` renders the
    phone card list (`display:none` on desktop) before the table, so it clicked a hidden button.
- **Cancel confirm on phones:** timed out. Phone cards have no Cancel button; it lives in the details
  drawer.
- **Reject dialog on phones:** timed out. The click landed on the bottom nav (see B-14).
- **Fix:** `scripts/a11y.mjs`:
  - A `clickVisible()` helper picks the first element that is actually rendered and scrolls it to the
    centre before clicking.
  - A `waitDialog()` helper waits for the open transition to finish.
  - The phone cancel flow goes through the drawer.
  - New audited states: profile menu, role menu, hover card, day details, cancel confirm.
  - A `--only=<text>` filter, plus the B-14 focus check.

---

## Earlier in the session (from my notes)

These were found and fixed before the accessibility pass. The original logs were not re-run for this
file, so the evidence below is only what my notes recorded at the time.

| ID | What happened | Cause | Fix | Re-verified now |
|---|---|---|---|---|
| B-22 | e2e "role menu takes focus" returned `null` | Popover moved focus into the panel in a `requestAnimationFrame`, which did not run in time | `Popover.tsx` moves focus synchronously in its open effect | Yes. e2e "role menu takes focus" passes in 3 of 3 runs |
| B-23 | A manager's notification about their own leave linked to `/approvals` | Routing could not tell whose leave a notification was about | Notifications gained `subjectId`, set in the mock and the seed (`SCHEMA_VERSION` 2); the bell's `targetFor()` routes by it | Yes. e2e notification checks pass |
| B-24 | URL-driven filter and search inputs lagged or dropped keystrokes | react-router 7 `BrowserRouter` wraps location updates in `startTransition` | `<BrowserRouter useTransitions={false}>` in `App.tsx` | Yes. e2e My Leaves search and filter checks pass |
| B-25 | The sidebar's background ended at the viewport height on long pages | Not recorded in my notes | `<aside>` is a full-height column with a sticky inner wrapper (`Sidebar.tsx`) | Not re-checked visually this time |
| B-26 | Login hero footer `text-brand-200` measured 3.83:1 over the brightest part of the glow | Text colour too light for the gradient | Footer uses `text-brand-100` (4.64:1 at the worst point) | Yes. Login passes the a11y audit in all modes |
