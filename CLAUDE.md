# Ifaniwura Inventory

Stock, production and profit tracker for Ifaniwura Limited (3 stores: Lagos ₦,
Abuja ₦, UK £). Owner + staff; staff are tied to one store.

## Stack
- Vite + React 18 + TypeScript (`src/`), React Router (clean paths like
  `/stock`, `/receipt/:id`; Netlify serves index.html for every path).
  Hosted on Netlify (`netlify.toml`). Brand: `src/logo.png`, `src/logo-mark.png`.
- Supabase Postgres: the whole schema, access rules and business logic live in
  `supabase/schema.sql` (re-runnable). No server of our own.
- Stock is never typed in: it is the sum of `stock_movements` (append-only
  ledger). Transfers and production go through SECURITY DEFINER functions.
- Costs: `products.cost_price` is a moving average in ₦, updated by the
  movement insert trigger. Each movement stamps `unit_cost` and `fx_rate`.
- Patients (health records): `patients` + `patient_visits`, readable only via
  `can_see_patients()` (owner, or staff with `profiles.can_see_patients`).
  Every open/change goes to the append-only `patient_access_log`. Google Form
  CSV import lives in `src/patientImport.ts`. Never commit patient data.
- Formulas (NAFDAC documentation, owner only): `formulations` + ingredients
  (% w/w, must total 100% to sign) + steps + sign-offs. Written only via
  `save_formulation` etc.; a signed version is locked, changes make a new
  version. Page: `src/pages/Formulas.tsx` (list, editor, view, print sheet).
  `src/dosageForms.ts`: per-dosage-form guide (parts, packaging, storage,
  standard steps) from the HMB 204 handout, shown in the editor.
- Batch records (BMR): `batch_records` + lines/steps/checks/signoffs, issued
  from a formula (snapshot copy) by the owner, filled in by the store via
  `save_batch_progress`, completed, signed, released (owner) → locked; a
  released batch goes into stock via `record_batch_stock`. Page:
  `src/pages/Batches.tsx` (list, issue, fill-in, print blank or completed).
- Labels (stickers): `product_labels` (one per product; owner writes, team
  reads). `src/labelImage.ts` draws the sticker on a canvas at 300 dpi;
  `src/pages/Label.tsx` (`/product/:id/label?batch=`) edits, previews, prints
  an A4 sheet or saves a PNG. Ingredients come from the product's formula.
- Lab tests & certificates (owner only): `compliance_docs` + results + files
  (private bucket `compliance-files`, signed links), saved via
  `save_compliance_doc`. Page: `src/pages/Compliance.tsx`; the tab shows a
  count of expired / expiring-in-60-days / waiting-for-result items.

- Branding (`src/brand.ts`): company, logo, RC, clinic, form links come from
  `VITE_*` settings with Ifaniwura defaults; never hard-code them again.
  `VITE_DEMO=true` is the Ewé demo (banner, pre-filled login);
  `supabase/demo-seed.sql` / `demo-reset.sql` are for the demo project only.

## Commands
- `npm run test:db`: schema + access-rule tests on PGlite (must stay all-pass).
- `npx tsc`: type check. `npm run build`: production build.
- `npm run dev`: needs `.env` with VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY.

## Rules
- Any schema change gets a test in `supabase/test/rules.test.mjs`.
- Never commit `.env`. Nothing is deployed yet; the user sets up Supabase and
  Netlify from README.md.
