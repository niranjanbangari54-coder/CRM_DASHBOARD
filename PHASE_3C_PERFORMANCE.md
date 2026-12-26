# Phase 3C: isolated performance, scale, contention and recovery tests

## Scope and safeguards

Only the `phase-3c-performance-test` branch, based on verified Phase 3B snapshot. This branch is explicitly non-deployable. All customer, inventory, sale, expense, user and subscription-like entitlement records are fictional. Test-only local Auth users are generated on the ephemeral database. No hosted Supabase, real PayPal requests, payments, existing credentials, or production changes. The inherited regression uses a simulated payment provider; no PayPal subscriptions are created. GitHub-hosted runner workflow uses no deployment environment. Node network guard and browser request interception limit runtime calls to loopback. The dedicated Supabase stack is reserved only on a clean runner with a unique network, and cleanup checks disposal even on test failure.

## Workloads and regression gates

| Tier | Products | Customers | Sales | Expenses |
|---|---:|---:|---:|---:|
| Small | 100 | 100 | 300 | 100 |
| Medium | 500 | 500 | 1,500 | 500 |
| Large | 1,000 | 1,000 | 3,000 | 1,000 |

Each fixture includes opening stock and sale movements, independently checked money totals, and stock ledger balances. UI: Chromium loads the actual app in demo mode, navigates 12 times through six views, searches three times, records a fictional POS sale, reloads and verifies persistence, exports a JSON backup and validates its contents. Gates: initial load/reload <8 s; navigation p95 <5 s and max <8 s; search p95 <2.5 s; sale <5 s; backup <8 s. Timings include Playwright actions and assertion cost. API: eight local authenticated owners, three parallel save/read rounds (24 each), cross-owner denial, 12 competing same-revision writes (exactly one successful atomic revision increment and eleven explicit conflicts), manual fresh save after reread, sequential large record save/read. Gates: independent read/write p95 <10 s and max <20 s, contention max <30 s, large API save/read <20 s. These are deliberately conservative pilot regression budgets, not SLAs. Percentiles use nearest rank; small sample counts do not establish statistically reliable tail performance.

## Recovery

Two real browser sessions test first-writer-wins optimistic concurrency, unsaved draft download, explicit reload and manual re-entry. A controlled browser network failure blocks a save *before* it reaches the database; verify server data is unchanged, export the unsaved draft, reload and explicitly re-enter. A separate real PGlite PostgreSQL-compatible engine creates a full data-directory snapshot of an isolated database with all migrations and verifies the restored workspace hash, revision, entitlement, owner isolation, ledger, and ability to save. Oversize (>5 MB JSONB) and malformed data are rejected without changing the stored payload/revision.

## Interpretation and remaining work

The pilot persists each workspace as one JSON snapshot, capped at 5,000,000 bytes in database validation. It does not support unlimited growth, row-level simultaneous editing or automatic merging of two edits to a workspace. Whole-snapshot validation and full-table rendering may become slower with growth; use measured logs to decide on pagination, indexed relational storage, incremental updates and load targets before commercial release. Browser-local results do not include hosted network latency. Eight owners and twelve conflicting requests do not establish a production capacity number. PGlite snapshot recovery is not a hosted backup, point-in-time restoration or production disaster recovery exercise. Failure after database commit but before client acknowledgement, long-running soak/stress tests, failover, hosted capacity, monitoring and operational readiness, and independent real-user acceptance still require separate work. Retain CI logs as evidence; no production launch or real payment readiness is inferred from this phase.
