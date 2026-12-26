# Phase 3D — scalability and operational readiness (isolated test branch)

Baseline: verified Phase 3C source tree. Branch: `phase-3d-scalability-test`. Hosted builds remain disabled. Do not deploy, merge, link a hosted Supabase project, supply real credentials, or create any real subscription/payment. Existing security/write entitlement rules remain authoritative. Apply the new migration only in the disposable stack.

## Implemented changes

- Fixed 50-record pages on products, customers, sales, invoices, inventory stock levels, payment records, finance expenses, POS product grid and alerts. First/previous/next/last and total count. Search runs over the entire list before pagination; navigation, search and date range reset the page. All exports, KPIs, stock/purchase logic and transaction searches still use the underlying full dataset. POS customer dropdown and several less-used modules are not paginated.
- Customer summaries aggregate invoice total and outstanding balance in a single pass per render, instead of scanning every invoice once for every customer. Bounded currency formatter reuse. No stale aggregate cache.
- Additive `008_phase3d_workspace_lookup.sql` indexes `(created_by, created_at, id)` to support existing owner-scoped ordered workspace discovery. No grants, policies, revisions or business records changed. Migration test installs it over an already-populated disposable database and compares exact data/revision before and after.
- Ambiguous cloud save: the existing recovery gate now offers **Check saved cloud records**. Performs one read-only, owner-scoped query (10-second timeout); confirms only if expected revision, metadata and entire JSON payload match the attempted snapshot and current draft. No automatic retry or overwrite. No confirmation if the expected state can't be proved; export draft, reload and review/re-enter manually. A confirmed match is proof of matching persisted state, not authorship of the write. Later revisions are deliberately not auto-reconciled.
- Workspace health in Settings: estimated UTF-8 compact payload size, early warning at 3.5 MB, confirmed/unconfirmed response counts, verified-by-read-back count and last successful check duration. In-memory, workspace-specific and reset at reload/sign-out. No external telemetry, no logs of customer records, Auth credentials or provider details. Exact DB JSONB size may differ; 5,000,000-byte server cap stays enforced.

## Verification and regression gates

Use only fictional records and local runtime calls. Re-run inherited functional, security, database, entitlement, simulated-provider and cross-browser acceptance suites. Re-run Phase 3C performance workload with same three tiers and timing budgets. Assert each paginated view contains at most 50 rows and reports the full count; traverse all 1,000 products without duplicates/loss; test final-page actions, search reset/no results, customer total & outstanding against independent calculation, full CSV export and POS cart continuity across pages. Retain the original transaction/ledger/persistence checks.

Actual isolated Supabase: eight independent owners, original 24 concurrent writes/reads and 12 competing same-revision writes; 20 additional rounds (160 writes and 160 reads), exact revision and payload verification every round, p95 <10 s/max <20 s. Finite repeated workload, not a multi-hour soak. Recovery covers stale conflicts, a request blocked before commit, a request forwarded once then response intentionally lost after commit, read-back with no resend, and the next ordinary save. Restore the disposable PGlite database with index, ledger, entitlement and independent hash. Confirm disposable Supabase network/containers/volumes removed. Record metrics from CI rather than invented estimates.

## Operational runbook for future staging (do not execute against production)

| Signal | Pilot threshold / response |
|---|---|
| Compact JSON estimate ≥3.5 MB | Export a verified backup; review capacity. No further scale claims or silent removal of data. |
| Server rejects oversized record | Do not increase cap or bypass validation. Export draft, compare saved state, plan relational migration/archive policy with owner. |
| Cloud response unconfirmed | Keep tab open, use read-only check. If exact match not proven, export draft; reload and manually resolve conflicting edits. Do not reissue unverified transaction. |
| API/navigation p95 above existing test budget | Block isolated readiness gate; inspect CI timing and dataset, profile before changing budgets. |
| Data/revision mismatch, outsider read/write, duplicate or lost record | Stop testing and investigate; code release blocked. Retain non-sensitive evidence. |
| Disposable cleanup failure | No further runs until exact local runner resources are verified removed; never delete an existing hosted project. |

Future staging needs independent user acceptance, load targets derived from expected tenants and transactions, realistic WAN latency, multi-hour soak, hosted monitoring/alert routing, backup/PITR and failover drills with agreed RPO/RTO, capacity quotas, and tested rollback. This branch does **not** deliver row-level relational record storage, automatic simultaneous field-level merge, production telemetry, hosted backup or production/payment readiness. The single JSON snapshot remains the write unit and read-back still fetches it; pagination improves rendering, not network transfer. No production rollout or unbounded capacity is implied.
