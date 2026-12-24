# Phase 2A — subscription pilot

## Included
- Server-owned USD monthly plan catalog: Starter $29, Professional $79, Business $149.
- One explicitly started 14-day (336-hour) Starter pilot trial per signed-in owner, assigned to one workspace. Retrying the request does not extend it.
- Trial status and expiration calculated by PostgreSQL, with the status visible in Subscription plans. Refresh or revisit the page for a current status.
- Owner-checked RPCs; catalog and trial tables are private and deny direct access to normal users. The browser does not submit prices, expiry or paid status.
- Existing Phase 1 workspace data, authentication, manual POS and demo are unchanged.

This is **not** subscription charging, paid feature enforcement, team permissions,
or production access control. Other plans and their advanced features are proposed.
Trial expiry does not restrict existing pilot access. Account-based trial uniqueness
does not prevent a person creating a new account; account abuse controls are future
work. No payment details are collected.

## Before merging
1. Back up the dedicated BusinessFlow 360 AI test database / export existing sample records.
2. In Supabase SQL Editor for the same project, create a new query and run the entire
   `supabase/migrations/004_subscription_pilot.sql` once, after migration 003.
   It is one transaction, creates only new tables and functions, and does not
   change the previous workspace records or RPCs. Do not rerun 001–003.
3. Confirm success. If any error appears, stop and inspect it; do not merge yet.
4. Test on a preview deployment with the correct public test project environment
   configuration. No secrets are required. Vercel production must remain unchanged
   until the preview and migration are checked.
5. Open Subscription plans in a signed-in test account, verify the three USD prices,
   and start a trial only on the workspace intended for testing.
6. Reload and use another browser with the same test account. The trial end date
   must match. A second workspace of the same owner must say the trial was used.
   A different account must not see the first owner's trial and can start its own.
7. Confirm the product and customer dashboard is unchanged. Paid billing buttons
   must remain disabled. Merge only after these checks.

If the migration is not installed, the new billing screen will report status
unavailable, with the rest of the original pilot still accessible.

## Tests performed in development
- Existing Node build tests: 2 passed.
- PostgreSQL-compatible PGlite 0.6.4: Phase 1 fixture and migration 003 followed by
  004 on populated sample data. Prices, 14-day duration, repeated start without
  extension, same-owner second workspace, independent owner, direct write
  denial, anonymous/cross-account denial, simulated expiry and continued pilot
  save passed. Test: `tests/subscription-pilot.cjs`; run with PGlite 0.6.4
  installed in a local test environment and available to Node's module resolver.
- Browser test using the real bundled Supabase SDK against mocked HTTP responses:
  demo, signup, reset request, login, onboarding, persistence, trial start/reload,
  unavailable billing RPC recovery, disabled paid buttons, conflict export and
  logout passed. Actual Vercel deployment and Supabase project still require
  live validation. The database fixture approximates the original foundation, not
  a copy of the live project.

## Next phase
Choose a payment provider that supports the business and international SaaS
subscriptions, then implement a server-side checkout session, signed/idempotent
webhook processing, trusted subscription records and server-side access
enforcement with an explicit expiry and data retention policy. Only after those
tests and the commercial hosting, privacy and operational requirements are met
should real customers or payments be enabled.
