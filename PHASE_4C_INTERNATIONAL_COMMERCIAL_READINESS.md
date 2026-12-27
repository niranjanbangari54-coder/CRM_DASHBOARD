# Phase 4C — International commercial readiness (isolated test only)

**Not a release authorization.** No real payments, new subscriptions, production changes, credential changes, deployments, or merge into main. Use fictional data only. Phase 4B is the source baseline; its security, entitlement, backup/restore and browser tests are retained. Run this branch's workflow on a disposable GitHub-hosted runner; no hosted Supabase/PayPal connections or environment secrets. The build still rejects hosted deployment environments and non-loopback database URLs.

## Customer experience and product boundaries

From account access, open **View plans and product overview**, inspect the proposed plan comparison, trial/access explanation, international workspace setup and support FAQ. Explore the sample demo or return to account access. Configured local test accounts can use the registration path; the public preview is not a signup/paywall bypass. The browser contains no new tracking or external assets. The demo and cloud subscription screens reuse the same proposed USD catalog and fail closed if the server's plan codes, labels, currencies or amounts disagree.

| Proposed tier | USD/month | Current availability |
| --- | ---: | --- |
| Starter | 29 | Owner-only trial/pilot: products, manual stock/POS/receipts, CRM, expenses, reports and exports |
| Professional | 79 | Planned only: advanced CRM, team authorization, connected AI, marketing/integrations |
| Business | 149 | Planned only: multi-location operations, advanced inventory/API, support and knowledge base |

Do not sell Professional/Business, white label, connected AI, live gateways or priority support as available functionality. No one-time offer is approved. Trial is one 14-day Starter test trial per eligible owner. The entitlement design preserves paid access until verified paid-through date after ordinary cancellation; expiry is read-only, with existing data/exports accessible while the workspace remains available. No real paid service is enabled. The new copy does not change subscriptions, entitlement calculations, data model or existing credentials.

Record currencies: USD, GBP, EUR, CAD, AUD, AED, SGD, INR, JPY, NZD. English interface, single record currency per workspace, currency locked after money records exist, JPY formatted in whole yen. No FX, tax registration, country-specific invoicing, localization or regional payment processing guarantee. All proposed subscription prices in USD, independent of record currency.

## Draft customer documents — NOT final or published

Before a customer sees a real offer, fill the placeholders and obtain appropriate legal/accounting review. No legal name, address, support inbox, jurisdiction, refunds, retention period, service SLA, refund deadline, or privacy compliance claim has been invented.

**Terms of service draft:** Supplier [legal seller name, registered address and verified support contact]. Service [final approved plan and limits, countries, charges including any applicable tax, billing interval, renewal disclosures, consent and cancellation instructions]. Authorized users must have permission to enter their business records and protect account credentials. Product limits and availability must be stated accurately. No guarantee of tax accuracy, card processing, AI advice or business outcomes. Describe service availability, data export, termination, retention/deletion, complaint escalation, applicable law and mandatory rights after legal review. Explicitly disclose that ordinary cancellation ends renewal and preserves access through verified paid-through date, followed by read-only access. Separate rules required for failed/disputed payments and refunds. [Effective date/version and consent mechanism].

**Privacy notice draft:** [Legal entity, contact, applicable privacy roles and territories]. Test demo stores sample records in local browser storage; configured pilot authenticates account email and stores business profiles/records in the local test database. A production notice must accurately document the final providers/locations and purposes for authentication, account records, business data, transaction identifiers and logs; lawful bases and processor arrangements; data recipients/transfers; retention/deletion; security measures and incident process; access/correction/deletion/export requests and applicable rights/complaints. No actual privacy request channel or production retention policy has been configured. Confirm controller/processor roles for customer-uploaded personal data, any required DPA, subprocessors and cross-border transfer mechanisms. No analytics or marketing tracking was added by this change.

**Refund/cancellation draft:** [Actual final price, renewal, support contact, request process, eligibility, timing, handling and statutory rights]. During pilot testing no real payments or refunds occur. For future sales, clearly disclose the distinction between cancelling renewal and requesting a refund. Do not promise automatic refunds, immediate refunds, or paid access after refunded/disputed funds. Confirm the final provider integration, explicit consent, refund law for each target market and verified entitlement reconciliation; define staff escalation and the accounting record. No real checkout until approvals.

**Customer support draft:** Provide a verified inbox/contact, hours/timezone, response expectations, and incident escalation before accepting paying customers. Ask for a fictional reproduction or redacted screenshot; never request passwords, API secrets, payment card details or exported customer data in ordinary support. Triage access/billing, data loss, security and ordinary UI issues separately. For unconfirmed saves, use the existing read-back or unsaved export workflow before reload; do not advise re-purchasing or repeated payments. Confirm ownership before sensitive support actions. Record resolution and test recurrence.

## Before accepting international customers (go/no-go checklist)

- [ ] Confirm business legal identity, invoicing details, support contact and approved pricing/feature limits; only sell features demonstrably available.
- [ ] Confirm provider merchant verification and account eligibility for international recurring billing, USD settlement/payout, target regions, fees, taxes and refunds. Sandbox success cannot establish production account eligibility. No credentials should be sent in chat or committed.
- [ ] Obtain accountant review of Indian export-of-services classification, GST/LUT and invoicing/foreign remittance obligations as applicable; obtain market-specific VAT/GST/sales-tax and consumer cancellation/refund review. Do not infer eligibility from the owner's location.
- [ ] Review privacy/terms/refunds, DPA and data retention/deletion, consent, incident response, subprocessors and cross-border transfers with appropriate counsel. Do not advertise GDPR or other certification/compliance without verification.
- [ ] Complete the genuine registered sandbox integration test (earlier Phase 2E did not complete; reconcile any outstanding provider cleanup separately without another purchase). Real test provider payment and cancellation joined to app entitlement must pass in a controlled environment before enabling real billing. New subscriptions are prohibited in Phase 4C.
- [ ] Separate approved deployment preparation: isolated hosted staging, domain/HTTPS, production architecture and secret management, account verification/reset email delivery, backup restoration, monitoring, alerts, capacity, manual accessibility/device and cross-browser acceptance; production data isolation validation and rollback evidence.
- [ ] Independently review final commercial launch readiness; obtain distinct owner approvals for production deployment and live payment enablement. Do not deploy this branch.

## Verification references (reviewed for merchant/privacy checklist, not legal advice)

- PayPal India account verification and receiving payments: https://www.paypal.com/in/cshelp/article/how-do-i-receive-payments-through-paypal-help667
- PayPal India merchant fees and international payment scope: https://www.paypal.com/in/business/paypal-business-fees
- European Commission data-protection obligations: https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/obligations_en
- PayPal currency limitations: https://developer.paypal.com/api/nvp-soap/currency-codes

## Acceptance checks

The Phase 4C workflow runs unchanged-scope security, database/entitlement, backup, recovery, browser and dependency regressions, plus the new commercial browser test in Chromium, Firefox and WebKit. The test checks SQL/catalog price parity, rejection of mismatched responses, proposed/available feature labeling, no checkout even after query tampering, keyboard navigation/FAQ, 320/390/768/1280 px layout, demo catalog parity, all ten currency displays and absence of external requests. These are automated isolated checks, not hosted staging, merchant verification, human review or genuine payment certification.
