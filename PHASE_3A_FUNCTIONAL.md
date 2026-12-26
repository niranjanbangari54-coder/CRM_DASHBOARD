# Phase 3A — isolated functional testing

Baseline: Phase 2F commit 043badccd2a2f0841b7abbb9c0918f9edef150ad, passing readiness CI run 51919038287.
Scope: branch phase-3a-functional-test only. No deploy, merge, actual subscription, webhook registration, real money, hosted database or existing credentials. All records fictional; local manual payment records are not transactions. Build blocks hosted environments, Vercel Git deployment is disabled, and billing API is disabled. GitHub Actions uses no environment or provider secrets, a disposable loopback database, and a simulated provider for inherited regression tests.

## Functional tests
Run `node tests/phase3a-functional.cjs` with Playwright and Chromium (CI installs pinned test-only packages). Test covers creation of a blank workspace, tracked and non-tracked products, duplicate SKUs, atomic stock validation and purchase receipt, checkout tax/discount/COGS, overselling, partial and final manual payment, fulfillment, finance and CSV, lead conversion/deduplication, draft marketing/team, operational tasks, local insights, export and reload, JPY whole-yen validation and currency isolation, all 20 desktop modules and six mobile routes. Browser blocks external requests and checks uncaught errors.

## Confirmed baseline defects and corrections
- Whitespace-only stock adjustment reason was rejected after stock had already increased (10 -> 12 with no corresponding movement). Validate reason and safe resulting stock first. Also guard purchase receipt quantities before mutation.
- A five-line order of one cent each with two cents discount and 100% tax on the final line yielded negative tax (-1 cent). Allocate discount using rounded cumulative proportions with each allocation bounded by the line and remaining discount; USD cent and JPY whole-yen rounding, exact integer proportion when safe.
- Regression mode PHASE3A_REPRO_ONLY=1 on the original baseline reproduced both defects; default mode asserts corrected behavior.

Inherited Phase 2F build, HTTP, database security, simulated subscription lifecycle, real local auth, and dependency checks remain in CI. The disposable database cleanup is restricted to the new branch and its own named job network.

## Not covered / not ready for launch
Live payment/webhook tests, actual renewals, refunds, tax-law compliance, FX conversion, team role enforcement, AI and messaging integrations, cross-device and cross-browser acceptance, load and concurrency, production configuration/deployment and operational readiness remain outside Phase 3A. Local workspace switching is not a security boundary; inherited cloud owner-isolation tests are separate. Draft features are not live. No financial or production launch authorization is implied.

## Local execution result

All nine functional browser scenario groups passed; seven build/HTTP/provider tests passed; in-memory migration, invalid-write rejection, owner isolation and restore checks passed. GitHub workflow prepared but not run. Publication to public GitHub blocked by upload review; no branch or deployment created remotely.

Additional inherited checks passed locally: subscription-pilot and entitlements-local (simulated trial/payment/cancellation/expiry and hostile access cases), Phase 2F Chromium XSS and CSV checks, and mocked local auth/entitlement browser flow. All are synthetic. Full disposable Supabase/Auth runner and dependency audit still require the GitHub workflow. Remote main and Phase 2F references were rechecked unchanged.
