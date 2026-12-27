# BusinessFlow 360 AI — Phase 5A pre-launch verification

**Isolated branch only. Not a deployment or go-live authorization.** Phase 4C
baseline commit: `92f5d494b13782f0d877f7ccecb1d934a6cadace`; Git tree
`f674dc3b59350049fee20867bee23ad887d85146`. Application, API, server, dependency
lock, Vercel settings and migrations are byte-for-byte unchanged. See
`phase5a-release-manifest.json` for the reviewed inventory and SHA-256 hashes.

## What the verification checks

- All protected files and eight ordered SQL migrations; missing, altered,
  unexpected or symlinked source fails the gate.
- Repeat deterministic demo and disposable local builds, six assets per build,
  exact configurations and synthetic secret-canary rejection. The hosted build
  refusal, disabled billing and Vercel automatic-deployment block remain intact.
- Full previous SQL, functional, fictional business, accessibility, security,
  restore, concurrency, performance and cross-browser tests. The runner uses
  disposable local PostgreSQL/Supabase Auth/PostgREST, no hosted project.
- Local email confirmation and password recovery through the actual Auth service
  and Mailpit capture; no external mail. Verify unconfirmed login rejection,
  recovery-only view, password mismatch, rejection of old password and restoration
  of the same read-only workspace. Secrets, emails, tokens and URLs are not logged.
- Real local app/database lifecycle uses **simulated** provider responses only.
  No PayPal network, payment, new subscription, webhook or production credentials.
- Run `node scripts/phase5a-preflight.cjs` for the local release checks.
  The workflow on this branch runs the full checks; the decision remains NO_GO
  even if every automated job passes.

## Release decision: NO_GO for public sales

| Gate | Required evidence before public launch |
|---|---|
| Genuine provider lifecycle | Reconcile Phase 2E's previous incomplete checkout/cancellation cleanup using read-only provider status and transaction evidence; confirm genuine end-to-end payment, webhook verification, entitlement, ordinary cancellation and paid-through expiry in separately authorized sandbox testing. Earlier diagnostic webhook delivery and simulated lifecycle are not sufficient. Never blindly retry an uncertain payment. |
| Hosted staging | Explicit authorization, separate project, domain and environment, no existing production credentials or data. Verify actual hostname, HTTPS, CORS/CSP, auth redirects, account mail, provider callbacks, permissions, recovery and data export. Current source is deliberately not host-deployable. |
| Merchant and commercial | Confirm merchant ability to accept international recurring USD payments, onboarding/identity, payout account and country availability; decide which countries and legal business identity. Verify actual plan and currency/amount; no live transaction until separate approval. Starter $29/month is proposed owner-only pricing; $79/$149 plans and connected AI, gateways and team authorization are not implemented. |
| Legal and support | Owner-approved terms, privacy notice, cancellation/refund policy, tax and invoicing treatment, data-processing/retention and deletion procedures, support contact, support hours and incident handling. Obtain qualified jurisdiction-specific advice where applicable. Preview is not legal compliance. |
| Infrastructure and data | Inventory actual target projects, database schema, Auth users, data and backup options read-only after approval. Confirm expected migration history and hashes against this manifest; no blindly replayed SQL. Restore tested backup in a distinct environment (including Auth and non-CRM data as applicable), monitor health and define acceptable recovery point/time with owner. |
| Release approval | Separate explicit authorization for a reviewed production-ready source revision, any production configuration/credential changes, migration, hosting, DNS, live provider setup and merge. No automated passing status grants these permissions. |

## Configuration inventory (names only, no values)

Browser: approved target URL and public/anon key; never expose service-role
keys or provider client secrets. Hosted production configuration requires reviewed
changes to the local-only guards in a separately approved branch. Use
server-only payment credentials, verified webhook ID and authoritative plan IDs
for the relevant provider environment, with no client-supplied paid status.
Configure exact approved Auth site URL and redirect allowlist; real SMTP sender
domain and delivery testing require separate approval. Do not copy temporary
sandbox secrets into production, Git history or logs.

## Proposed release sequence — instructions for a later authorized operation

1. Freeze candidate commit, manifest and reviewed migrations; retain previous known
   good release reference, test results, and approval/owner records.
2. Complete remaining gates, review current actual infrastructure and create a
   distinct staging release after approval. Use fictional data only.
3. Review compatibility and migration order with target history and a restore
   rehearsal; establish verified backups, maintenance window, RPO/RTO and
   accountable operator. No destructive migration or restoration by default.
4. Verify staging signup, login, reset, owner isolation, currency, trial,
   payment/entitlements, cancellation/export and failure handling; review actual
   provider configuration and monitoring without live charges.
5. Only after an explicit release decision: review a production candidate and
   obtain permission for each necessary change before touching main or production.
   Deploy only an approved artifact, perform non-payment smoke checks, confirm
   health, authorization and billing disabled until separately activated.
6. Enable commercial checkout only after separately approved provider and policy
   gates. Observe webhook/reconciliation, errors, latency, backups and support.
   Never infer that a redirect or buyer approval alone means payment succeeded.

## Rollback and incident preparation

Stop advertising/sales and disable checkout via a reviewed server-side control
if an incident threatens customer or payment safety; do not delete records or
replay purchases. Preserve encrypted incident evidence, reconcile known provider
IDs and exact authoritative access dates, keep exports/read-only access where
safe, notify authorized operator and affected customers as appropriate. Verify
rollback compatibility with migrated database; a static rollback alone is not
safe after an incompatible schema change. Prefer a reviewed backwards-compatible
fix; if restore is necessary, obtain distinct approval and assess data loss and
replay/reconciliation requirements first. Restore to a distinct target before
cutover. Never restore over an existing production database during testing.

Previous automated native recovery covers CRM records and copied fictional Auth
identities, not a complete hosted Auth, storage, or disaster-recovery system.
Measure and document the real target's capabilities before launch.

## References to check when configuring a later authorized environment

- https://supabase.com/docs/guides/local-development/cli/config
- https://supabase.com/docs/guides/local-development/cli/config-formats
- https://supabase.com/docs/guides/auth/redirect-urls
- https://supabase.com/docs/guides/platform/going-into-prod
- https://supabase.com/docs/guides/auth/auth-smtp
- https://vercel.com/docs/project-configuration/git-configuration
