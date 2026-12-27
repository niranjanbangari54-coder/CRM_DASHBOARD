# Phase 3E — isolated release-readiness candidate

Baseline: Phase 3D verified tree. Branch: `phase-3e-release-readiness-test`. This is a **test candidate, not a production release**. All application data in automated tests is fictional; no PayPal requests, real money, existing database, hosted project, credential inputs, deployment, or main-branch merge are permitted. The sole active workflow triggers on this exact branch in the named repository. Git deployment and hosted builds remain disabled.

## Changes
- At widths up to 700px, the navigation drawer is hidden and inert when closed. The background is inert while open; a visible close control, backdrop, Escape, focus containment and return are provided. Navigation announces the current page and moves focus to its heading.
- Mobile global search is available via a dedicated button; Escape closes it. Existing desktop search and Ctrl/Cmd+K remain available. Theme toggle exposes its pressed state. Dialogs isolate their underlying controls, trap keyboard focus among visible controls, preserve the original focus target where possible, and expose validation errors as alerts.
- Improve foreground contrast in light and dark themes, wrap long record text, keep wide tables independently scrollable with keyboard-accessible named regions and column headers, scale modal and touch controls for narrow screens, and respect reduced-motion settings. Existing workflows and business rules are retained.
- Vercel declaration additionally prohibits frames, workers, media, manifests and the Payment Request capability. Local-browser tests serve the actual declared global headers. Hosted builds are still deliberately blocked; this is a candidate configuration review, not evidence of headers on a deployed host.

## Reproducible test gates
The Phase 3E workflow is credential-free and uses pinned Actions, read-only contents permission and separate fresh GitHub runner jobs. It retains Phase 3D business logic, local database/Auth, eight-owner concurrency, lost-response recovery, independent restore, subscription/entitlement simulation, dependency audit and performance suites. The new checks assert:
- 20 navigation routes at 320, 390, 768 and 1280 CSS pixels in both light and dark mode, per Chromium/Firefox/WebKit (480 route/theme/width combinations if all three jobs succeed). No document, main or topbar horizontal overflow; independent table/kanban scrolling is intentional. Check visible interactive labels and six representative core color contrast pairs at at least 4.5:1 per theme.
- Keyboard-opened mobile drawer, closed drawer/background inertness, Escape focus return; mobile search; dialog focus containment, Escape and original control focus return. Mobile fictional business/product/manual sale, correct stock, workspace backup and persisted state after reload.
- Browser receives declared headers and actually blocks inline script execution and iframe embedding. Static build checks reject covered hosted flags, non-loopback endpoints and privileged keys, include only six approved assets and no credential canaries, and confirm billing disabled. Each test uses a loopback server; external browser requests are intercepted, and the Node fetch guard blocks non-loopback requests. This is not an OS-level firewall or independent penetration test.

Reproduce locally on a disposable working copy after installing locked app dependencies and pinned test browser tooling:
```sh
npm ci
npm install --no-save --package-lock=false playwright@1.62.1
npx playwright install chromium
NODE_OPTIONS=--require=./scripts/phase2f-network-guard.cjs node --test --test-concurrency=1 tests/build.test.cjs tests/phase3e-release.test.cjs
NODE_OPTIONS=--require=./scripts/phase2f-network-guard.cjs node tests/phase3e-browser.cjs
```
Use the branch-specific Actions run and job logs as the authoritative record for the full suite; a planned check is not a passing result.

## Remaining commercial-launch gates (NO-GO until evidenced)
| Area | Required evidence before public commercial launch |
|---|---|
| Genuine billing | Phase 2E full signed provider event → database entitlement → cancellation → verified paid-through expiry was not demonstrated end-to-end. Earlier genuine registered sandbox webhook evidence was diagnostic only; separate Phase 2E run failed. Confirm existing sandbox cleanup independently (no new subscription in Phase 3E). Build and review live adapter, journal/idempotency, reconciliation, retries, failed payment/refund/dispute policies. Merchant checkout is also disconnected. |
| Production isolation | Verify actual staging/production migration inventory, owner/tenant isolation and legacy compatibility; production-style Auth email delivery, rate limiting, key handling and secure configuration; real employee roles/invites/authorization (current team module is record-only). No hosted project changed here. |
| Performance & recovery | Define tenant/transaction SLA, validate expected load and multi-hour soak under realistic network latency; review JSON snapshot size ceiling (5 MB) and relational migration plan. Document and drill hosted backup, PITR, restore, failover, rollback and RPO/RTO. Disposable restore does not prove hosted recoverability. |
| Security & accessibility | Independent security review, abuse/load tests against approved staging, dependency and secret review, physical phone/tablet test, actual assistive-technology and manual accessibility assessment. Automated viewport/label/contrast tests are targeted, not WCAG conformance certification. |
| Features & commercial promises | Confirm supported workflows against actual pilot customer requirements. AI assistant is local rules, not connected AI; product tiers, live integrations, team permissions, marketing delivery and specialized industry engines must not be marketed as enabled. Review international tax/accounting, localization and data-protection obligations with qualified reviewers. |
| Operations | App/domain/TLS in staging, support and incident ownership, monitoring/alerting, privacy/terms/refund and retention/deletion policy, privacy-safe analytics, approved customer acceptance, and explicit launch approval. |

## Future rollout runbook (planning only)
1. Freeze an approved immutable release candidate; review diffs, migration compatibility, secrets, CI and rollback evidence. Do not merge this isolated test workflow into main.
2. Obtain separate staging scope/approval. Use a separate project/credentials and fictional data; confirm backups and restore, migration order, validation, observation and explicit rollback criteria.
3. Obtain business owner sign-off for functionality, pricing, accessibility, security, billing, support and compliance. Treat failed/unknown gates as blocking. Do not advertise unavailable features.
4. Obtain distinct approvals for production changes, credentials, payments, merge and deployment. Design a supervised release and rollback plan; verify production-specific configuration only within that future authorization.

Stop on any cross-tenant access, unexpected provider request, incorrect totals or duplicated/lost data, restrictive-header regression, failed cleanup, or unexpected Git ref change. Retain sanitized evidence; do not bypass guards or retry a transaction of uncertain outcome.
