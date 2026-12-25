# BusinessFlow 360 AI — Phase 2D: local sandbox entitlements

## Scope
Approved 26 December 2026: isolated test branch, local automated testing,
ordinary cancellation preserves the verified paid period, then read-only.
No real payments, no new PayPal sandbox subscriptions, no hosted database
migration and no deployment. All test customers, payment events, credentials
and subscription IDs are synthetic. The earlier Phase 2C subscription is not
reused or modified.

## Behavior
- Blank workspace creation and billing/trial screen stay available.
- One 14-day trial per owner; editing is allowed only in the bound workspace.
- Monthly payment confirmation requires matching server-bound provider ID,
  custom ID, plan, quantity, amount/currency, payment time, and a defensible
  period end; approval and activation alone do not enable paid access.
- A newer verified monthly payment can advance the paid-through date. The
  same payment timestamp or an older payment cannot extend it.
- Ordinary cancellation is terminal and retains ONLY the already-verified
  paid-through date. If there is no trusted prior payment evidence, there
  is no paid access. A cancellation webhook must agree with the provider
  subscription read; a temporarily stale active read is retried.
- Refund, reversal, payment failure, suspension and unexpected verified
  evidence enter sticky manual review and cannot grant edits, even if an
  unused or still-valid trial would otherwise exist. No automatic recovery
  from review or new checkout is provided.
- At the paid-through or trial-expiry instant, the database rejects
  workspace saves. Owner-only read access and existing export features remain.
  The browser status display checks periodically and on focus; a stale tab
  still cannot bypass the database guard. No CRM records are deleted.
- One-time/lifetime access, automatic resubscription, plan-specific quotas,
  delegated team access, refund resolution, and production readiness are
  intentionally not approved/implemented. All three monthly plans currently
  share the same workspace-wide editing entitlement.

## Implementation
006 migration adds verified payment time and cancellation state to the
private ledger, replaces the service-only recording RPC, exposes an
owner-checked entitlement RPC, and wraps the exposed workspace write RPC.
Original write functions move to the private schema with execute revoked.
New workspaces must start with blank data. Direct table writes remain denied.
No client-supplied access flag or browser success callback is trusted.
Existing monthly records lacking payment timestamp do not grant access
until new authoritative evidence is recorded.

The local build rejects hosted database URLs and all Vercel builds; Git
deployment configuration disables automated deployments for this branch
snapshot. The actual API is disabled: only an injected fake provider can
run the handler, and only with explicitly enabled local config. Checkout
buttons are disabled in the browser. Never apply 006 to any existing hosted
database or merge the branch before a separate release review.

## Reproduce (disposable local environment only)
```sh
npm ci
npm test
npm install --no-save --package-lock=false @electric-sql/pglite@0.6.4 playwright
node tests/subscription-pilot.cjs
node tests/entitlements-local.cjs
npx playwright install chromium
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_PUBLISHABLE_KEY=sb_publishable_TEST_ONLY npm run build
node tests/browser-entitlements.cjs
```

The isolated GitHub Actions workflow also exercises local Supabase Auth and
PostgREST using a disposable Docker stack, then destroys it. No GitHub
environment secrets are referenced. No cloud preview is required.

## Remaining before any release
Local tests do not establish real PayPal-to-CRM entitlement delivery.
A separately authorized signed-in sandbox checkout and webhook integration,
provider reconciliation (including platform retry and missed events), refund
review/recovery, pricing/plan quotas, and production migration/rollout review
remain. There is no scheduled background PayPal reconciliation in this
branch. No claim of production readiness is made.
