# Phase 3B — isolated automated user acceptance rehearsal

Scope: fictional businesses, browser-local demo data and manual bookkeeping only.
Baseline: the verified Phase 3A functional source tree. This phase adds test code
and CI configuration; it does not change the application, production settings,
existing credentials, deployed services or main. No actual checkout, payment,
new PayPal subscription, webhook, real customer record or hosted database is used.
The inherited security/integration regression uses a disposable local Supabase
stack and an entirely simulated provider. The GitHub workflow uses read-only
repository permissions and runs only on `phase-3b-uat-test`.

## Acceptance scenarios

These are synthetic business expectations, not claims about legal taxes or real
accounting compliance. All four scenarios run against the actual demo UI.

| Fictional business | Workflows | Expected invoice total | Expected net operating profit |
|---|---|---:|---:|
| Bluebird Bakery (USD) | Supplier, purchase order, receipt, spoilage, counter sale, reorder alert, batch task | $11.00 | $4.00 |
| Cedar Apparel (INR) | Size SKU search, archived cart rejection, discounted sale, partial and full settlement, shipping, historical cost, size task | ₹1,870.00 | ₹950.00 |
| Willow Cafe (GBP) | Stock and non-stock service, on-account invoice, settlement, fulfillment, kitchen task | £18.20 | £10.50 |
| Fern Studio (EUR) | Lead qualification and conversion, consent, service billing, settlement, expenses, project task, draft team/marketing, local insights | €540.00 | €300.00 |

Each scenario checks record totals in minor units and displayed finance/report
KPIs, sales CSV and workspace-specific JSON backup. An independent workspace
starts empty; same SKUs are permitted across different businesses. Workspace
currency stays locked once monetary records exist, unfinished carts do not
carry across workspaces, and records survive reloading. Eight selected routes
are checked at 390 px; browser exceptions and attempted external HTTP requests
fail the run. No backup contains a populated payment gateway configuration.

## Reproduction

From the isolated test branch only, preferably on the GitHub-hosted runner:

```sh
npm ci
npm install --no-save --package-lock=false playwright@1.62.1
npx playwright install --with-deps chromium
UAT_BROWSER=chromium NODE_OPTIONS=--require=./scripts/phase2f-network-guard.cjs node tests/phase3b-uat.cjs
```

The branch-specific workflow repeats the acceptance scenarios on Chromium,
Firefox and WebKit, and separately repeats the previous functional,
authorization, database, simulated-provider, security and dependency checks.
Check the workflow result against the exact commit under review; expected
results in this document are not proof that a given test has passed.

## Human acceptance and release gates

Automated rehearsal is not human/customer sign-off. No deployed staging or
production service is exercised. Mobile viewport emulation is not a physical
device test. No real payment gateway is connected in this UAT, and the local
demo scenarios alone do not prove multi-user cloud data behavior. Do not
infer refund processing, inventory reservations, full recipe/MRP/POS kitchen
or appointment engines, automated emails, enforced draft roster roles, real AI
or exchange-rate conversions from the generic task, draft and local insights
modules. Returns/refunds, real team permissions, provider-specific payment
safety, actual human workflows, load/concurrency/recovery and production
operational review remain separate release gates as applicable. No release,
production migration or merge is authorized by this rehearsal.
