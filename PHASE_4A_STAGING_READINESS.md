# Phase 4A — isolated staging rehearsal

**Scope:** isolated `phase-4a-staging-test` branch based on verified Phase 3E commit `4d381c47da6c2d45046d93f87825aa346d2c53da`. No hosted project, production deployment, existing credentials or settings changes, main merge, actual PayPal operations, public tunnel or subscriptions. Use only fictional data, ephemeral local database, and simulated provider. This is a preparation and rehearsal, not a hosted staging environment or a commercial launch approval.

## Staging package and safety

- New rehearsal server binds only 127.0.0.1. It serves a strict six-file allowlist, validates the exact loopback database configuration and public key, refuses hosted flags, checks a SHA-256 manifest, rejects symlinks/extra files, and holds frozen verified bytes in memory. The manifest detects changes after preparation; it is not a signed trust root.
- Strict local CSP, no-store responses, no-index hint, restricted host and method, no server/API/SQL/secret file exposure, no checkout route. No-index is not authentication; the server is loopback-only. Liveness and readiness return only generic status, and readiness probes local Auth and REST; this is not full dependency monitoring or external TLS verification.
- Reuse the actual browser and Auth/PostgREST subscription integration under the frozen staging package with explicitly injected fake provider. Test pending/activation without payment, forged and unrelated events, duplicate event, fake USD 29 paid access, cancellation paid-through preservation, simulated expiry, read-only export, browser/backend write denial, and fake webhook removal.
- GitHub Actions explicitly selects this isolated branch, GitHub-hosted runner, locked dependencies, read-only contents permissions, no secret inputs, no deployment. Start only a new disposable loopback-bound stack, stop and verify resources on success/failure. Existing Vercel deployment and hosted-build blocks remain.
- Native CRM logical recovery drill: dump public and bf_private schema and data using native pg_dump from the disposable test DB, restore into a fresh separate database in that same disposable PostgreSQL instance using pg_restore. Copy only fictional Auth user IDs (no Auth passwords/tokens); recreate a minimal auth.uid test fixture for role checks. Compare every row across eight CRM tables; verify constraints, effective schema/table/function permissions for anon/authenticated/service_role, owner/outsider/anonymous access, expired subscription permissions and no source changes. Supabase-admin-owned default ACL entries are excluded from the CRM-only restore because the test DB owner cannot recreate platform defaults. Existing object ACLs are retained; the privilege comparison must pass. This does not certify the default grants for future objects or platform administration. The backup is kept in memory and never uploaded. Drop and verify the restore DB, then remove original runner containers/volumes/network. This is a native logical CRM restore, not complete Auth/Storage restore or hosted PITR, offsite disaster recovery, or failover.

## Run and evidence

Run the exact branch workflow. For the staging server's focused checks in a disposable local working copy:
```sh
npm ci
NODE_OPTIONS=--require=./scripts/phase2f-network-guard.cjs node --test tests/phase4a-staging.test.cjs
```
The native restore script requires a reserved GitHub-hosted runner stack, local container identity, and prior successful fictional expired-cancellation fixture. Do not execute against an existing database or hosted Supabase. The integrated workflow retains the Phase 3E full regression, browser acceptance, performance and dependencies audit. Review actual completed job results, not merely this documented plan.

## Hosted staging and release gate checklist (future, not authorized here)

| Gate | Required proof / decision before release |
|---|---|
| Separate hosted staging | Owner-approved provider/project, isolated secrets and migration inventory, no production data. Verify actual TLS, DNS, headers, Auth email and account recovery. |
| Real PayPal sandbox | Read-only verify former Phase 2E subscription cleanup and existing sandbox app status first. Earlier signed event diagnostic and failed Phase 2E are insufficient. Genuine provider-to-CRM payment, verified paid-through cancellation and expiry need a separately scoped, time-coordinated test. No retry of uncertain checkout; no secret copying into chat, no change to credentials without approval. |
| Migration rehearsal | Review checked-in 001–008, compare target history, preserve snapshot and review rollback compatibility. Hosted migration execution is not permitted here. |
| Recovery | Define RPO/RTO, retention and offsite backup; drill full hosted restore (including Auth and other relevant service data), reconciliation of billing events, failover and rollback. Native disposable CRM recovery is partial evidence only. |
| Launch safety | Complete Phase 4B manual security, physical device and extended load testing, then Phase 4C customer-facing feature, payment, policy and support readiness. No real payment, production DB/credential/setting changes or merge/deployment without separate approval. |

Stop if release hash or expected branch does not match, local resource guard fails, readiness fails, a credential canary appears, external network use is attempted, billing state is uncertain, records/roles differ after restore, or cleanup fails. Treat all failed/unknown gates as NO-GO. Never bypass a protective guard or use this workflow as a production deployment.
