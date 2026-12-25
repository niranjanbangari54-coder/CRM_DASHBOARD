# Phase 2D local test evidence — 26 December 2026

All executed in a disposable workspace with synthetic payment data.

| Test suite | Local result |
| --- | --- |
| Original four migration/trial regression tests | PASS |
| Six migrations, private ledger, auth-role and workspace ownership / save guards in in-memory PostgreSQL | PASS |
| Mocked monthly payment, renewal, cancellation and expiry; forged, duplicate and late events; risk and trial fallback | PASS |
| Local-only build and no published secrets (3 automated checks) | PASS |
| Chromium browser with intercepted local API: login, blank onboarding, trial, record save, cancellation, expiry, disabled open edit form, read and JSON export, status outage | PASS |

The PostgreSQL tests use real SQL functions and roles in PGlite. The browser
suite uses the actual bundled Supabase JS SDK and intercepted responses.
PayPal responses and Auth HTTP responses are synthetic (no real cryptographic
or live PayPal test in this phase). The separate CI workflow is configured to
add local Docker-backed Supabase Auth/PostgREST checks. Its status must be
verified separately; this file records only the local executions.

Production main and hosted databases are outside the test scope. No live funds,
new PayPal test subscriptions, webhook registrations, Vercel deployments or
production migrations were requested or performed. Do not merge/deploy this
branch; an additional real sandbox integration test needs separate approval.
