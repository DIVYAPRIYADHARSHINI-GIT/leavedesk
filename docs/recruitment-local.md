# Recruitment: local sandbox

This preview is for fictional data only. The public LeaveDesk demo still has its original work-email sign-in and selectable leave personas. It does not mount the recruitment API, start a worker, run the migrations, or authorize any access to staff or candidate records.

## Run locally

Use the project's existing Node dependencies and the `initdb` and `postgres` tools already on PATH. No additional npm packages or remote database are needed. In the LeaveDesk checkout, run:

```sh
npm run dev:recruitment
```

Open [the local recruitment workspace](http://127.0.0.1:4387/recruitment.html). The regular leave demo is also available at [the local home page](http://127.0.0.1:4387/); its local-only Recruitment link leads to a separate sign-in. Choose a fictional staff account, enter a fictional display name, and copy the code from the **simulated inbox** on the same screen. No mail leaves the computer. Stop the preview with Ctrl+C.

The runner owns a separate PostgreSQL process in the git-ignored `.ld-hr` directory. It opens an owner-only Unix socket, not a TCP database port, and listens for HTTP only on `127.0.0.1`. It never uses the project's live database settings. The demo keeps its data between restarts. Tests create a different local database, apply the same migrations, and retain the ignored scratch directory for inspection. Treat both databases as sample-only.

Optional, credential-free configuration for the local runner:

```sh
ADMIN_ALERT_EMAIL=admin-alerts@brightline.example npm run dev:recruitment
```

`ADMIN_ALERT_EMAIL` is a server-only setting. The example is also the fictional default; an empty value disables alerts. Non-`.example` addresses are rejected. There is no recipient picker and no value needs to be pasted into chat, source, or a public environment variable. The preview does not verify a real mailbox or accept provider credentials.

## Server permissions

| Operation | HR | Admin | Assigned interviewer | Other staff | Candidate / public |
|---|---|---|---|---|---|
| Schedule, edit, reschedule, complete or cancel | Yes | Yes | No | No | No |
| Read interview and restricted calendar | All | All | Only their assigned interviews, not the HR calendar | No | No |
| Read candidate email, private notes, delivery history or audit | Yes | Yes | No | No | No |
| Copy a sample invitation or download a calendar file for an upcoming interview | Yes | Yes | No | No | No |
| Receive an invitation, update, cancellation or reminder | Only if an intended recipient | Only if an intended recipient | Yes for their assignments | No | Candidate only |
| Configure Admin alerts | No browser access for any role; local operator only | | | | |

The server resolves permissions from the fictional staff directory on each request. The browser's leave role and headers have no effect. Receiving an interview email does not create or grant a staff account. Interviewers can see the candidate name, position, round, schedule, meeting information, and panel for their assignments, not contact or confidential fields.

## How it works

- **Interviews:** The two additive migrations under `server/recruitment/migrations/` keep interviews, assignments, audit, command deduplication, jobs and local verification separate from leave data. Civil input is converted from an IANA time zone (default **Asia/Kolkata**) into UTC instants. Nonexistent or ambiguous times at a daylight-saving change are refused. The HR calendar groups times in IST; the details keep the interview's own zone. `.example` candidate addresses and fictional HTTPS `.example` meeting URLs are required here. A meeting URL is entered by HR, not created by LeaveDesk.
- **Booking:** A transaction guards interviewer overlap, uses an idempotency key for repeated submissions and a revision for competing edits, and writes both the business record and any delivery intents. Notes-only edits do not resend notices. Audit rows record who acted and changed times without copying old notes.
- **Email:** Invites, updates, cancellations and reminders go to that interview's candidate and assigned panel, one message per recipient. A removed participant is only sent a cancellation if they were previously notified. An obsolete reminder is suppressed after rescheduling or cancellation. The default is **one reminder due 60 minutes before start**; the preference can turn it off. Bookings made with less than an hour of lead time do not send an immediate catch-up reminder, and a reminder missed until after the interview starts is suppressed. Internal notes are excluded. The existing OTP relay and its allowance are not used for this feature.
- **Worker:** The Node runner checks the durable outbox while the browser is closed. In the sandbox, accepted receipts and interview calendar event IDs are simulated in PostgreSQL. The fake mail adapter deduplicates by job ID; the fake calendar adapter updates the same ID after rescheduling. Known temporary failures have bounded retries. A failed operation does not delete or undo an interview. “Accepted (simulated)” is not actual provider acceptance or confirmed inbox delivery.
- **Calendar:** The HR Interview Calendar is separate from the leave calendar. The displayed calendar is LeaveDesk's own; no external calendar is connected. There is no OAuth, meeting creation or automatic recipient-calendar appearance.
- **Manual sharing:** As HR or Admin, open an upcoming scheduled interview and find **Manual sharing**. **Copy invitation** previews plain text and copies it only on request; if clipboard access is blocked, the browser selects the text for manual copy. **Download calendar file (.ics)** saves one [iCalendar](https://www.rfc-editor.org/rfc/rfc5545.html) event for manual import into a test calendar. Both omit the candidate email and internal notes. The file also omits attendee information and alarms. Neither action sends mail, talks to a calendar provider, or changes the booking. After a reschedule or cancellation, any already imported copy must be updated or removed manually; importing again may create a duplicate.
- **First observed verified sign-in:** After the fake mailbox verification and a successful session record, a uniqueness constraint allows just one alert job for a newly enrolled fixture identity. It contains the unverified, user-provided display name, verified fixture address, first observed successful sign-in time formatted in IST, and “Approximate city/country: Unavailable.” A pre-existing fixture enrollment has no historical date and does not trigger an alert. There are no visitor-page alerts, IP addresses, GPS data, or geolocation lookups.

## Before any private pilot

1. **Identity and privacy:** Use the organization's approved identity provider with validated stable subject and verified mailbox, plus an explicit, server-managed staff membership and role record. Approve organizer and Admin mailboxes separately. Restrict the HR service to the private deployment and remove the simulated sign-in. Obtain approval for collecting candidate information and sending email and first-login alerts; explain the use before sign-in. Do not broaden the public demo's “email only for sign-in codes” notice or use its role cookies for private HR work.
2. **Retention proposal:** Confirm with the organization: remove candidate contacts, meeting links, and HR notes 90 days after completion or cancellation; purge finished delivery payloads after 30 days; retain only the audit and deduplication markers needed for an agreed period. Limit access, protect backups, and design deletion requests and operator change controls before accepting real records. These retention periods are proposals, not automated cleanup in the sandbox.
3. **Scheduling and mail:** [Vercel Hobby Cron Jobs](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) do not run more often than daily; [Vercel Hobby Schedules](https://vercel.com/docs/schedules/limits) have a 15-minute minimum interval. [Supabase Cron](https://supabase.com/docs/guides/cron) can schedule a one-minute tick, but it is not provisioned or verified for this service. Verify availability, restrictions, quotas, delays and cost before choosing. A tick is not an inbox delivery promise. Keep real candidate mail separate from OTP sending, use a narrowly scoped provider, and select a provider with safe idempotency or retain an explicit uncertain state for timeouts. Do not blindly retry ambiguous sends. Confirm rate limits and permitted recipients and send only agreed tests to consenting mailboxes.
4. **External calendar:** The provider decision is deferred. Once selected and approved, connect only the authorized organizer and a dedicated calendar with the minimum scope. Protect tokens on the backend. Persist the provider event ID, reconcile uncertain creates, and update or cancel the same event and attendee list. Coordinate provider notices with LeaveDesk mail. Recipients' calendar settings and acceptance can affect whether an invite is displayed. Meeting links require separate, tested provisioning.

**Live-data impact now: none.** No public route, authentication migration, cron, mail-provider settings, calendar resources, or database migration is applied to a live service. For a future private deployment, review the additive schema, production identity reconciliation, retention/rollback, and any deliberate changes to how verified addresses are used before running a migration or connecting a provider.

## Verification commands

```sh
npm run test:recruitment         # local PostgreSQL/HTTP tests plus Chrome and axe checks
npm run test:recruitment -- --api-only
npm run test:all                 # existing lint, types, unit, leave browser and shared-demo checks
```

Run the regression commands without a `BASE_URL` override to keep them local. Do not run the existing live smoke script for this sandbox.

## Local results and review notes

- Final lint and TypeScript checks passed, and 191 Vitest tests and 12 standalone frontend tests passed.
- 107 recruitment checks passed using PostgreSQL and Chrome, including 14 axe scans. The checks cover simultaneous verified sign-ins, assignment restrictions, booking conflicts, idempotent retries, a forced outbox rollback, civil time and DST, updates to the same fake calendar event, cancellation, provider failures, responsive screens, and reminder processing after Chrome exited. For manual sharing, Chrome verified the copy and its fallback, the `.ics` download and its time range, and that neither action made an API call. No external calendar import was tested.
- Existing LeaveDesk regressions passed: 133 browser workflow checks, 102 accessibility/keyboard checks, and 93 shared-demo checks. Both production builds compiled locally. Neither production browser bundle nor the Vercel API bundle contains the recruitment preview or its routes.
- **Fixed during verification:** The form initially forced IST. It now offers an IANA time-zone field, uses the same civil-time conversion as the API, displays the booked zone as well as IST, and does not change the zone when editing notes. The local runner also uses the current Vite option to disable environment-file loading.
- **Open / deliberately deferred:** External calendar and mail delivery, real user verification and organizer authorization, production scheduling limits for the eventual private project, organizational approval, and retention enforcement. Location remains unavailable. The worker must be running for simulated reminders to be processed; overdue jobs are checked when it restarts.

### Screenshots from Chrome

- Desktop light: [interviews](screenshots/recruitment/interviews-desktop-light.png), [schedule](screenshots/recruitment/schedule-desktop-light.png), [details](screenshots/recruitment/details-desktop-light.png), [copy invitation](screenshots/recruitment/manual-invitation-desktop-light.png), [calendar](screenshots/recruitment/calendar-desktop-light.png).
- Mobile dark: [interviews](screenshots/recruitment/interviews-mobile-dark.png), [schedule](screenshots/recruitment/schedule-mobile-dark.png), [copy invitation](screenshots/recruitment/manual-invitation-mobile-dark.png), [calendar](screenshots/recruitment/calendar-mobile-dark.png).
