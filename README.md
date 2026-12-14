# LeaveDesk

Office leave management with role-based dashboards, an approval workflow with team-clash warnings, a
team calendar, Indian public holidays and HR reports. React + Vite + Tailwind CSS. Every data call goes
through one services layer, which runs either on realistic sample data kept in your browser, or on a
small API with a Postgres database (the live demo).

The sample company is the fictional **Brightline Technologies Pvt. Ltd.**, Bengaluru, with 18 employees in
5 teams, more than 100 leave records and the 2025–2027 Government of India holiday lists.

**Live demo:** https://leavedesk-mu.vercel.app (Vercel Hobby plan, with a Supabase Postgres database on the
free plan). Confirm your work email with a 6-digit code sent to it, then pick a role. There is no account
or password.

> **Shared demo data.** On the live demo, everyone who opens the site sees and can change the same
> sample data, which is kept in a database and put back to the original sample company every day
> (at midnight India time). Your work email is only used to send your sign-in code. Anywhere else,
> don't enter real names, contact details, health information or any other real personal information.
> The site says this on the sign-in screen and on every page.
>
> Run locally (`npm run dev`), LeaveDesk works entirely in your browser instead: no server or database,
> no email step, and the data is saved in your browser's `localStorage`, so nothing leaves your device.
> See [Data and persistence](#data-and-persistence), [The live demo's database](#the-live-demos-database)
> and [Sign-in codes](#sign-in-codes-on-the-live-demo).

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

No environment variables are needed locally. Leaving `VITE_API_BASE_URL` unset keeps the built-in demo
data in your browser.

### Local HR / Recruitment preview

`npm run dev:recruitment` starts a separate localhost-only sandbox with interviews, an HR calendar,
simulated invitations and reminders, and simulated first-verified-login alerts. It uses a dedicated
local PostgreSQL database and fictional accounts. No live authentication, email or calendar service
is used. See the [setup, permissions and test guide](docs/recruitment-local.md).

### Demo logins

There are no usernames or passwords. On the sign-in screen, click one of the three role cards (on the
live demo, after confirming your work email; see [Sign-in codes](#sign-in-codes-on-the-live-demo)):

| Role | Signs in as | What you can do |
|---|---|---|
| Employee | Priya Sharma, Senior Software Engineer (Engineering) | Balances, apply for leave, request history, team calendar, holidays |
| Manager | Arjun Mehta, Engineering Manager | All of the above, plus approvals for 7 direct reports with clash warnings |
| HR / Admin | Kavya Nair, HR Manager | All of the above company-wide, plus holiday editing, balances, leave policy and reports |

Switch roles at any time from the role menu in the top bar. Each browser tab keeps its own role, so you
can open two tabs, apply as the Employee in one and approve as the Manager in the other. In the
browser-only version the request, the notification and the badge counts update live in both; on the
live demo the other tab shows them when you open a page (the bell and approvals badge also refresh
every 30 seconds).

To start over, open the profile menu (top right) and choose **Reset demo data**. (On the live demo the
shared data resets itself every day instead, and the menu item is hidden.)

### Production build

```bash
npm run build        # type-checks, then builds the browser-only version to dist/
npm run preview      # serves dist/ at http://localhost:4173
```

`dist/` is a static site. Any static host works if it serves `index.html` for unknown paths, so that
reloading a page such as `/approvals` works.

### Deploying on Vercel

`vercel.json` tells Vercel to run `npm ci` and `npm run build:vercel`. That script
(`build/vercel.mjs`) writes `.vercel/output` in Vercel's
[Build Output API](https://vercel.com/docs/build-output-api) format, which Vercel deploys as is:

- `static/`: the app, built to use the API on the same site (`VITE_API_BASE_URL=/api`) and to show the
  shared-data notice (`VITE_SHARED_DEMO=true`).
- `functions/api.func/`: one Node.js 24 function in the Tokyo region (`hnd1`, next to the database),
  `server/api.ts` bundled together with `pg` by Rolldown (the bundler that comes with Vite).
- `config.json`: `/api/*` goes to the function; hashed files in `/assets` are cached for a year; every
  other path that isn't a file gets `index.html`, so links and reloads work.

`.vercelignore` keeps tests, screenshots and local output out of the upload. The Hobby (free) plan is
enough: one function, one region, no cron jobs.

The function needs three environment variables, set in Vercel under **Project → Settings → Environment
Variables** (environment: Production, marked Sensitive). Vercel only applies them to deployments made
after they are saved.

| Name | Value |
|---|---|
| `DATABASE_URL` | `postgresql://USER:PASSWORD@HOST:6543/postgres` |
| `MAIL_RELAY_URL` | the sign-in code relay's web app address, ending in `/exec`, see [Setting up the relay](#setting-up-the-relay-free-no-card) |
| `MAIL_RELAY_SECRET` | the relay's `SECRET_LEAVEDESK` script property (64 characters) |

`BREVO_API_KEY` is optional: it is only used when both relay settings are missing (see
[Brevo, the fallback](#brevo-the-fallback)).

Take the value from the Supabase dashboard: **Connect** → **Shared pooler** (transaction mode, port
6543), then put the database password in place of `[YOUR-DATABASE-PASSWORD]`. If the password contains
characters such as `@ : / ? # [ ] % &` or spaces, they must be percent-encoded in the URL (for example
`@` becomes `%40` and `#` becomes `%23`); a password of letters and numbers needs no change. Anything
after `?` in the URL is ignored: the API always connects with TLS and checks the server certificate
against Supabase's root certificate (`server/supabaseCa.ts`). The value is only read by
`server/store.ts`, and it is never logged or sent to the browser.

Without `DATABASE_URL` (or with a wrong one) the site still loads, and says the demo data can't be
loaded. `GET /api/health` reports the state without any secrets and without sending an email:
`{"ok":true,"database":"reachable","email":"relay"}`. A database problem gives `ok: false` with
`database: "not_configured"` or `"unreachable"` and a short error code such as `28P01` (wrong password)
or `DATABASE_URL_MISSING`. `email` names the service that sends the codes (`relay` or `brevo`), or is
`"not_configured"` with an `emailCode` such as `MAIL_RELAY_SECRET_MISSING`, `MAIL_RELAY_URL_DEV` (the
test address was copied instead of the `/exec` one) or `MAIL_RELAY_NOT_SET`. It only checks that the
settings look right; whether Google accepts them shows on the first **Send code**.

Without the email settings the sign-in page still loads, but **Send code** answers "Sign-in codes can't
be sent yet: the demo's email service isn't set up", so nobody can get past the email step.

The live demo is the Vercel project `leavedesk`, connected to this repository's `main` branch, so a push
to `main` deploys again. The public address is https://leavedesk-mu.vercel.app. The longer
per-deployment addresses Vercel also creates ask for a Vercel login (Vercel's standard deployment
protection); the public address does not.

### The live demo's database

- **What is stored:** one table, `leavedesk_state`, with a single row holding the whole sample company
  as one JSON document (about 100 KB) and a version number. The API creates the table on first use and
  turns on Row Level Security with no policies, so Supabase's public web API can't read it; the API
  itself connects as the database owner.
- **How a request works:** the API loads the data, runs the same code as the browser-only version
  (`src/services/mock/mockBackend.ts`: permissions, validation, notifications), and saves only if
  something changed. A save only succeeds if nobody else saved in the meantime; otherwise the request
  runs again on the fresh data, so two people approving at once can't overwrite each other. A warm
  function keeps a copy and only downloads the data again when its version changed, which keeps
  database traffic small.
- **Sign-in:** there are no passwords. The role picked on the sign-in screen is kept per browser tab and
  sent with each request, so one tab can be the Employee and another the Manager. Anyone can act as any
  of the three demo people once they have confirmed a work email (next section); that is the point of
  the demo, and the reason not to enter real information.
- **Daily reset:** the first request of each day (India time) puts the original sample company back.
  The demo's dates follow today's date, like the browser-only version. No scheduler is used.
- **If the database can't be reached** (paused, starting up, a network problem): the pages stay up and
  say "The demo data can't be reached right now", with **Try again**. Nothing is lost.

### Sign-in codes on the live demo

Before the role cards appear, visitors type a work email and get a 6-digit code by email
(`server/emailAuth.ts`). The server enforces it: without a confirmed email every API path except
`/api/health` answers `401 {"code":"email_required"}`, role headers or not.

- **Who can sign in:** any well-formed address that isn't at a common personal or throwaway mailbox
  (Gmail, Yahoo, Outlook.com/Hotmail/Live, iCloud, Proton, Rediffmail, Zoho Mail, Mailinator and similar;
  the list is in `src/lib/workEmail.ts`). There is no list of allowed companies, and phone numbers are
  not offered: sending SMS codes to Indian mobiles isn't free (it needs paid DLT registration).
- **The code:** 6 random digits, valid for 10 minutes and for one use, 5 tries. Asking again replaces
  the previous code.
- **After the code:** the server sets an HttpOnly, Secure, SameSite=Strict cookie
  (`__Host-leavedesk-email`) holding a random token. It lasts 12 hours; signing out ends it at once.
  Page scripts can't read it.
- **Limits:** one code per address per minute and 5 per hour; per network address, 20 code requests an
  hour and 30 code checks every 10 minutes; and 30 emails a day for LeaveDesk (the day starts at
  midnight India time). Over a limit, the page says how long to wait. Failed sends count toward the
  hourly and daily limits too; only the one-minute wait is lifted, so a visitor can try again at once.
- **Shared email budget:** Apps Script lets a Gmail account email 100 recipients a day (a Google
  Workspace account 1,500). The relay is meant to be shared by LeaveDesk, PayrollLite and TeamTalk at 30
  a day each, which fits a Gmail account and leaves 10 for tests. The limit is in two places that must
  agree: `LIMITS.perDay` in `server/emailAuth.ts`, and `dailyLimit` in the relay script (the unit tests
  check this). The three apps then can't run out together, and one app's visitors can't use up
  another's codes.
- **What is stored** (three small tables next to `leavedesk_state`, with Row Level Security on):
  `leavedesk_email_codes` holds a fingerprint of the address and of the code, the number of tries and
  the times; `leavedesk_email_sessions` a fingerprint of the cookie's token and the times;
  `leavedesk_rate_limits` counters keyed by fingerprints. The fingerprints are keyed SHA-256 hashes, with
  a key derived from the email service's secret (the relay secret), so the addresses can't be read back
  or matched against a list without it. No email address, code or cookie value is stored or logged.
  Expired rows are deleted. A new secret starts the fingerprints afresh: unused codes stop working and
  the hourly limits restart (the daily count doesn't).
- **Who sends the email:** a small Google Apps Script web app, `apps-script/code-relay.gs`, running in a
  Google account: a Gmail account made only for these codes is recommended (see
  [Which Google account](#which-google-account)). The API sends it the address and the code over HTTPS
  with a shared secret, and the script emails the code from that account, so Google sends and signs it
  as that account's address and nothing rewrites the From address. The script checks the secret,
  accepts one address and one 6-digit code at a time, and only ever sends this one fixed email, so even
  with the secret nobody can use it to send anything else. The script itself doesn't store or log
  addresses or codes. Google (as the email provider) handles each address and code to deliver them and
  may keep its own records of sent mail, so keep that account private. The email has no links or images.
- **Spam folders:** the page tells people to check the spam folder. A sender that Google signs as its
  own address is better than the earlier setup through Brevo, which replaced the From address with one
  of its own, but this is still a demo setup and not a product's email: some company mail systems may
  still file it as spam or hold it. For the long term, send from an authenticated company domain.

#### Which Google account

The relay sends every code from the address of the Google account it runs in, so use a Gmail account
made only for these codes, not a personal or work mailbox.

A company (Google Workspace) account also works, with three differences:

- Every code then comes from that work address, and replies go to its inbox, so ask the company first.
- The company's admin may not allow web apps open to **Anyone**. Then **Anyone** is missing from the
  access list, and the relay can't be used from that account.
- Its web app address looks like `https://script.google.com/a/macros/<domain>/s/…/exec`. If a private
  window that isn't signed in to Google gets a sign-in page there, try the same address without
  `/a/macros/<domain>` (`https://script.google.com/macros/s/…/exec`), and use the one that shows the
  relay's answer.

#### Setting up the relay (free, no card)

Use the account chosen above. Do this in a private window signed in to that account only: Apps Script
doesn't work well when several Google accounts are signed in at once.

1. Open https://script.google.com and choose **New project**. Name it, for example, `Sign-in code relay`.
2. Replace everything in `Code.gs` with the contents of `apps-script/code-relay.gs`, and save.
3. Choose `setUp` in the function menu and click **Run**. Google asks for permission to send email as
   the account; because the script is your own and not published, it shows "Google hasn't verified this
   app": choose **Advanced → Go to … (unsafe) → Allow**. `setUp` creates the secret (it never replaces
   an existing one).
4. Optional delivery test: put your own address between the quotes of `const TEST_TO = '';` (or leave it
   empty to email the account itself), save, and run `sendTestCode`. It sends one sample code
   (123456). Empty `TEST_TO` again afterwards.
5. **Deploy → New deployment → Web app**, with **Execute as: Me** and **Who has access: Anyone**. It must
   be exactly **Anyone**: with "Anyone with Google account" or "Only myself", Google refuses the API's
   requests (the log shows `RELAY_HTTP_401`), because the API isn't signed in to Google. Copy the **Web
   app URL**, which ends in `/exec`. (The test URL that ends in `/dev` only works for you, signed in.)
   Then open it in a private window that isn't signed in to Google: it should show
   `{"ok":true,"service":"sign-in code relay"}`. A sign-in page means the access isn't **Anyone**. A
   window signed in to the account shows the answer whatever the access is, so it doesn't prove this.
6. **Project Settings → Script Properties:** copy the value of `SECRET_LEAVEDESK`.
7. In Vercel, add `MAIL_RELAY_URL` (step 5) and `MAIL_RELAY_SECRET` (step 6) for Production, marked
   Sensitive, then redeploy (Vercel only gives new settings to deployments made after they are saved).
   Never paste them into a file, a commit or a chat.
8. Check `GET /api/health` shows `"email":"relay"`, then send yourself one code from the sign-in page.

Changing the script or its access later: **Deploy → Manage deployments**, select the deployment, click
the pencil (Edit), change what's needed (for example **Who has access**), set **Version: New version**,
then **Deploy**. That keeps the same `/exec` address. A brand-new deployment gets a new address, which
would then need updating in Vercel.

To use the relay for another app, add an entry next to `leavedesk` in the script's `APPS` list (its own
id, name and daily limit), run `setUp` again for its secret, and deploy a new version.

What the function log says when a code can't be sent (it never contains a setting, an address or a
code):

| Log line (`[leavedesk-api] sign-in email …`) | Meaning |
|---|---|
| `not_configured (RELAY_bad_secret)` | `MAIL_RELAY_SECRET` doesn't match the script's `SECRET_LEAVEDESK` |
| `not_configured (RELAY_not_set_up)` | `setUp` hasn't been run in the script |
| `not_configured (RELAY_HTTP_401)` | **Who has access** isn't **Anyone** (for example "Anyone with Google account"): Google refuses requests that aren't signed in |
| `not_configured (RELAY_HTTP_404)` | the `/exec` address is wrong, or that deployment was archived |
| `not_configured (RELAY_SIGN_IN_PAGE)` | Google answered with its sign-in page: the access isn't **Anyone**, or (a company account) the address needs `/a/macros/<domain>` removed |
| `not_configured (RELAY_NOT_JSON)` | the address answers with a web page instead of the script's answer |
| `daily_limit (RELAY_daily_limit)` or `(RELAY_quota)` | today's emails are used up (this app's 30, or the account's daily allowance) |
| `rejected (RELAY_bad_address)` | Google refused the address |
| `unavailable (RELAY_TIMEOUT)`, `(RELAY_send_failed)` | Google was slow or failed; trying again later usually works |

#### Brevo, the fallback

The demo first sent the codes through Brevo's free plan (300 emails a day) with a Gmail sender. Brevo
can't authenticate a free address, so it replaced the From address with one on its own domain (such as
`name@5000001.t-sender-sib.com`), and the codes didn't reach some company inboxes. That code is kept:
the API uses Brevo only when both relay settings are missing and `BREVO_API_KEY` is set (an API key from
**Settings → SMTP & API → API Keys & MCP**, not an SMTP key). Brevo only accepts a sender on a domain
whose DMARC policy is `quarantine` or `reject` after that domain is authenticated in Brevo with DNS
records. With Brevo, the log shows codes such as `BREVO_SENDERS_401_unauthorized` (the key isn't
accepted) or `BREVO_SEND_403_permission_denied` (transactional email not activated yet).

#### If the Supabase project is paused

Supabase pauses free-plan projects after about a week without database activity. The data is kept,
but the live demo shows "can't be reached" until the project is resumed:

1. Sign in at https://supabase.com/dashboard and open the organisation and the project.
2. Click **Resume project** and confirm.
3. Wait until the project shows as active again (usually a few minutes), then reload the live demo.

No paid plan or keep-alive service is needed. Visits to the demo query the database, which normally
counts as activity, so a demo that people use regularly shouldn't pause.

## Features

- **Sign-in (demo):** choose a role on a branded screen. It remembers the last role and returns you to
  the page you were trying to open. On the live demo, a work-email code comes first.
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
    http/             REST backend (fetch): the live demo's client, or any server with this contract
  hooks/              useApi / useMutation (loading, errors, refresh after changes)
  context/            Theme, auth (session), directory (employees and teams)
  components/         ui/ (Button, Card, Modal, Drawer, Table, Badge, …), calendar/, charts/,
                      layout/, leave/
  pages/              One file per route; every page except Login and Not found loads lazily
server/               The live demo's API (Node, runs as one Vercel function)
  api.ts              Function entry: the handler over Postgres, with the work-email gate
  handler.ts          Routes, input checks, per-tab demo role, daily reset, error answers;
                      runs each call through the same code as services/mock
  emailAuth.ts        Work-email codes, limits and the session cookie
  mailer.ts           Sends the codes through the Apps Script relay, or Brevo as a fallback
                      (fetch, no extra package)
  http.ts             Request and response helpers
  store.ts            Postgres storage (one JSON row, optimistic locking, TLS with a pinned CA)
                      and the sign-in tables
  memoryStore.ts      The same storage rules in memory, for tests and local checks
  supabaseCa.ts       Supabase's public root certificate
apps-script/
  code-relay.gs       The sign-in code relay, pasted into Google Apps Script (not deployed by Vercel)
build/vercel.mjs      The live demo's build (.vercel/output)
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

This section describes the browser-only version (`npm run dev`, `npm run build`). For the live demo,
see [The live demo's database](#the-live-demos-database).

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
`server/handler.ts` is a complete implementation of this contract (the live demo's API).

Requests send JSON with `credentials: 'include'` (cookie sessions: the live demo's work-email cookie),
plus the demo role of the tab in the `X-LeaveDesk-User` and `X-LeaveDesk-Role` headers (a server with
real accounts can ignore them). Errors are expected as a non-2xx status with this body:

```json
{ "code": "validation", "message": "These dates overlap another request.", "fieldErrors": { "from": "…" } }
```

`code` is one of `unauthorized`, `forbidden`, `not_found`, `validation`, `conflict`,
`insufficient_balance`, `unavailable` (the server or its database can't be used right now),
`email_required` (confirm a work email first), `rate_limited` (with `retryAfter` in seconds) or
`server`. A missing or unknown code is inferred from the status:

| Status | Code |
|---|---|
| 401 | `unauthorized` |
| 403 | `forbidden` |
| 404 | `not_found` |
| 409 | `conflict` |
| 400, 422 | `validation` |
| 429 | `rate_limited` |
| 502, 503, 504 | `unavailable` |
| anything else | `server` |

`fieldErrors` show inline under the matching form fields. A network failure becomes `network`. For
`network` and `unavailable`, pages show "The demo data can't be reached right now" with a retry
button, and a tab that can't check its sign-in shows a full-page message instead of a blank screen.

| Area | Method and path | `LeaveDeskApi` call |
|---|---|---|
| Auth | `GET /auth/demo-accounts` | `auth.listDemoAccounts()` |
| | `GET /auth/session` (401 = signed out) | `auth.getSession()` |
| | `POST /auth/session` `{ role }` | `auth.signIn(role)` |
| | `DELETE /auth/session` | `auth.signOut()` |
| Work email (live demo) | `GET /auth/email` | `emailVerification.status()` |
| | `POST /auth/email/code` `{ email }` | `emailVerification.sendCode(email)` |
| | `POST /auth/email/verify` `{ email, code }` (sets the cookie) | `emailVerification.verify(email, code)` |
| | `DELETE /auth/email` | `emailVerification.forget()` |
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
- The sign-in is kept per tab in `sessionStorage` (`leavedesk:http-session`), with the last choice in
  `localStorage` for new tabs. Signing out clears both.
- With `VITE_SHARED_DEMO=true`, the sign-in page asks for a work email and a code first
  (`emailVerification`), and signing out also forgets this browser's confirmation.
- With `VITE_SHARED_DEMO=true`, the shared-data notice is shown on the sign-in page, as a banner on every
  page (it can be hidden per tab), and under the leave reason and attachment fields.

## Tests

```bash
npm run lint         # oxlint with the React rules on src/, server/ and build/, 0 warnings allowed
npm run typecheck    # tsc: the app, the configs and the server
npm test             # Vitest: 107 unit tests: rules, balances, reports, CSV, the mock backend, the API,
                     # the work-email check, the mailers and the relay script
npm run build        # the e2e, a11y and screenshot scripts run against dist/, so build first
npm run test:e2e     # 133 checks in headless Chrome: every role and page, two tabs, phone layout
npm run test:a11y    # axe-core on 24 pages and open states × light/dark × desktop/phone, plus keyboard checks
npm run build:vercel # the live demo's build into .vercel/output (no database needed to build)
npm run test:shared  # 93 checks of that build in headless Chrome, with the API on an in-memory store
npm run test:all     # all of the above in order
npm run screenshots  # 56 images in docs/screenshots (14 pages × desktop/phone × light/dark)
```

None of these need a database or an email account, and none sends an email. The API tests
(`server/handler.test.ts`) run the real API handler over an in-memory store with the same locking rules
as Postgres: sign-in by role, apply and approve across roles, field errors, malformed requests, the
daily reset, two requests saving at once, the version check that avoids downloading unchanged data,
and the "database unavailable" and "not configured" answers. `server/emailAuth.test.ts` checks the
work-email gate with a mailer that keeps the codes: every data path refused without it, codes used
once, 5 tries, expiry, every limit, nothing but fingerprints stored, and sign-out. `server/mailer.test.ts`
checks the relay and Brevo requests, their error answers and which service the settings choose, against
a fake `fetch`. `server/codeRelay.test.ts` runs `apps-script/code-relay.gs` itself with Google's
services replaced by fakes (the secret, one address, the 6-digit code, the daily limits), and sends
through it from the relay mailer via a stand-in for `script.google.com` that answers with the same kind
of redirect Google uses. `npm run test:shared` serves
`.vercel/output` with the same routes as Vercel and checks the email step (personal addresses refused,
a wrong and a right code, the cookie, reloads, a second tab, sign-out, a confirmation that runs out),
the shared-data notice at phone, tablet and desktop widths, two tabs with two roles on one copy of the
data, and the "can't be reached" screens when the database is down, with axe-core on the new screens.

Against the deployed site:

```bash
BASE_URL=https://leavedesk-mu.vercel.app npm run test:live   # smoke check at today's real date
```

The live smoke check uses the real clock. It signs in with each role card, reloads deep links, then
applies for leave as the Employee and approves it as the Manager. On the live demo that request is
written to the shared data, which other visitors see until the next daily reset.

On the live demo the email step can't be automated (the code arrives in a real inbox). Run the check
with `LEAVEDESK_EMAIL=you@company.com`: it asks for a code and waits for you to type it in the terminal.
It sends one email and creates one sign-in.

`npm run test:e2e` only runs against the browser-only build: it pins the clock to 1 Dec 2026 and
expects each browser profile to have its own copy of the data, which isn't true on the live demo.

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
