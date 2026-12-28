# Phase 6B — Multi-business workspace architecture

Status: implementation branch; architecture/documentation checkpoint  
Branch: `phase-6b/multi-business-workspaces`  
Base: `main`  
Scope: one user account can access multiple independently isolated business workspaces.

## 1. Decisions

- One authenticated account may own or be a member of multiple businesses.
- Every business has a separate workspace and its own operational data.
- A user's role is assigned per business membership; roles do not automatically carry across businesses.
- Workspace selection is an explicit UI context. The server must independently authorize every request against the selected business.
- No cross-business data sharing is implied.
- Subscription model: hybrid account-level plan with included workspace allowance and paid additional-workspace capacity.
- Proposed initial workspace allowances (commercial values require product/pricing validation): Starter 1, Professional 3, Business 10, Enterprise custom.
- Existing production, live payment, hosted resources, credentials, and the `main` branch are out of scope.

## 2. Existing-repository findings and migration gate

The repository currently contains:
- `supabase/migrations/003_cloud_workspace_pilot.sql`
- `supabase/migrations/004_subscription_pilot.sql`

The repository tree reviewed for this phase does not contain the prerequisite migration files 001 and 002 described in the existing README. The README describes those migrations as already executed in the owner's Supabase project, but their SQL source is not present in the repository tree reviewed here.

**Do not create or apply a production migration until the complete 001/002 SQL source and the actual deployed schema are recovered and reconciled.** The existing pilot stores a business workspace as a versioned JSON document. The Phase 6B normalized model must be additive and carefully mapped; it must not assume undocumented columns or silently replace the current pilot.

## 3. Target identity and workspace model

### Core tables

| Table | Key fields / purpose |
|---|---|
| `profiles` | Authenticated user profile; one row per auth identity |
| `businesses` | `id`, `name`, `slug`, `created_by`, lifecycle status |
| `business_settings` | One row per business; country, locale, timezone, base/reporting currency, tax and invoice preferences |
| `memberships` | `business_id`, `user_id`, `role_id`, status; unique business/user pair |
| `roles` | System or business-scoped role definitions |
| `permissions` | Stable permission identifiers |
| `role_permissions` | Role-to-permission mapping |
| `invitations` | Business-scoped, expiring invitations with hashed token and accepted/revoked state |
| `audit_logs` | Server-written, append-only business activity events |

### Business-owned records

Every business-owned table must carry a non-null `business_id` and have a foreign-key/unique-key strategy that prevents cross-business references. The initial domain model includes:

- Catalog: `categories`, `products`, `product_variants`
- Inventory: `warehouses`, `inventory_balances`, `stock_movements`, `stock_reservations`
- CRM: `customers`, `customer_contacts`
- Commerce: `orders`, `order_items`, `sales_transactions`
- Finance: `invoices`, `invoice_items`, `payments`, `refunds`, `expenses`
- Operations: `purchase_orders`, `goods_receipts`
- Billing: account-level `subscriptions`, `subscription_events`, and workspace entitlement/usage records as needed

Use composite constraints where a child record references a parent (for example, an order item must reference a product in the same business). RLS must validate active membership and required permission, not merely compare a client-supplied business ID.

## 4. Authorization rules

- A user may have different roles in different businesses.
- Initial system roles: Owner, Admin, Manager, Accountant, Salesperson, Inventory Staff, Viewer.
- Only an Owner can transfer ownership or manage account-level billing, subject to an explicit recovery/ownership-transfer workflow.
- Admin cannot transfer ownership by default.
- Removing a membership revokes access to that business only; it does not delete the user's profile or memberships elsewhere.
- Invitation acceptance must bind the verified authenticated user to the invitation's business.
- All authorization checks are server-side and database-enforced. Client-side hiding is UX only.
- Service-role credentials must never be exposed to browser code.

## 5. Financial transaction boundaries

A sale must be created through a trusted database transaction or server-side command:
1. Authenticate the actor and authorize the business and permission.
2. Validate product ownership, price, tax configuration and stock.
3. Calculate line totals, discounts, taxes and grand total on the trusted side.
4. Create the sale/order and immutable item/price/tax snapshots.
5. Record payment state separately from the sale.
6. Apply stock movements according to the chosen fulfilment/payment policy.
7. Issue invoice numbering under a concurrency-safe business-scoped sequence.
8. Append audit events.
9. Commit atomically; rollback all related writes on failure.

Use idempotency keys for sale creation, payment webhooks and stock application. Store currency and exchange-rate snapshots on the transaction. Refunds and corrections are compensating records; do not rewrite historical transactions.

Payment provider webhooks must be signature-verified and idempotent. Browser return URLs are not proof of payment. No live payment integration is part of this branch checkpoint.

## 6. Inventory invariants

- Inventory is business- and warehouse-scoped.
- Stock movements are append-only for normal application roles.
- Balances are derived/maintained transactionally from movements.
- Duplicate order processing cannot deduct stock twice.
- Negative stock is disallowed unless a business-level backorder policy explicitly permits it.
- Every manual adjustment requires actor, reason and timestamp.
- Reservations have expiry/release semantics.

## 7. Hybrid subscription and workspace entitlements

The account subscription grants a plan-level workspace allowance. Additional workspaces can be purchased as add-ons. The server computes entitlement; the browser cannot grant plan access.

Proposed product limits (not final commercial pricing):
- Starter: 1 workspace
- Professional: 3 workspaces
- Business: 10 workspaces
- Enterprise: negotiated allowance

Entitlement model must define:
- subscription owner/account identifier and plan
- included workspace quantity and purchased add-on quantity
- active/trialing/past-due/canceled states
- grace period and renewal boundaries
- behavior when workspace count exceeds allowance (never silently delete or lock existing business data)
- upgrade/downgrade proration policy
- webhook event ledger and idempotency
- account owner billing permissions

Paid entitlements remain disabled until a verified payment provider, webhook processing, reconciliation and server-side entitlement tests exist.

## 8. International data rules

Each business independently configures country, timezone, locale, currency, tax mode and invoice sequence. Transactions preserve original currency, amount, exchange-rate value/source/time and reporting-currency equivalent. Historical transactions are not recalculated using current exchange rates. Tax and invoice rules must be jurisdiction-specific and reviewed before enabling sales in a country.

## 9. Migration and rollback sequence

No migration is applied by this documentation checkpoint.

1. Recover exact 001/002 SQL and the current deployed schema; compare with 003/004.
2. Take and verify a backup; document restore point and recovery owner.
3. Create a schema/data mapping from the existing JSON workspace format to normalized business records.
4. Build migration scripts with explicit preconditions, transactional DDL where supported, and resumable/idempotent data backfill.
5. Rehearse against a disposable database populated only with synthetic fixtures.
6. Verify row counts, totals, foreign keys, RLS isolation, membership revocation, role checks and idempotency.
7. Run dual-read/verification only if designed and time-bounded; define the authoritative write path.
8. Define rollback triggers, data reconciliation, and restore procedure before any production change.
9. Require explicit approval before applying anything to a hosted or production database.

## 10. Required implementation gates

- [ ] Recover missing 001/002 migration source and reconcile deployed schema.
- [ ] Confirm whether business workspaces are currently represented in `workspace_data` and identify exact JSON shape/version.
- [ ] Finalize account identity and business ownership constraints.
- [ ] Finalize role-permission matrix and invitation lifecycle.
- [ ] Finalize order/payment/stock timing and tax calculation policy.
- [ ] Finalize subscription provider, webhook contract and downgrade behavior.
- [ ] Write migration + rollback scripts only after the above are resolved.
- [ ] Run synthetic database tests and security tests.
- [ ] Independent review before staging or production approval.

## 11. Explicit non-goals for this branch checkpoint

- No merge to `main`.
- No production deployment or hosted database mutation.
- No real payment calls, provider credentials, or billing activation.
- No customer data migration.
- No changes to Vercel, Supabase project settings, DNS, secrets or SMTP.
