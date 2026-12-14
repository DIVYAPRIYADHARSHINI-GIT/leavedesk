# Protected hosted HR preview — not deployed

This is a separate, fictional-data-only LeaveDesk recruitment preview. It is **not** an update to the public LeaveDesk project. It does not connect to the public database, use the public sign-in-code relay, include the paused Gmail pilot, send real emails, create real calendar events, or send admin alerts. Do not enter real candidate data.

## Confirmed target for preparation

| Area | Proposed setup |
|---|---|
| Web service | A separate **Render Free** Node web service, not a paid Render Preview Environment |
| Database | A **new** Supabase Free PostgreSQL project, with no imported or copied records |
| Cost | **$0 within free limits**, subject to account eligibility and available free capacity. Do not add billing details or select a paid upgrade. If either dashboard requires payment or has no available free capacity, stop. |
| Access | One reviewer initially. A native HTTPS browser sign-in protects the HTML, assets and recruitment API before the fictional role sign-in. The hostname can be reached; content cannot be loaded without the separate reviewer key. No public bypass link. |
| Availability | Render Free can sleep after 15 minutes idle, so the first request may be slow. Supabase can pause an inactive Free project. The simulated worker runs only while the service is awake. Neither is a production availability or delivery promise. |
| Release | A dedicated branch and a separate service, with Auto-Deploy off. No push to the existing live site's `main` and no changes to its URL, database, or relay. |

Sources: [Render Free services](https://render.com/docs/free), [Render web services](https://render.com/docs/web-services), [Render health checks](https://render.com/docs/health-checks), [Supabase Free pricing](https://supabase.com/pricing), and [Supabase Free project limits](https://supabase.com/docs/guides/platform/billing-on-supabase). Vercel's [Hobby terms](https://vercel.com/legal/terms) restrict Hobby to personal, non-commercial use; the existing Vercel project is not a target for this review.

## Verify locally now

```sh
npm run test:recruitment-preview
```

This builds a separate package under the ignored `.ld-hr/hosted-preview` directory, starts an owned disposable local PostgreSQL instance, and tests the actual preview assets and API in Chrome and over loopback. It needs no Render account, Supabase credentials, Gmail account, or calendar connection. The standard local demo still uses `npm run dev:recruitment` and is independent of this build.

**Local verification:** 21 checks passed, including rejecting unsigned pages, assets and API requests; rejecting an unmarked or live-like database; accepting only fixture bookings; and rendering the protected preview in Chrome. The live-site Vercel build output matched the earlier local build byte for byte. [Screenshot from the loopback test](screenshots/recruitment/hosted-reviewer-preview-local-test.png). No cloud account, proxy, or deployment has been tested yet.

The preview supports scheduling/rescheduling fictional examples, the in-app interview calendar, Copy invitation, and a manual `.ics` download. The hosted API accepts only the built-in candidate, role, and location combinations with blank notes, and uses a fictional reviewer display name. Fake provider receipts are not message delivery. Importing an `.ics` file is a separate, manual step and does not sync later changes.

## Provision only after separate approval

**Do not run these steps yet unless resource creation is explicitly approved. Do not share credentials in chat, in a Git commit, or in a screenshot.**

1. Create a **new** Supabase Free project dedicated to this preview. Check that a free slot is available. In that fresh project's SQL Editor, inspect and run [the preview-only database authorization script](../server/recruitment-preview/authorize-preview-database.sql), replacing the quoted `NEW_PREVIEW_PROJECT_REF` placeholder with the **new** project's reference. Do not run it on the live database. The script rejects a database with application tables in the public schema or an existing recruitment schema. The preview also rechecks the marker, project reference, and absence of live tables before running its migrations.
2. After the dedicated preview-branch push is approved, make a **new** Render Web Service from that branch. Use **Free**, Node 24, and **Auto-Deploy off**. Do not use the existing site, `main`, a production domain, or a paid Preview Environment. Keep the health-check path blank for Render's default TCP probe; no unauthenticated HTTP health route is needed.
3. Set these commands for that service:

   ```sh
   npm ci --include=dev && npm run typecheck && npm run build:recruitment-preview
   npm run start:recruitment-preview
   ```

   The first line is the build command; the second is the start command. The latter fails closed if the separate preview configuration or database approval is missing.

4. Set these variables **only in the new Render service's private environment settings**. Use the [Supabase Session pooler](https://supabase.com/docs/guides/database/connecting-to-postgres) parameters for the new project; the app uses TLS and port 5432. Do not copy any setting from the live project's connection or work-email relay.

   | Variable | What goes there |
   |---|---|
   | `HR_PREVIEW_ORIGIN` | The exact HTTPS origin of the new Render service, without a trailing slash |
   | `HR_PREVIEW_REVIEW_KEY` | A fresh random key generated privately with a password manager, 32–128 characters using letters, digits, `_` or `-`. Browser username is `reviewer`; this key is its password. |
   | `HR_PREVIEW_PG_PROJECT` | The new preview Supabase project's reference, matching the authorization marker |
   | `HR_PREVIEW_PG_HOST` | The new project's Session pooler hostname only |
   | `HR_PREVIEW_PG_PASSWORD` | The new preview database password, kept server-side |

   The preview refuses `DATABASE_URL`, Gmail/Brevo relay variables and `ADMIN_ALERT_EMAIL` instead of falling back to them. Keep the OAuth pilot source and notes, credential files, and local database directories out of the deployment branch.

## Checks after approved deployment, before sharing the URL

- Verify the hostname is distinct from the live LeaveDesk URL. In a signed-out browser, the page, an asset and the recruitment API must require the reviewer credential. If any are public, stop and fix the gate before sharing.
- Sign in privately as `reviewer`, then choose a fictional demo role to try a saved interview. No access to mailbox or calendar accounts is granted. The browser may remember the reviewer login while the window is open; use a private window and close it when done. To remove access, stop the separate service or rotate only its reviewer key.
- Verify the service only created the fictional tables in the guarded new database; check there are no live LeaveDesk environment variables in the new service. Use sample addresses and the simulated inbox only. Do not send real mail or import an event into a company calendar as part of verification.
