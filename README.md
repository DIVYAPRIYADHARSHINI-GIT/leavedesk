# LeaveDesk

Office leave management with role-based dashboards, an approval workflow with team-clash warnings, a
team calendar, Indian public holidays and HR reports. Frontend only: React + Vite + Tailwind CSS. It
ships with realistic mock data that persists in your browser, and every data call goes through one
services layer, so a real API can be plugged in without touching the pages.

The sample company is the fictional **Brightline Technologies Pvt. Ltd.**, Bengaluru, with 18 employees in
5 teams, more than 100 leave records and the 2025–2027 Government of India holiday lists.

**Live demo:** https://leavedesk-mu.vercel.app (Vercel Hobby plan, static site). Pick a role on the sign-in
screen; no account or password is needed.

> **Demo data only.** LeaveDesk runs entirely in your browser. There is no server, database or account:
> the demo data is created on first visit and saved in your browser's `localStorage`, so each visitor
> (and each browser) has their own copy. Nothing you enter leaves your device. See
> [Data and persistence](#data-and-persistence) and [Plugging in a backend](#plugging-in-a-backend).

![Employee dashboard](docs/screenshots/employee-dashboard-desktop-light.png)

## Run it

You need Node.js 22.12 or newer on the 22, 24 or 26 line (the range the build and test tools support).
`package.json` pins that range, so Vercel builds on Node 26 and won't move to a new major on its own.

```bash
git clone https://github.com/DIVYAPRIYADHARSHINI-GIT/leavedesk.git
cd leavedesk
npm ci               # or: npm install
npm run dev          # http://localhost:5173
```

No environment variables are needed. Leaving `VITE_API_BASE_URL` unset keeps the built-in demo data.

### Demo logins

There are no usernames or passwords. On the sign-in screen, click one of the three role cards:

| Role | Signs in as | What you can do |
|---|---|---|
| Employee | Priya Sharma, Senior Software Engineer (Engineering) | Balances, apply for leave, request history, team calendar, holidays |
| Manager | Arjun Mehta, Engineering Manager | All of the above, plus approvals for 7 direct reports with clash warnings |
| HR / Admin | Kavya Nair, HR Manager | All of the above company-wide, plus holiday editing, balances, leave policy and reports |

Switch roles at any time from the role menu in the top bar. Each browser tab keeps its own role, so you
can open two tabs, apply as the Employee in one and approve as the Manager in the other. The request,
the notification and the badge counts update live in both.

To start over, open the profile menu (top right) and choose **Reset demo data**.

### Production build

```bash
npm run build        # type-checks, then builds to dist/
npm run preview      # serves dist/ at http://localhost:4173
```

`dist/` is a static site. Any static host works if it serves `index.html` for unknown paths, so that
reloading a page such as `/approvals` works.

### Deploying on Vercel

`vercel.json` holds everything Vercel needs: the Vite framework preset, `npm ci`, `npm run build`, the
`dist` output folder, and a rewrite of every path to `index.html` so that links and reloads work. Hashed
files in `/assets` are cached for a year. `.vercelignore` keeps tests, screenshots and local output out
of the upload.

Import the repository in Vercel (or run `vercel --prod` in this folder) with no environment variables.
The Hobby (free) plan is enough, because the site is static and has no server functions.

The live demo is the Vercel project `leavedesk`, connected to this repository's `main` branch, so a push
to `main` deploys again. The public address is https://leavedesk-mu.vercel.app. The longer
per-deployment addresses Vercel also creates ask for a Vercel login (Vercel's standard deployment
protection); the public address does not.

## Features

- **Sign-in (demo):** choose a role on a branded screen. It remembers the last role and returns you to
  the page you were trying to open.
- **Dashboards by role:**
  - Employee: progress rings for Casual, Sick and Earned leave, upcoming leave, recent requests with
    status chips, teammates off today.
  - Manager: pending approvals (and how many clash), who is on leave today, this week's absences as a
    person-by-day strip.
  - HR: headcount, people off today, pending requests, leave days by month and by type (charts),
    upcoming holidays.
- **Apply leave:**
  - Fields: type, from/to dates, a first- or second-half day option, reason, and an attachment (shown
    in the UI only, not uploaded).
  - A live summary of working days (weekends and public holidays excluded), with the balance before
    and after.
  - Validation blocks insufficient balance, overlapping requests, past dates, requests that cross a
    year boundary, and bad attachments (PDF/PNG/JPG, 5 MB max).
  - Warnings for sick leave over 2 days without a certificate, and earned leave with less than 7 days'
    notice.
- **My leaves:** filter by status, type and date range, plus search. All filters are kept in the URL.
  Pending requests can be cancelled, with a confirmation. A details drawer shows the approval timeline.
- **Approvals (Manager, HR):**
  - Each card shows the employee, dates, reason, and the balance before and after.
  - A clash warning names the teammates already off and the busiest day.
  - Approve or reject with a comment (required to reject). Bulk approve. History tab.
  - HR can see every team's queue.
- **Team calendar:**
  - Month and week views, colour-coded by leave type. Requests awaiting approval are hatched.
  - Team filter, hover card with details, public holidays highlighted.
  - Full keyboard support: arrow keys, Home/End, Page Up/Down, Enter for the people away that day.
- **Holidays:** yearly list with public and optional holidays. HR can add, edit and delete them, with
  a preview of how many leave requests change. Affected requests are recalculated, and requests left
  with no working days are cancelled with a notification.
- **Employees & balances (HR):**
  - Search and team filter, CSV export.
  - Adjust a person's entitlement, with a required note; it can't go below what is already used or
    pending.
  - Edit the leave policy: yearly quota per type, carry-forward on/off, and a cap.
- **Reports (HR):** filter by year, team and type. KPIs: days taken, requests, approval rate, average
  decision time. Monthly summary table, charts, per-employee table, three CSV exports.
- **Notifications:** a bell with an unread count and a dropdown (new request, approved, rejected,
  withdrawn, balance changed). Each item links to the right page.
- **Look and feel:**
  - Sidebar (collapsible) on desktop, bottom tab bar plus a "More" drawer on phones.
  - Light and dark themes: following the operating system until you choose, with no flash on load.
  - Loading skeletons, empty states, toasts, confirmation dialogs.
  - Honours `prefers-reduced-motion`.

## Accessibility

The audit in `npm run test:a11y` has 0 violations: 96 page audits with axe-core (WCAG 2.1 A/AA plus
best-practice rules), light and dark, desktop and phone, including open dialogs and menus. Specifically:

- **Contrast:** all text meets 4.5:1 in both themes, including white text on buttons.
- **Keyboard:**
  - Everything works with the keyboard alone. A skip link leads to the main content.
  - Dialogs are native `<dialog>`s that trap and restore focus.
  - The calendar is an ARIA grid with a roving tab stop.
  - Scrollable tables can take focus.
  - Focus is never hidden under the sticky header or the phone tab bar.
- **Names:** controls are named by their visible text (WCAG 2.5.3), so speech-input users can say what
  they see.
- **Charts:** every chart has a screen-reader data table.

Issues found and fixed along the way are recorded with evidence in [BUG_LOG.md](BUG_LOG.md).

## How it is built

```
src/
  types.ts            Domain types (Employee, LeaveRequest, LeaveBalance, Holiday, …)
  lib/                Pure logic, no React: dates, working days, balances, leave rules,
                      clashes, reports, CSV. Unit-tested.
  services/
    api.ts            The LeaveDeskApi contract: every call the UI can make
    index.ts          Picks the backend: mock by default, HTTP if VITE_API_BASE_URL is set
    errors.ts         ApiError (code, message, fieldErrors)
    mock/             In-browser backend: seed data, localStorage persistence, the same rules
    http/             REST backend (fetch), ready for a real server
  hooks/              useApi / useMutation (loading, errors, refresh after changes)
  context/            Theme, auth (session), directory (employees and teams)
  components/         ui/ (Button, Card, Modal, Drawer, Table, Badge, …), calendar/, charts/,
                      layout/, leave/
  pages/              One file per route; every page except Login and Not found loads lazily
```

**Business rules:**

- Working days run Monday to Friday. Public holidays don't count; optional holidays do.
- A half day is one date and counts 0.5. The morning and afternoon of the same day don't overlap.
- Balance = yearly quota + carried forward + HR adjustments − used (approved) − pending. It is
  computed, never stored.
- Unused earned leave carries into the next year up to the policy cap (15 days by default). Casual and
  sick leave do not carry forward.
- Requests go to the employee's manager. The CEO's go to HR. Nobody can approve their own leave.

The rules live in one pure function, `evaluateLeaveRequest` in `src/lib/leaveRules.ts`. The form uses it
for live feedback and the mock backend runs it again on submit, so they cannot disagree.

**Libraries:**

- Charts: Recharts.
- Dates: date-fns.
- Icons: lucide-react.
- Routing: react-router 7.
- Font: Inter, bundled locally.

Recharts is split into its own chunk, so it loads only on pages with charts. The main bundle is about
129 kB gzipped and the chart chunk another 129 kB.

## Data and persistence

- **Data:** everything lives in `localStorage` under `leavedesk:db`. That covers employees, teams,
  leave requests, balance adjustments, policy, holidays and notifications.
  - Changes in one tab appear in your other tabs (via the `storage` event).
  - The data has a schema version (currently 2). Data from another version, or unreadable data, is
    replaced with a fresh seed.
  - The seed is also rebuilt in a new calendar year or after 120 days, so the demo's dates stay
    current.
- **Sign-in:** the session is stored per tab (`sessionStorage`) and mirrored to `localStorage`. A new tab
  starts as the last role you signed in as, and switching roles in one tab doesn't affect the others.
  Signing out clears both.
- **Preferences:** theme, sidebar collapsed state and last role are kept in `localStorage`.
- **Reset:** the profile menu has **Reset demo data**, which restores the original seed.

The mock backend adds 180–420 ms of simulated latency, so loading states are real.

If storage isn't available (for example, some private-browsing modes), the app keeps working in memory
and shows a "Not saved" chip in the top bar.

## Plugging in a backend

Set `VITE_API_BASE_URL` (see `.env.example`) and rebuild. `src/services/index.ts` then uses
`src/services/http/httpBackend.ts` instead of the mock. No page or component changes. The server must
implement the contract in `src/services/api.ts` and enforce the same rules as `src/lib/leaveRules.ts`.

Requests send JSON with `credentials: 'include'` (cookie sessions). Errors are expected as a non-2xx
status with this body:

```json
{ "code": "validation", "message": "These dates overlap another request.", "fieldErrors": { "from": "…" } }
```

`code` is one of `unauthorized`, `forbidden`, `not_found`, `validation`, `conflict`,
`insufficient_balance` or `server`. A missing or unknown code is inferred from the status:

| Status | Code |
|---|---|
| 401 | `unauthorized` |
| 403 | `forbidden` |
| 404 | `not_found` |
| 409 | `conflict` |
| 400, 422 | `validation` |
| anything else | `server` |

`fieldErrors` show inline under the matching form fields. A network failure becomes `network`.

| Area | Method and path | `LeaveDeskApi` call |
|---|---|---|
| Auth | `GET /auth/demo-accounts` | `auth.listDemoAccounts()` |
| | `GET /auth/session` (401 = signed out) | `auth.getSession()` |
| | `POST /auth/session` `{ role }` | `auth.signIn(role)` |
| | `DELETE /auth/session` | `auth.signOut()` |
| Directory | `GET /employees`, `GET /teams` | `directory.listEmployees()`, `directory.listTeams()` |
| Leave | `GET /me/leaves` | `leaves.listMine()` |
| | `GET /leaves/:id` | `leaves.get(id)` |
| | `POST /leaves` | `leaves.apply(input)` |
| | `POST /leaves/:id/cancel` `{ comment }` | `leaves.cancel(id, comment)` |
| Approvals | `GET /approvals?scope=mine\|all&status=pending` | `approvals.listPending(scope)` |
| | `GET /approvals/history?scope=` | `approvals.listHistory(scope)` |
| | `POST /leaves/:id/decision` `{ decision, comment }` | `approvals.decide(id, decision, comment)` |
| | `POST /approvals/bulk-approve` `{ ids, comment }` | `approvals.bulkApprove(ids, comment)` |
| Calendar | `GET /calendar?from&to&teamId` | `calendar.list(query)` |
| Balances | `GET /me/balances?year` | `balances.getMine(year)` |
| | `GET /employees/:id/balances?year` | `balances.get(id, year)` |
| | `GET /balances?year` | `balances.listAll(year)` |
| | `PUT /employees/:id/balances/:year` | `balances.update(id, year, input)` |
| | `GET /employees/:id/balance-adjustments` | `balances.listAdjustments(id)` |
| Policy | `GET /policies`, `PUT /policies` | `policies.list()`, `policies.update(policies)` |
| Holidays | `GET /holidays?year` | `holidays.list(year)` |
| | `POST /holidays`, `PATCH /holidays/:id`, `DELETE /holidays/:id` | `holidays.create / update / remove` |
| | `POST /holidays/impact` | `holidays.previewImpact(change)` returns the number of affected requests |
| Notifications | `GET /me/notifications` | `notifications.list()` |
| | `POST /me/notifications/:id/read`, `POST /me/notifications/read-all` | `notifications.markRead(id)`, `notifications.markAllRead()` |
| Dashboards | `GET /dashboard/employee`, `/dashboard/manager`, `/dashboard/hr` | `dashboard.employee() / manager() / hr()` |
| Reports | `GET /reports/leave-summary?year&teamId&type` | `reports.leaveSummary(query)` |
| | `GET /reports/leave-records?year&teamId&type` | `reports.leaveRecords(query)` |

A few response details the UI relies on:

- **Calendar entries:** `reason` is `null` unless the viewer is HR, the employee, or their manager or
  approver. The server should hide it the same way.
- **Notifications** carry `leaveId` and `subjectId` (whose leave or balance it is about). The bell uses
  them to link to "My leaves" for your own leave, or to the approvals queue for someone else's.
- **The manager dashboard** returns `pendingWithClash`, counted over the whole queue, not just the 4
  previewed requests.

With the HTTP backend:

- `subscribe` is a no-op. Screens refresh on navigation, and the bell and approvals badge poll every
  30 seconds. Add server push (SSE or WebSocket) by calling the listener in `subscribe`.
- `demo.reset` is refused, and the "Reset demo data" menu item is hidden.

## Tests

```bash
npm run lint         # oxlint with the React rules, 0 warnings allowed
npm run typecheck    # tsc
npm test             # Vitest: 43 unit tests for the rules, balances, reports, CSV and the mock backend
npm run build        # the e2e, a11y and screenshot scripts run against dist/, so build first
npm run test:e2e     # 133 checks in headless Chrome: every role and page, two tabs, phone layout
npm run test:a11y    # axe-core on 24 pages and open states × light/dark × desktop/phone, plus keyboard checks
npm run test:all     # all of the above in order
npm run screenshots  # 56 images in docs/screenshots (14 pages × desktop/phone × light/dark)
```

Against the deployed site:

```bash
BASE_URL=https://leavedesk-mu.vercel.app npm run test:e2e    # the same 133 checks, live
BASE_URL=https://leavedesk-mu.vercel.app npm run test:live   # smoke check at today's real date
```

The live smoke check uses the real clock. It signs in with each role card, reloads deep links, then
applies for leave as the Employee and approves it as the Manager. Both live runs use fresh browser
profiles, and the demo data lives in each profile's `localStorage`, so they change nothing for other
visitors.

`npm run screenshots -- --quick` takes desktop light only, and `--only=<name>` limits it to matching
pages. `npm run test:a11y -- --only=<name>` does the same for the audit.

Notes on the browser tests:

- **Chrome:** they need Chrome, Chromium or Edge. `scripts/lib/harness.mjs` finds the usual install
  locations on macOS and Linux. Set `CHROME_PATH` to use another browser. Only `puppeteer-core` is
  installed, so no browser is downloaded.
- **Pinned clock:** they serve `dist/` on a local port and pin the clock to **Tue 1 Dec 2026, 15:58
  IST**. The seed is generated relative to that date, so the expected numbers are stable.
- **Failure:** they fail on any console error or uncaught page error.

## Holiday data

The sample holidays follow the Government of India (DoPT) lists for Central Government offices in
Delhi/New Delhi for 2025, 2026 and 2027: gazetted (public) holidays, plus a selection of restricted
(optional) holidays. Other years get only the four fixed national holidays (26 January, 15 August, 2
October, 25 December).

State and company holiday lists differ, which is why HR can edit them. Dates of festivals that follow
the lunar calendar can move after a list is published.

## Screenshots

All 56 are in [`docs/screenshots`](docs/screenshots), named `<page>-<desktop|mobile>-<light|dark>.png`.

| | |
|---|---|
| ![Approvals](docs/screenshots/approvals-desktop-light.png) | ![Team calendar](docs/screenshots/team-calendar-desktop-light.png) |
| Approvals with clash warnings | Team calendar, month view |
| ![HR dashboard, dark](docs/screenshots/hr-dashboard-desktop-dark.png) | ![Apply leave on a phone, dark](docs/screenshots/apply-leave-mobile-dark.png) |
| HR dashboard, dark theme | Apply leave on a phone |
