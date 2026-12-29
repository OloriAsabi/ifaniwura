# Ifaniwura Inventory

Stock tracking for Ifaniwura Limited's three stores: Lagos, Abuja and the UK.

- **Stock per store**, with low-stock warnings at each store.
- **Every movement is recorded**: received, sold, returned, damaged, sent between stores, corrected. Each one is dated and shows who recorded it. Stock on hand is calculated from these lines. Nobody can edit or delete them; a mistake is fixed with a count correction, so the history always adds up.
- **Transfers between stores.** Sent stock leaves the sending store at once and is added to the receiving store only when someone there taps **Arrived**.
- **Prices.** Nigeria sells in ₦ and the UK in £. Cost prices are in ₦, so stock value has one currency.
- **Staff** record stock only at their own store. **Owners** see every store, manage products and staff, and are the only ones who set opening stock or correct counts.
- **Spreadsheet import and CSV download.** Works on a phone browser.

It's a React site (hosted on Netlify) and a Supabase database (Postgres, logins and access rules).

---

## Setting it up (about 20 minutes, one time)

### 1. Create the database (Supabase)

1. Sign up at https://supabase.com and create a **new project**. Pick a strong database password and keep it somewhere safe. For the region, Europe (London or Frankfurt) suits both Nigeria and the UK.
2. Open **SQL Editor → New query**, paste the whole of `supabase/schema.sql`, and press **Run**. It creates the tables, the access rules and the three stores.
3. Open **Authentication → Sign In / Providers → Email** and turn **off** "Allow new users to sign up". Staff join by invitation only.
4. Open **Authentication → Users → Add user → Create new user**, and enter your own email and a password.
5. Back in the **SQL Editor**, make yourself the owner (use your own email):
   ```sql
   update public.profiles set role = 'owner'
   where id = (select id from auth.users where email = 'you@example.com');
   ```
6. Open **Project Settings → API** and copy the **Project URL** and the **anon public** key for step 2.

### 2. Put the app online (Netlify)

**Option A, from GitHub (recommended, since every change then redeploys itself):**
1. Push this folder to a new private GitHub repository.
2. In Netlify: **Add new site → Import an existing project → GitHub** and pick the repository. The build settings come from `netlify.toml`.
3. Under **Site configuration → Environment variables**, add:
   - `VITE_SUPABASE_URL`: the Project URL
   - `VITE_SUPABASE_ANON_KEY`: the anon public key
4. Run **Deploys → Trigger deploy**.

**Option B, without GitHub:** create a `.env` file from `.env.example` with the two values, run `npm install && npm run build`, and drag the `dist` folder onto https://app.netlify.com/drop.

The anon key is designed to be public. The access rules in the database protect the data.

### 3. Point Supabase's emails at your site

In Supabase, open **Authentication → URL Configuration**:
- **Site URL**: your Netlify address, for example `https://ifaniwura-inventory.netlify.app`
- **Redirect URLs**: add the same address followed by `/**`

Without this step, invite and password-reset emails send people to `localhost`.

### 4. Add products and staff

1. Sign in on your Netlify address.
2. **Products → Import from spreadsheet → Download template.** Fill it in using Excel or Google Sheets, save it as CSV, and import it. The columns `opening_lagos`, `opening_abuja` and `opening_uk` set the starting stock at each store.
3. **Invite staff:** in Supabase, open **Authentication → Users → Invite user**. When they've set their password, open **Team** in the app and choose their store. They can't see or record anything until you do.

---

## Daily use

| Task | Where |
|---|---|
| Sale and receipt | **Sell** → add the items → **Complete sale**. The receipt opens: **Print or save as PDF**, or **Send on WhatsApp** |
| Find an old receipt | **Sell → Recent receipts**, or the *receipt* link next to a sale in **Activity** |
| Delivery from a supplier | product → **Receive stock** (add the supplier and invoice number as a note) |
| Send stock to another store | product → **Send to another store** |
| Stock arrived from another store | **Transfers → Arrived** |
| Customer return / broken item | **Customer return** / **Damaged or lost** |
| Physical count doesn't match | Owner: product → **Adjust count**, with a reason |
| Today's sales, full history, CSV | **Activity** |

## Patients

The **Patients** tab holds the clinic's registration and health records: details recorded once per patient, then a visit for each consultation (symptoms, vital signs, diagnosis, lab tests).

- Only the owner, and staff you mark **Patients: allowed** under **Team**, can see it.
- Every record opened, added, changed or deleted is written to the **Access log** (owner only). Nobody can edit the log.
- Each patient can have a **patient ID** (HC-0001…). New patients get the next free one.
- **Treatments & follow-ups:** remedies given (form, dosage, frequency, batch), then how the client responds (severity 0–10, side effects, feedback) and the next appointment. Upcoming appointments are listed at the top of **Patients**.
- **Client feedback:** each patient's page has their own feedback form link (from the sheet's *Client Feedback Link* column), to copy or send on WhatsApp. Their answers appear under **Client feedback**, flagged when they report a side effect or ask for a call.
- **Import from Google Forms:** works with the registration, treatment & follow-up and client feedback forms, including each tab of the combined *Herbal Clinic Records* sheet (download each tab as its own CSV). Dates may be day-first (18/11/2026). Open the form → **Responses → View in Sheets → File → Download → CSV**, then **Patients → Import from Google Forms**. Import registrations first; follow-ups find their patient by ID, or by name for a patient with no ID yet (the ID is then saved). Responses already imported are skipped. Delete the downloaded file afterwards.

## Special requests

**Requests** tracks custom orders (a mixture, oil or spiritual item made for one client) and spiritual services (readings, prayers, cleansings):
- Record what was asked for, the client, the store, the price and when it's due or booked. Take a deposit when you record it.
- Move it along: **Requested → In progress → Ready → Done** (or cancel). **WhatsApp the client** sends a ready-for-collection message or a booking confirmation, with any balance due.
- Record each payment (deposit, balance) with its date. Money received shows on **Profit** under *Custom orders & services*, in the month it was paid.
- Staff see their own store's requests; the owner sees all. Only the owner deletes a request or a payment.

## Purchases

**Profit → Purchases** totals everything recorded as **Received** in the chosen period: how much of each item was bought, in how many deliveries, and what it cost. Enter the cost with each delivery (product → **Receive stock**) so the totals are right.

## Receipts

Every sale gets a receipt numbered per store (LAG-00001, ABU-00001, UK-00001…). It carries the Ifaniwura logo (`src/logo.png`) and each store's letterhead: address, phone, an email/website/RC line and a closing line. The owner sets these under **Team → Receipt letterhead**.

## Changing things later

- **Add a store:** in Supabase SQL Editor, run `insert into public.locations (name, currency) values ('Ibadan', 'NGN');`. To include it in the import template, just reload the app.
- **Back up your data:** Supabase backs up paid projects daily. On the free plan, download the stock CSV and the Activity CSV regularly.
- **Free plan limits:** Supabase pauses a free project after about a week with no activity, and the app stops working until you restore it from the Supabase dashboard. Daily use by the stores keeps it active. For a business, the $25/month Pro plan avoids pausing and adds daily backups.

## Another business, or the Ewé demo

The company name, logo, RC number, clinic name and Google Form links are
settings (`src/brand.ts`), set per Netlify site. Ifaniwura's are the defaults.
Each business gets its own Supabase project and Netlify site.

- Demo: see `.env.demo.example`, then run `supabase/demo-seed.sql` in the demo
  project (made-up data). `supabase/demo-reset.sql` + `demo-seed.sql` put it
  back to the start. Never run these in a real business's project.
- Full steps: `BRIEF_INVENTORY_SECTION.md` in the Ewé repo.

## Development

```bash
npm install
cp .env.example .env   # fill in the two values
npm run dev            # http://localhost:5173
npm run test:db        # checks every access rule against a real Postgres (PGlite)
```

`supabase/schema.sql` can be run again safely after changes.

## Making products, costs and profit

**Materials.** Add the things you make products from (fabric, beads, thread,
oils, packaging) under Products with the type **Material**, in their own unit
(m, kg, litre, pcs). They are counted per store like products, can be part-used
(12.5 m), and warn when low.

**Recipes.** On each product you make, list the materials one item uses
(Edit product → Materials for one item). The owner sets recipes.

**Making a batch.** On the product's page, **Make a batch**: choose the store,
how many were made, and the labour and other costs for the batch. The
materials are taken out of that store's stock, the finished items added, and
the cost of each item worked out: (materials at their average cost + labour +
other) ÷ quantity. Staff can record batches at their own store.

**Costs keep themselves up to date.** An item's cost is the average of what you
paid: each delivery received at a price, and each batch made, is blended in.
Every sale saves the cost and exchange rate of its day, so later price changes
never rewrite past profit.

**Profit tab (owner only).** For any period and store: sales, cost of what was
sold, gross profit and margin, damaged/lost stock, overheads, and net profit;
broken down by store and by product, with a CSV download.

**Overheads.** Add rent, salaries, power, transport and other running costs on
the Profit tab, for one store or the whole company, in ₦ or £. Staff cannot see
them. Don't add a cost as an overhead that you already entered as labour on a
batch, or it counts twice.

**Exchange rate.** Set £1 = ₦… on the Profit tab and update it when it moves.
UK sales and £ expenses are converted at the rate on the day they were recorded.
