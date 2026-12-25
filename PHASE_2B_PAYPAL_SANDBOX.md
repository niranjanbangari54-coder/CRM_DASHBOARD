# Phase 2B — PayPal sandbox checkout pilot

**Not ready for production.** The main deployment and existing Supabase projects must not be changed. The new code is sandbox-only and records test payment evidence, not real invoices or enforced paid access.

## Offers (USD)

| Plan | Monthly subscription | One-time order |
| --- | ---: | ---: |
| Starter | 29.00 | 299.00 |
| Professional | 79.00 | 799.00 |
| Business | 149.00 | 1499.00 |

Monthly uses the three existing sandbox plan identifiers. The server checks the current plan's product, active status, pricing, unlimited monthly cycle, zero setup fee and zero tax. Do not change the PayPal plans without checking the integration. One-time uses Orders v2 with server-selected USD amount and merchant. The existing 14-day Starter pilot trial remains independent, with no automatic billing or extra PayPal trial.

## Safety and setup

- Apply migrations 001–005 only to a **fresh isolated sandbox/test database**, never to the deployed CRM DB or Trinetra Sarees. Migrations 001–004 were recovered exactly and must not be rerun on the existing projects.
- GitHub Actions uses a disposable local Supabase instance and fake PayPal API responses. No account credentials, real data, PayPal transactions, remote database links, or cloud deployment commands are part of the tests.
- The browser config is opt-in and only enables sandbox controls in a non-production deployment with an explicitly matching isolated database URL. The API is disabled by default and always disabled in Vercel production, hard-blocks the existing CRM Supabase project and CRM production origin, and talks only to api-m.sandbox.paypal.com. The operator must still verify all configured URLs are for the isolated test deployment.
- If a separate hosted test environment is later approved, configure these settings on that deployment only (never put any values in source, chats, or public workflow logs):
  - Existing SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY: isolated test project URL and public key.
  - BILLING_SANDBOX_ENABLED=true
  - BILLING_SANDBOX_SUPABASE_URL: same isolated project URL.
  - BILLING_SANDBOX_SUPABASE_SERVICE_KEY: isolated project server-only secret/service-role key.
  - BILLING_SANDBOX_APP_ORIGIN: exact test site origin, no trailing slash.
  - PAYPAL_SANDBOX_CLIENT_ID and PAYPAL_SANDBOX_CLIENT_SECRET: sandbox application credentials.
  - PAYPAL_SANDBOX_MERCHANT_ID: sandbox business account merchant ID.
  - PAYPAL_SANDBOX_WEBHOOK_ID: webhook ID belonging to the sandbox application, pointing to the test server only.
- Webhook endpoint: POST /api/paypal-sandbox?action=webhook. Verification calls PayPal's verify-webhook-signature endpoint with the configured ID and transmission headers; payment evidence comes from PayPal GET resources, not browser return parameters.
- Subscribe to relevant BILLING.SUBSCRIPTION.* events (created, activated, updated, cancelled, suspended, expired, payment failed), PAYMENT.SALE.* (completed, refunded, reversed), CHECKOUT.ORDER.APPROVED/COMPLETED and PAYMENT.CAPTURE.* (completed, pending, denied, refunded, reversed), as available. Never use the existing CRM production URL.
- The local tests create fake users. For a real sandbox run, use the separate signed-in test workspace and PayPal sandbox personal buyer. After returning from checkout, explicitly verify/capture an approved one-time test order or verify a monthly test subscription.

## Design limits / before commercial launch

The private ledger stores one sandbox checkout per workspace, not a complete billing system. Retrying the same checkout reuses its server-generated PayPal request ID. A different plan, cancellation, refund, payment failure, ambiguous/old checkout, or mismatch requires manual review; no automated plan changes, credits, refunds, or renewal recovery are provided. This is intentionally conservative. The API does not log raw provider payloads or user details. Verified events with unrecognized identifiers return a retryable error for operator reconciliation; actual sandbox refund payload variations must be verified. Subscription payment evidence uses the last payment and next billing date, not a full transaction-level recurring invoice ledger. No feature entitlement or access lock is enforced, and confirmed means sandbox evidence only. Real PayPal API responses, sandbox payments, webhook receipts, Vercel preview routing, recovery flows and UI still need an actual isolated sandbox trial. Before live launch, complete transactional payment ledger/reconciliation, operational alerts, authorization/abuse and security review, cancellation/upgrade and entitlements policy, refunds, tax, commercial hosting and eligibility. No lifetime hosting or AI service promise is implied by one-time pricing.
