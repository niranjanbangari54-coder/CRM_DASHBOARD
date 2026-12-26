# Phase 2F — release readiness, not a production release

This branch is isolated from main. No new PayPal subscription, payment, webhook registration, credential changes, hosted database migration or deployment is authorized. The provider lifecycle uses only injected fake transport, fictional records and a disposable local database. The public billing endpoint is disabled. Hosted builds and Vercel Git deployment are disabled. Previous payment workflows and their executable one-shot scripts are absent from this branch; historical branches are unchanged.

## Implemented hardening
- Escape tested stored CRM quantity, stock and movement fields before HTML rendering; prevent inherited property lookup in navigation/actions, industry selection and product ranking; neutralize spreadsheet formula prefixes in exports.
- Validate exact webhook media type and encoding, size, object shape, certificate allowlist, signature header format and unambiguous routing. Reject invalid input before provider/database operations. These are targeted safeguards, not a comprehensive security certification.
- Add migration 007 (additive validation; no destructive data rewrite). Numeric types, bounded values and nested sales record structure are checked before writes, including legacy records when they are next saved.
- Fail closed for hosted builds, disable route and require explicitly fake transport in local integration, use loopback-only Node fetch guard for test steps. Browser tests intercept network requests. This is not an OS-level firewall.
- Automated tests cover SQL entitlements, malformed writes, owner isolation, local backup/restore, browser rendering, export, and mock provider lifecycle. CI uses a fresh runner and destroys only its reserved test resources. Dependency audit is a separate check; a green run cannot prove absence of vulnerabilities.

## Release gates — still required
1. Verify status and cleanup of the existing Phase 2E pending sandbox subscription separately, without creating another subscription; genuine end-to-end payment-to-access/cancellation remains unproven in that phase. Simulated provider evidence cannot replace it.
2. Build a reviewed production-only billing adapter, persistent verified-event journal and idempotency, authoritative paid-through reconciliation, retry/dead-letter handling, renewal/refund/chargeback/failed-payment policy; verify signature, plan and currency/amount against provider. No billing activation from this branch.
3. Confirm actual hosted migration inventory and legacy data compatibility; test migration and rollback on staging clone with synthetic data. Test production-style backup retention and recovery drills, roles and tenant isolation, quotas and access boundaries. Local backup restore is not a hosted recovery drill.
4. Review all CRM workflows, currency/tax/accounting edge cases, accessibility/mobile, integrations, load and error handling; review dependencies and secrets management, authentication/rate limiting and all input/output boundaries. Confirm data export/deletion and retention policy.
5. Prepare monitoring, health checks, incident alerts, support procedures, privacy/terms/refund policy, operational launch checklist and rollback. Confirm jurisdiction/business requirements independently.
6. Obtain distinct approval for staging/production settings, production credentials, database changes, real payment operations, release candidate review, merging, and deployment. Never merge this test workflow as-is.

Release recommendation: NO-GO until outstanding gates are evidenced. Read-only access after cancellation must begin only after the verified paid-through date; database and frontend controls are tested with simulation, not with live settlement.

## Reproduce
On a disposable runner, run the branch-specific GitHub Actions workflow. It uses pinned action versions, no environment or secret inputs, and no application deployment. Run status is the source of truth for CI results.
