> **Phase 5A isolated pre-launch verification only.** No deployment or live sales. See [release gate and preparation runbook](PHASE_5A_PRELAUNCH_READINESS.md). Do not use hosted credentials or real customer data.

# Phase 4C — isolated international commercial readiness preview

**Do not deploy or merge this branch.** The approved work uses fictional data and disposable local tests only. No real payments, new subscriptions, credential changes, production changes or hosted deployment. See [Phase 4C commercial readiness and launch gates](PHASE_4C_INTERNATIONAL_COMMERCIAL_READINESS.md). The historical Phase 1 documentation below is retained for context only; its setup instructions are not authorized for this branch.

---

# BusinessFlow 360 AI — Supabase cloud pilot (Phase 1)

AI Digital Growth Hub · Vercel/GitHub deployment upgrade

This package upgrades the uploaded static CRM without replacing its dashboard design.
It adds email/password registration, email-confirmation handling, login, logout,
password reset, owner-specific cloud workspaces, and version-checked cloud saves.
It keeps the original local sample demo as a separate option.

## 1. Before updating GitHub

Use the existing dedicated Supabase project **businessflow-360-ai**.
The previously executed **001_businessflow_foundation** and **002_api_permissions**
queries are prerequisites. Do not rerun them. If you have created any meaningful
local records, export each old workspace JSON in Business Settings before deploying.
The cloud pilot does not upload or migrate browser/demo records automatically.

1. Open the Supabase SQL Editor for your CRM project.
2. Create a new snippet, open `supabase/migrations/003_cloud_workspace_pilot.sql`
   from this archive in a text editor, then copy and paste its complete contents.
3. Run once and save as `003_cloud_workspace_pilot`. Expected: success/no rows.
   This migration adds a version column, owner-only read policies and two tightly
   scoped write RPCs. It removes the earlier direct write permissions, but does
   not delete business records. If a command fails, do not rerun part of it;
   share the error message. The transaction rolls back on failure.

## 2. Update the existing GitHub repository

Repository: https://github.com/niranjanbangari54-coder/CRM_DASHBOARD

Extract the ZIP. Upload the **contents**, not the parent folder or ZIP itself,
to the repository root (a new branch and pull request is safer for review).
Commit all files together. Replace README.md, index.html and vercel.json.
Ensure app.js, cloud.js, cloud.css, package.json, package-lock.json and
scripts/build.cjs and scripts/sdk-entry.js are present. Include the SQL and tests
for reference. Never upload node_modules, dist, credentials or real customer data.
The optional .gitignore and .env.example can also be uploaded; .env.example is
a sample only, never fill it with real values.

## 3. Vercel configuration

Reuse your existing Vercel project and domain. No new project required.
Production environment variables already configured in your previous steps:

- SUPABASE_URL: your Supabase project URL
- SUPABASE_PUBLISHABLE_KEY: the project publishable key starting sb_publishable_

Do not use the secret or service-role key. Do not paste the database password
into GitHub or Vercel. The build command only copies the two public values
into the public config.js; no other environment variables enter the browser.

The updated vercel.json sets Install Command = npm ci, Build Command =
npm run build, Output Directory = dist. Select a supported Node.js version
22 or later in Vercel and use the Other framework preset. If the dashboard
settings have old manual overrides (empty build command or output "."), remove
those overrides or set them to these new values. The repository config specifies
the correct build. Vercel should automatically deploy when main is updated;
otherwise use Deployments to deploy the new Git commit (not the old one).
Check build logs and confirm the production URL serves the new sign-in screen.

Production builds fail when a public configuration value is missing/invalid.
Preview deployments without both environment variables run in demo-only mode.
Do not set the production key in unrelated environments.

## 4. Test the deployed pilot (sample data only)

1. Open https://crmdashboard-gilt.vercel.app/ in a private browser tab.
2. Choose Create an account and use an email you control.
3. Verify the email, sign in, and create a blank business workspace.
   If the email does not arrive, check Auth email configuration. Supabase's
   default email service has limited recipients/rate; configure a custom SMTP
   provider before public enrollment. Do not disable email confirmation just
   to make signup work.
4. Add a fictional product. Wait for "saved to cloud". Reload and confirm
   the product remains. Open a second device or private browser and sign in
   to the same account; confirm the product is available.
5. Sign out and sign up with a different test email. Confirm it starts with a
   blank workspace and cannot read the first user's records. In Supabase Table
   Editor, confirm one workspace per test account and correct workspace_data rows.
6. For a concurrency test, open the same account in two separate browser
   contexts. Change a product in one, then save a change in the older session.
   The older session must report a save conflict rather than overwriting.
   Export the unsaved copy if needed and reload the saved data.
7. Test forgot password, reset via email, and logout. Test mobile screen layouts.
8. Confirm Business Settings displays "Connected · pilot" when signed in to cloud
   and demo mode when browsing the sample dashboard.
9. Confirm the $29, $79 and $149 plans are unchanged but Billing is not connected.
10. Keep using sample records until live security review and production tests pass.

## What's implemented / what's not

- Existing dashboard pages, workflows, styling, pricing and local demo preserved.
- Cloud persistence uses a workspace-level JSON snapshot and an optimistic
  revision lock, to match the original JavaScript data model. Same-workspace
  conflicting saves are rejected; edits are client-managed and not a ledger.
- Only the owning signed-in account can read or write a cloud workspace.
  Team entries remain a draft roster, not actual employee accounts or permissions.
- Workspaces, stock, invoices, customer records, expenses etc. persist as one
  versioned document; there is a 5 MB payload limit per workspace.
- Local demo data is not synced, and cloud business records are held in memory
  rather than copied into demo localStorage. Supabase uses browser auth session
  storage. Sign out on a shared device.
- Cloud saves require network access. Failed/uncertain saves are visibly blocked,
  with an export option before reload. No automatic offline queue or merge.
- Gateway setup flags and POS manual receipts are not verified payments.
  SaaS billing, merchant gateway, actual AI API/RAG, marketing delivery, workflow
  automation, and secure employee access are NOT implemented in this phase.
- The $29/$79/$149 plan values are display-only. They must not grant paid access
  until verified billing webhooks and server-side entitlements are implemented.
- The activity list is not a tamper-proof audit log. Before commercial release
  implement transactional stock/invoice records, role-based authorization, backup/
  restore, rate limits, monitoring, SMTP and privacy/compliance requirements.
- This is a test pilot; no sensitive customer or financial data until real project
  isolation, authentication, business rules and security are independently tested.
- No live Supabase access or real credentials used by the developer in testing.

## Local development

Install Node.js 22 or later, then `npm ci`.
Set the two public variables in your shell (do not commit actual config).
Run `npm run build`. Serve the generated dist folder, e.g.
`python3 -m http.server 8080 --directory dist`.
For local authentication, temporarily allow the exact local URL in Supabase Auth
URL Configuration; use the live Vercel URL for your production flow.
Run `npm test` for build tests (these create a synthetic test config in dist;
rebuild with actual values before serving the real environment).

Official references:
https://supabase.com/docs/guides/database/postgres/row-level-security
https://supabase.com/docs/reference/javascript/auth-signinwithpassword
https://supabase.com/docs/reference/javascript/auth-resetpasswordforemail
https://vercel.com/docs/project-configuration/vercel-json
