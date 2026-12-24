# Phase 1 validation

Results from local development tests with synthetic data:

- Verified the build using the locked npm dependencies, and that it outputs only
  the two intended public environment values. Secret-key-shaped input is rejected.
- Executed 003 SQL in a local PostgreSQL-compatible PGlite database with a fixture
  matching the prior foundation tables, roles, trigger and policies. Verified
  owner-create, versioned save, stale-version rejection, currency-change rejection
  after product records, denial of direct data/role updates, separate-account
  read/write denial, and anonymous read/RPC denial.
- Headless Chromium with the actual bundled Supabase SDK and simulated Auth and
  REST endpoints: verified sample demo, signup confirmation message, password
  reset request, login, onboarding, product and customer persistence, manual POS
  sale and stock deduction, separation from demo localStorage, reload, disabled
  billing buttons, readiness status, rejected save conflict, JSON export, and
  logout. Exercised the deployed configuration's Content Security Policy.
- Visually checked the account sign-in and business settings pages at desktop size.

Not tested against the user's live Supabase or Vercel accounts. Real email links,
SMTP, live Data API behavior and multi-account isolation must be tested after
deployment. Password reset request was simulated; actual recovery link and
password update must be confirmed live. No real merchant payments, subscriptions,
AI API, or RAG services are included. This is a test pilot, not commercial launch
approval.
