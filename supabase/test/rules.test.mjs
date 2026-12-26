import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const db = new PGlite();
// Minimal stand-in for what Supabase provides.
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon;
  grant execute on function auth.uid() to authenticated, anon;
  grant usage on schema public to authenticated, anon;
  -- Like a new Supabase project: no default table grants, so schema.sql must grant them.
`);
await db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')); // must be re-runnable

const U = { owner: '00000000-0000-0000-0000-00000000000a', lagos: '00000000-0000-0000-0000-00000000000b', uk: '00000000-0000-0000-0000-00000000000c', stranger: '00000000-0000-0000-0000-00000000000d' };
for (const [k, id] of Object.entries(U))
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@test.ng`]);
const loc = Object.fromEntries((await db.query(`select name, id from locations`)).rows.map((r) => [r.name, r.id]));
// Bootstrap as the SQL editor would (no auth.uid()).
await db.query(`update profiles set role = 'owner' where id = $1`, [U.owner]);

let pass = 0, fail = 0;
async function as(user, sql, params = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${user ?? ''}', false); set role authenticated;`);
  try { return await db.query(sql, params); } finally { await db.exec('reset role'); }
}
async function ok(name, fn) { try { await fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '→', e.message); } }
async function refused(name, fn, re) {
  try { const r = await fn(); if (r?.affectedRows === 0) { pass++; console.log('  ✓', name, '(0 rows)'); return; } fail++; console.log('  ✗', name, '→ was allowed'); }
  catch (e) { if (re && !re.test(e.message)) { fail++; console.log('  ✗', name, '→ wrong error:', e.message); } else { pass++; console.log('  ✓', name, '·', e.message.split('\n')[0]); } }
}
const onHand = async (store) => Number((await as(U.owner, `select coalesce(sum(on_hand),0) n from stock_levels where location_id = $1`, [loc[store]])).rows[0].n);
const eq = (a, b) => { if (a !== b) throw new Error(`expected ${b}, got ${a}`); };

console.log('People');
await ok('owner assigns staff to stores', async () => {
  await as(U.owner, `update profiles set location_id = $1 where id = $2`, [loc.Lagos, U.lagos]);
  await as(U.owner, `update profiles set location_id = $1 where id = $2`, [loc.UK, U.uk]);
});
await ok('staff sets own name', async () => { await as(U.lagos, `update profiles set full_name = 'Bola' where id = $1`, [U.lagos]); });
await refused('staff promotes self to owner', () => as(U.lagos, `update profiles set role = 'owner' where id = $1`, [U.lagos]), /Only the owner/);
await refused('staff moves self to another store', () => as(U.lagos, `update profiles set location_id = $1 where id = $2`, [loc.UK, U.lagos]), /Only the owner/);
await refused('staff edits someone else', () => as(U.lagos, `update profiles set full_name = 'x' where id = $1`, [U.uk]));
await refused('owner demotes self', () => as(U.owner, `update profiles set role = 'staff' where id = $1`, [U.owner]), /own owner role/);
await refused('signed-out visitor reads products', async () => { const r = await as(null, `select * from products`); if (r.rows.length === 0) return { affectedRows: 0 }; return r; });

console.log('Products');
let P;
await ok('owner adds product', async () => { P = (await as(U.owner, `insert into products (sku, name, cost_price, sell_price, sell_price_gbp, reorder_level) values ('SOAP-1','Black soap',800,1500,6,3) returning id`)).rows[0].id; });
await refused('staff adds product', () => as(U.lagos, `insert into products (sku, name) values ('X','x')`), /row-level security/);
await ok('owner sets a product photo', async () => {
  await as(U.owner, `update products set image_url = 'https://x.supabase.co/storage/v1/object/public/product-images/a.jpg' where id = $1`, [P]);
});
await refused('staff changes a product photo', () => as(U.lagos, `update products set image_url = null where id = $1`, [P]));
await refused('staff edits price', () => as(U.lagos, `update products set sell_price = 1 where id = $1`, [P]));
await refused('duplicate SKU', () => as(U.owner, `insert into products (sku, name) values ('SOAP-1','dup')`), /duplicate key/);

console.log('Movements');
const mv = (u, store, kind, q, extra = '') => as(u, `insert into stock_movements (product_id, location_id, kind, quantity${extra ? ', note' : ''}) values ($1,$2,$3,$4${extra ? ", 'x'" : ''})`, [P, loc[store], kind, q]);
// Every sale goes through record_sale, which writes its receipt. lines: [[productId, qty, price]]
const sell = (u, store, lines, c = {}) => as(u, `select record_sale($1, $2, $3, $4, $5, '') as id`,
  [loc[store], JSON.stringify(lines.map(([product_id, quantity, unit_price = 0]) => ({ product_id, quantity, unit_price }))), c.name ?? '', c.phone ?? '', c.pay ?? 'cash']);
await ok('owner records opening stock at Lagos (10)', async () => { await mv(U.owner, 'Lagos', 'opening', 10); eq(await onHand('Lagos'), 10); });
await ok('Lagos staff sells 3 at Lagos', async () => { await sell(U.lagos, 'Lagos', [[P, 3, 1500]]); eq(await onHand('Lagos'), 7); });
await refused('Lagos staff sells at Abuja', () => sell(U.lagos, 'Abuja', [[P, 1]]), /own store/);
await refused('selling more than in stock', () => sell(U.lagos, 'Lagos', [[P, 8]]), /Not enough stock/);
await refused('a sale of a negative amount', () => sell(U.lagos, 'Lagos', [[P, -2]]), /whole numbers above 0/);
await refused('a sale written straight into the ledger, without a receipt', () => mv(U.lagos, 'Lagos', 'sale', -1), /row-level security|receipt_lines_are_sales/);
await refused('staff adjusts count', () => mv(U.lagos, 'Lagos', 'adjust', -1), /row-level security/);
await refused('staff records opening stock', () => mv(U.lagos, 'Lagos', 'opening', 5), /row-level security/);
await refused('staff writes a transfer line directly', () => mv(U.lagos, 'Lagos', 'transfer_out', -1), /row-level security|transfer_lines/);
await refused('recording as someone else', () => as(U.lagos, `insert into stock_movements (product_id, location_id, kind, quantity, created_by) values ($1,$2,'receive',1,$3)`, [P, loc.Lagos, U.owner]), /row-level security/);
await refused('staff edits a movement', () => as(U.lagos, `update stock_movements set quantity = -1`));
await refused('owner deletes a movement', () => as(U.owner, `delete from stock_movements`));
await ok('owner adjusts count at Lagos (-1, with reason)', async () => { await mv(U.owner, 'Lagos', 'adjust', -1, 'note'); eq(await onHand('Lagos'), 6); });

await refused('Lagos staff receives stock at Abuja', () => mv(U.lagos, 'Abuja', 'receive', 1), /own store/);
console.log('Transfers');
let T;
await refused('UK staff sends from Lagos', () => as(U.uk, `select send_transfer($1,$2,$3,2,'')`, [P, loc.Lagos, loc.UK]), /own store/);
await refused('sending more than in stock', () => as(U.lagos, `select send_transfer($1,$2,$3,50,'')`, [P, loc.Lagos, loc.UK]), /Not enough stock/);
await ok('Lagos staff sends 4 to UK: Lagos 2, UK 0 while in transit', async () => {
  T = (await as(U.lagos, `select send_transfer($1,$2,$3,4,'DHL 123') as id`, [P, loc.Lagos, loc.UK])).rows[0].id;
  eq(await onHand('Lagos'), 2); eq(await onHand('UK'), 0);
});
await refused('Lagos staff confirms arrival in UK', () => as(U.lagos, `select close_transfer($1, true)`, [T]), /receiving store/);
await refused('staff cancels transfer', () => as(U.uk, `select close_transfer($1, false)`, [T]), /Only the owner/);
await ok('UK staff confirms arrival: UK 4', async () => { await as(U.uk, `select close_transfer($1, true)`, [T]); eq(await onHand('UK'), 4); });
await refused('confirming it twice', () => as(U.uk, `select close_transfer($1, true)`, [T]), /already received/);
await refused('staff edits a transfer row', () => as(U.lagos, `update transfers set quantity = 1`));
await ok('owner cancels a second transfer: stock returns to Lagos', async () => {
  const t2 = (await as(U.owner, `select send_transfer($1,$2,$3,2,'') as id`, [P, loc.Lagos, loc.Abuja])).rows[0].id;
  eq(await onHand('Lagos'), 0);
  await as(U.owner, `select close_transfer($1, false)`, [t2]);
  eq(await onHand('Lagos'), 2); eq(await onHand('Abuja'), 0);
});
await refused('signed-out visitor calls send_transfer', () => as(null, `select send_transfer($1,$2,$3,1,'')`, [P, loc.Lagos, loc.UK]), /permission denied|own store/);
await ok('UK staff sells 1 at UK', async () => { await sell(U.uk, 'UK', [[P, 1, 6]]); eq(await onHand('UK'), 3); });
await ok('ledger adds up: 10 −3 −1 −4 −2 +2 at Lagos; +4 −1 at UK', async () => {
  const r = (await as(U.lagos, `select l.name, s.on_hand::int as on_hand from stock_levels s join locations l on l.id = s.location_id order by l.name`)).rows;
  eq(JSON.stringify(r), JSON.stringify([{ name: 'Lagos', on_hand: 2 }, { name: 'UK', on_hand: 3 }]));
});


console.log('Making products and costing');
const n = (v) => Number(v);
const one = async (u, sql, p = []) => (await as(u, sql, p)).rows[0];
const addItem = async (sku, name, kind, unit) => (await one(U.owner, `insert into products (sku, name, kind, unit) values ($1,$2,$3,$4) returning id`, [sku, name, kind, unit])).id;
const costOf = async (id) => n((await one(U.owner, `select cost_price from products where id = $1`, [id])).cost_price);
const at = async (id, store) => n((await one(U.owner, `select coalesce(sum(quantity),0) q from stock_movements where product_id = $1 and location_id = $2`, [id, loc[store]])).q);
const receive = (u, id, store, q, price) => as(u, `insert into stock_movements (product_id, location_id, kind, quantity, unit_price) values ($1,$2,'receive',$3,$4)`, [id, loc[store], q, price]);
let FAB, BEAD, DRESS;
await ok('owner sets £1 = ₦2,000', async () => { await as(U.owner, `insert into exchange_rates (currency, ngn_per_unit) values ('GBP', 2000)`); });
await refused('staff changes the exchange rate', () => as(U.lagos, `insert into exchange_rates (currency, ngn_per_unit) values ('USD', 1)`), /row-level security/);
await ok('owner adds materials and a product', async () => {
  FAB = await addItem('FAB-1', 'Adire fabric', 'material', 'm');
  BEAD = await addItem('BEAD-1', 'Coral beads', 'material', 'pcs');
  DRESS = await addItem('DRS-1', 'Adire dress', 'product', 'pcs');
});
await ok('fabric received at ₦1,000 then ₦2,000 a metre averages ₦1,500', async () => {
  await receive(U.lagos, FAB, 'Lagos', 10, 1000); eq(await costOf(FAB), 1000);
  await receive(U.lagos, FAB, 'Lagos', 10, 2000); eq(await costOf(FAB), 1500);
  await receive(U.lagos, BEAD, 'Lagos', 100, 10);
});
await ok('half metres are allowed', async () => { await receive(U.lagos, FAB, 'Lagos', 0.5, 1500); eq(await at(FAB, 'Lagos'), 20.5); });
await refused('staff sets a recipe', () => as(U.lagos, `select set_recipe($1, $2)`, [DRESS, JSON.stringify([{ material_id: FAB, quantity: 1 }])]), /Only the owner/);
await refused('a recipe that uses a finished product', () => as(U.owner, `select set_recipe($1, $2)`, [DRESS, JSON.stringify([{ material_id: P, quantity: 1 }])]), /only use materials/);
await ok('owner sets the dress recipe: 2.5 m fabric + 20 beads', async () => {
  await as(U.owner, `select set_recipe($1, $2)`, [DRESS, JSON.stringify([{ material_id: FAB, quantity: 2.5 }, { material_id: BEAD, quantity: 20 }])]);
  eq((await as(U.lagos, `select * from product_materials where product_id = $1`, [DRESS])).rows.length, 2);
});
await refused('turning a material in a recipe into a product', () => as(U.owner, `update products set kind = 'product' where id = $1`, [FAB]), /Remove .* from recipes/);
await ok('Lagos staff makes 4 dresses with ₦6,000 labour: materials used, cost ₦5,450 each', async () => {
  await as(U.lagos, `select record_production($1,$2,4,6000,0,'Batch 1')`, [DRESS, loc.Lagos]);
  // fabric 10 m × ₦1,500 + beads 80 × ₦10 = ₦15,800, + ₦6,000 labour, ÷ 4
  eq(await at(FAB, 'Lagos'), 10.5); eq(await at(BEAD, 'Lagos'), 20); eq(await at(DRESS, 'Lagos'), 4);
  eq(await costOf(DRESS), 5450);
  const run = await one(U.owner, `select materials_cost, labour_cost, unit_cost from production_runs`);
  eq(n(run.materials_cost), 15800); eq(n(run.unit_cost), 5450);
});
await refused('making more than the materials allow changes nothing', async () => {
  try { await as(U.lagos, `select record_production($1,$2,5,0,0,'')`, [DRESS, loc.Lagos]); }
  finally { eq(await at(DRESS, 'Lagos'), 4); eq(await at(FAB, 'Lagos'), 10.5); eq(n((await one(U.owner, `select count(*) c from production_runs`)).c), 1); }
}, /Not enough stock of Adire fabric/);
await refused('UK staff makes dresses at Lagos', () => as(U.uk, `select record_production($1,$2,1,0,0,'')`, [DRESS, loc.Lagos]), /own store/);
await refused('making a material', () => as(U.owner, `select record_production($1,$2,1,0,0,'')`, [FAB, loc.Lagos]), /finished product/);
await refused('staff writes a "made" line directly', () => as(U.lagos, `insert into stock_movements (product_id, location_id, kind, quantity, production_id) values ($1,$2,'produce',1,(select id from production_runs limit 1))`, [DRESS, loc.Lagos]), /row-level security/);
await ok('a sale keeps the cost of its day', async () => {
  await sell(U.lagos, 'Lagos', [[DRESS, 2, 12000]]);
  eq(n((await one(U.owner, `select unit_cost from stock_movements where kind = 'sale' and product_id = $1`, [DRESS])).unit_cost), 5450);
});
await ok('a dress sent to the UK and sold there for £10 counts as ₦20,000', async () => {
  const t = (await one(U.lagos, `select send_transfer($1,$2,$3,1,'') as id`, [DRESS, loc.Lagos, loc.UK])).id;
  await as(U.uk, `select close_transfer($1, true)`, [t]);
  await sell(U.uk, 'UK', [[DRESS, 1, 10]]);
  await as(U.owner, `update exchange_rates set ngn_per_unit = 2500 where currency = 'GBP'`); // later rate must not rewrite it
});
await ok('a damaged metre of fabric is a ₦1,500 loss', async () => {
  await as(U.lagos, `insert into stock_movements (product_id, location_id, kind, quantity) values ($1,$2,'damage',-1)`, [FAB, loc.Lagos]);
});
await ok('profit: ₦44,000 in, ₦16,350 cost of goods, ₦1,500 lost', async () => {
  const rows = (await as(U.owner, `select * from profit_lines(now() - interval '1 day', now() + interval '1 day') where product_id in ($1, $2)`, [DRESS, FAB])).rows;
  const sum = (k, f) => rows.filter(f).reduce((s, r) => s + n(r[k]), 0);
  eq(sum('revenue', (r) => r.kind === 'sale'), 44000);
  eq(sum('cost', (r) => r.kind === 'sale'), 16350);
  eq(sum('cost', (r) => r.kind === 'damage'), 1500);
});
await refused('staff reads profit', () => as(U.lagos, `select * from profit_lines(now() - interval '1 day', now())`), /Only the owner/);
await ok('owner records overheads; a £ expense keeps its day’s rate', async () => {
  await as(U.owner, `insert into expenses (category, amount, location_id) values ('Rent', 50000, $1)`, [loc.Lagos]);
  await as(U.owner, `insert into expenses (category, amount, currency) values ('Shipping', 100, 'GBP')`);
  eq(n((await one(U.owner, `select fx_rate from expenses where currency = 'GBP'`)).fx_rate), 2500);
});
await refused('staff reads overheads', async () => { const r = await as(U.lagos, `select * from expenses`); return r.rows.length ? r : { affectedRows: 0 }; });
await refused('staff records an overhead', () => as(U.lagos, `insert into expenses (category, amount) values ('x', 1)`), /row-level security/);

console.log('Receipts');
const receiptNos = async (store) => (await as(U.owner, `select number from receipts where location_id = $1 order by number`, [loc[store]])).rows.map((r) => r.number).join(',');
await ok('every sale has a receipt, numbered separately at each store', async () => {
  eq(await receiptNos('Lagos'), '1,2'); eq(await receiptNos('UK'), '1,2');
  eq(n((await one(U.owner, `select count(*) c from stock_movements where kind = 'sale' and receipt_id is null`)).c), 0);
});
let R3;
await ok('two items, one receipt: Lagos #3 for ₦13,500, paid by transfer', async () => {
  R3 = (await sell(U.lagos, 'Lagos', [[P, 1, 1500], [DRESS, 1, 12000]], { name: ' Mrs Ade ', phone: '0803 123 4567', pay: 'transfer' })).rows[0].id;
  const r = await one(U.lagos, `select number, total, currency, customer_name, payment_method, created_by from receipts where id = $1`, [R3]);
  eq(r.number, 3); eq(n(r.total), 13500); eq(r.currency, 'NGN'); eq(r.customer_name, 'Mrs Ade'); eq(r.payment_method, 'transfer'); eq(r.created_by, U.lagos);
  eq(n((await one(U.lagos, `select count(*) c from stock_movements where receipt_id = $1`, [R3])).c), 2);
  eq(await at(P, 'Lagos'), 1); eq(await at(DRESS, 'Lagos'), 0);
});
await refused('one item short: nothing is sold and no receipt number is used', async () => {
  try { await sell(U.lagos, 'Lagos', [[P, 1, 1500], [DRESS, 1, 12000]]); }
  finally { eq(await at(P, 'Lagos'), 1); eq(await receiptNos('Lagos'), '1,2,3'); }
}, /Not enough stock of Adire dress/);
await refused('selling a material', () => sell(U.lagos, 'Lagos', [[FAB, 1, 100]]), /only products are sold/);
await refused('selling half an item', () => sell(U.lagos, 'Lagos', [[P, 0.5, 100]]), /whole numbers/);
await refused('a sale with no items', () => sell(U.lagos, 'Lagos', []), /at least one item/);
await refused('a sale with no price', () => as(U.lagos, `select record_sale($1, $2)`, [loc.Lagos, JSON.stringify([{ product_id: P, quantity: 1 }])]), /Enter a price/);
await refused('an unknown payment method', () => sell(U.lagos, 'Lagos', [[P, 1, 1500]], { pay: 'barter' }), /payment_method/);
await refused('Lagos staff sells at the UK', () => sell(U.lagos, 'UK', [[P, 1, 6]]), /own store/);
await refused('staff writes a receipt directly', () => as(U.lagos, `insert into receipts (location_id, number, currency) values ($1, 99, 'NGN')`, [loc.Lagos]), /row-level security/);
await refused('staff edits a receipt total', () => as(U.lagos, `update receipts set total = 0 where id = $1`, [R3]));
await refused('owner deletes a receipt', () => as(U.owner, `delete from receipts where id = $1`, [R3]));
await ok('owner sets the Lagos letterhead', async () => {
  await as(U.owner, `update locations set address = '12 Allen Avenue, Ikeja', phone = '0803 000 0000', letterhead = 'hello@ifaniwura.com', receipt_footer = 'Thank you' where id = $1`, [loc.Lagos]);
  eq((await one(U.lagos, `select address from locations where id = $1`, [loc.Lagos])).address, '12 Allen Avenue, Ikeja');
});
await refused('staff changes the letterhead', () => as(U.lagos, `update locations set phone = '1' where id = $1`, [loc.Lagos]));

console.log('Patients');
let PT;
await ok('owner registers a patient with a visit', async () => {
  PT = (await one(U.owner, `insert into patients (full_name, age, gender, consent) values ('Ade Bello', 40, 'Male', true) returning id`)).id;
  await as(U.owner, `insert into patient_visits (patient_id, symptoms, temperature, source_ref) values ($1, 'Headache', '36.5c', 'form-1')`, [PT]);
});
await ok('importing the same form response twice adds nothing', async () => {
  await as(U.owner, `insert into patient_visits (patient_id, source_ref) values ($1, 'form-1') on conflict (source_ref) do nothing`, [PT]);
  eq((await as(U.owner, `select 1 from patient_visits where patient_id = $1`, [PT])).rows.length, 1);
});
await ok('staff without patient access read no patients or visits', async () => {
  eq((await as(U.lagos, `select 1 from patient_files`)).rows.length, 0);
  await as(U.owner, `insert into patient_treatments (patient_id, remedies) values ($1, 'x')`, [PT]);
  eq((await as(U.lagos, `select 1 from patient_treatments`)).rows.length, 0);
  eq((await as(U.lagos, `select 1 from patients`)).rows.length, 0);
  eq((await as(U.lagos, `select 1 from patient_visits`)).rows.length, 0);
});
await refused('staff without patient access add a patient', () => as(U.lagos, `insert into patients (full_name) values ('X')`), /row-level security/);
await refused('staff without patient access open a record', () => as(U.lagos, `select log_patient_view($1)`, [PT]), /allowed to see patients/);
await refused('staff give themselves patient access', () => as(U.lagos, `update profiles set can_see_patients = true where id = $1`, [U.lagos]), /Only the owner/);
await ok('owner gives Lagos staff patient access', async () => {
  await as(U.owner, `update profiles set can_see_patients = true where id = $1`, [U.lagos]);
});
await ok('allowed staff read, add visits and correct records', async () => {
  eq((await as(U.lagos, `select 1 from patients`)).rows.length, 1);
  await as(U.lagos, `insert into patient_visits (patient_id, diagnosis) values ($1, 'Malaria')`, [PT]);
  await as(U.lagos, `update patients set allergies = 'Penicillin' where id = $1`, [PT]);
  await as(U.lagos, `select log_patient_view($1)`, [PT]);
});
await ok('allowed staff record a treatment and follow-up', async () => {
  await as(U.lagos, `update patients set patient_no = 'HC-0001' where id = $1`, [PT]);
  await as(U.lagos, `insert into patient_treatments (patient_id, remedies, severity, side_effects, next_appointment, source_ref) values ($1, 'Bitter leaf tea', 4, false, current_date + 14, 'fu-1')`, [PT]);
  eq((await as(U.lagos, `select 1 from patient_treatments`)).rows.length, 2);
});
await ok('allowed staff import client feedback once', async () => {
  for (let i = 0; i < 2; i++)
    await as(U.lagos, `insert into patient_feedback (patient_id, satisfaction, source_ref) values ($1, 'Very satisfied', 'fb-1') on conflict (source_ref) do nothing`, [PT]);
  eq((await as(U.lagos, `select 1 from patient_feedback`)).rows.length, 1);
  eq((await as(U.uk, `select 1 from patient_feedback`)).rows.length, 0);
});
await refused('two patients with the same patient ID', () => as(U.owner, `insert into patients (full_name, patient_no) values ('Other', 'hc-0001')`), /duplicate key/);
await refused('a severity outside 0 to 10', () => as(U.lagos, `insert into patient_treatments (patient_id, severity) values ($1, 11)`, [PT]), /check constraint/);
await ok('allowed staff attach a lab result and open it', async () => {
  const v = (await one(U.lagos, `select id from patient_visits where patient_id = $1 limit 1`, [PT])).id;
  const f = (await one(U.lagos, `insert into patient_files (patient_id, visit_id, path, name) values ($1, $2, 'p/lab.pdf', 'lab.pdf') returning id`, [PT, v])).id;
  await as(U.lagos, `select log_file_open($1)`, [f]);
});
await refused('allowed staff delete a file', () => as(U.lagos, `delete from patient_files where patient_id = $1`, [PT]));
await refused('allowed staff delete a patient', () => as(U.lagos, `delete from patients where id = $1`, [PT]));
await refused('allowed staff read the access log', async () => { const r = await as(U.lagos, `select * from patient_access_log`); return r.rows.length ? r : { affectedRows: 0 }; });
await refused('anyone edits the access log', () => as(U.owner, `update patient_access_log set action = 'viewed'`));
await refused('an unassigned account given access reads patients', async () => {
  await as(U.owner, `update profiles set can_see_patients = true where id = $1`, [U.stranger]);
  const r = await as(U.stranger, `select 1 from patients`); return r.rows.length ? r : { affectedRows: 0 };
});
await ok('the access log shows who added, changed and opened the record', async () => {
  const acts = (await as(U.owner, `select action from patient_access_log where patient_id = $1 order by id`, [PT])).rows.map((r) => r.action);
  eq(acts.join(','), 'added,visit added,treatment added,visit added,changed,viewed,changed,treatment added,feedback added,file added,file opened');
});
await ok('owner deletes a patient and their visits', async () => {
  await as(U.owner, `delete from patients where id = $1`, [PT]);
  eq((await as(U.owner, `select 1 from patient_visits where patient_id = $1`, [PT])).rows.length, 0);
  eq((await as(U.owner, `select 1 from patient_treatments where patient_id = $1`, [PT])).rows.length, 0);
  eq((await as(U.owner, `select 1 from patient_feedback where patient_id = $1`, [PT])).rows.length, 0);
  eq((await as(U.owner, `select 1 from patient_files where patient_id = $1`, [PT])).rows.length, 0);
  eq((await as(U.owner, `select action from patient_access_log where patient_id = $1 order by id desc limit 1`, [PT])).rows[0].action, 'deleted');
});

console.log('Undo');
const cost = async (id) => Number((await one(U.owner, `select cost_price from products where id = $1`, [id])).cost_price);
const atLagos = async (id) => Number((await one(U.owner, `select coalesce(sum(quantity),0) n from stock_movements where product_id = $1 and location_id = $2`, [id, loc.Lagos])).n);
let HON, JAR, BAD;
await ok('a mistaken delivery is undone: stock and average cost go back', async () => {
  HON = (await one(U.owner, `insert into products (sku, name, kind, unit, cost_price) values ('U-HON','Undo honey','material','litre',0) returning id`)).id;
  await as(U.owner, `insert into stock_movements (product_id, location_id, kind, quantity, unit_price) values ($1,$2,'receive',20,6750)`, [HON, loc.Lagos]);
  eq(await cost(HON), 6750);
  BAD = (await one(U.owner, `insert into stock_movements (product_id, location_id, kind, quantity, unit_price) values ($1,$2,'receive',10,1000) returning id`, [HON, loc.Lagos])).id;
  eq(await cost(HON), 4833.3333);
  await as(U.owner, `select undo_movement($1, 'typed wrong')`, [BAD]);
  eq(await atLagos(HON), 20);
  eq(await cost(HON), 6750);
});
await refused('the same delivery undone twice', () => as(U.owner, `select undo_movement($1, 'again')`, [BAD]), /already been undone/);
await refused('undo with no reason', () => as(U.owner, `select undo_movement($1, ' ')`, [BAD]), /Say why/);
await refused('staff undo a delivery', () => as(U.lagos, `select undo_movement($1, 'x')`, [BAD]), /Only the owner/);
await refused('staff write an undo line directly', () => as(U.lagos, `insert into stock_movements (product_id, location_id, kind, quantity, reverses) values ($1,$2,'receive',-1,$3)`, [HON, loc.Lagos, BAD]), /row-level security/);
await refused('a sale undone as a delivery', async () => {
  const s1 = (await one(U.owner, `select id from stock_movements where kind = 'sale' limit 1`)).id;
  return as(U.owner, `select undo_movement($1, 'x')`, [s1]);
}, /Only deliveries/);
let RUN;
await ok('a batch is undone: jars come out, materials go back', async () => {
  JAR = (await one(U.owner, `insert into products (sku, name, unit) values ('U-JAR','Undo jar','jar') returning id`)).id;
  await as(U.owner, `select set_recipe($1, $2)`, [JAR, JSON.stringify([{ material_id: HON, quantity: 0.34 }])]);
  RUN = (await one(U.owner, `select record_production($1,$2,10,900,0,'HON-01') id`, [JAR, loc.Lagos])).id;
  eq(await atLagos(HON), 16.6); eq(await atLagos(JAR), 10);
  await as(U.owner, `select undo_production($1, 'wrong count')`, [RUN]);
  eq(await atLagos(HON), 20); eq(await atLagos(JAR), 0);
  eq(await cost(HON), 6750);
  eq((await one(U.owner, `select undo_reason from production_runs where id = $1`, [RUN])).undo_reason, 'wrong count');
});
await refused('a batch undone twice', () => as(U.owner, `select undo_production($1, 'x')`, [RUN]), /already been undone/);
await refused('a batch already partly sold is undone', async () => {
  const r2 = (await one(U.owner, `select record_production($1,$2,5,0,0,'') id`, [JAR, loc.Lagos])).id;
  await sell(U.owner, 'Lagos', [[JAR, 2, 6000]]);
  return as(U.owner, `select undo_production($1, 'x')`, [r2]);
}, /Not enough stock/);

console.log('Deleting products');
await ok('owner deletes a product that was never used', async () => {
  const id = (await one(U.owner, `insert into products (sku, name) values ('DEL-1', 'Demo item') returning id`)).id;
  await as(U.owner, `select delete_product($1)`, [id]);
  eq((await as(U.owner, `select 1 from products where id = $1`, [id])).rows.length, 0);
});
await ok('owner deletes an item whose entries and batch were all undone', async () => {
  const mat = (await one(U.owner, `insert into products (sku, name, kind) values ('DEL-M', 'Demo material', 'material') returning id`)).id;
  const prod = (await one(U.owner, `insert into products (sku, name) values ('DEL-P', 'Demo jar') returning id`)).id;
  const rec = (await one(U.owner, `insert into stock_movements (product_id, location_id, kind, quantity, unit_price) values ($1, $2, 'receive', 10, 100) returning id`, [mat, loc.Lagos])).id;
  await as(U.owner, `select set_recipe($1, $2::jsonb)`, [prod, JSON.stringify([{ material_id: mat, quantity: 1 }])]);
  const run = (await one(U.owner, `select record_production($1, $2, 3) id`, [prod, loc.Lagos])).id;
  await refused('deleting a material still in a recipe', () => as(U.owner, `select delete_product($1)`, [mat]), /used to make Demo jar/);
  await refused('deleting a product with a live batch', () => as(U.owner, `select delete_product($1)`, [prod]), /stock entries|batches/);
  await as(U.owner, `select undo_production($1, 'demo')`, [run]);
  await as(U.owner, `select delete_product($1)`, [prod]);
  eq((await as(U.owner, `select 1 from production_runs where id = $1`, [run])).rows.length, 0);
  await refused('deleting a material with a delivery not undone', () => as(U.owner, `select delete_product($1)`, [mat]), /still has stock entries/);
  await as(U.owner, `select undo_movement($1, 'demo')`, [rec]);
  await as(U.owner, `select delete_product($1)`, [mat]);
  eq((await as(U.owner, `select 1 from stock_movements where product_id = $1`, [mat])).rows.length, 0);
});
await refused('owner deletes a product that was sold', () => as(U.owner, `select delete_product($1)`, [P]), /sales on receipts|still has stock/);
await refused('staff deletes a product', async () => {
  const id = (await one(U.owner, `insert into products (sku, name) values ('DEL-2', 'Demo 2') returning id`)).id;
  return as(U.lagos, `select delete_product($1)`, [id]);
}, /Only the owner/);

console.log('Formulas');
const HEAD = { code: 'frm-hair', title: 'Herbal hair oil', category: 'cosmetic', batch_size: '20', batch_unit: 'kg', packaging: 'Amber PET bottle, 100 ml, flip cap' };
const ING = [{ name: 'Coconut oil', role: 'Base oil', percent: 60 }, { name: 'Castor oil', role: 'Carrier oil', percent: 30 }, { name: 'Rosemary oil', role: 'Essential oil', percent: 9 }];
const STEPS = [{ instruction: 'Warm the base oils to 40°C', temperature: '40°C' }];
let F1;
await ok('owner saves a draft formula with ingredients and steps', async () => {
  F1 = (await one(U.owner, `select save_formulation(null, $1::jsonb, $2::jsonb, $3::jsonb) id`, [JSON.stringify(HEAD), JSON.stringify(ING), JSON.stringify(STEPS)])).id;
  const f = await one(U.owner, `select code, version, status from formulations where id = $1`, [F1]);
  eq(f.code, 'FRM-HAIR'); eq(f.version, 1); eq(f.status, 'draft');
  eq((await one(U.owner, `select packaging from formulations where id = $1`, [F1])).packaging, 'Amber PET bottle, 100 ml, flip cap');
  eq(Number((await one(U.owner, `select sum(percent) s from formulation_ingredients where formulation_id = $1`, [F1])).s), 99);
});
await refused('staff reads formulas', async () => { const r = await as(U.lagos, `select * from formulations`); return r.rows.length ? r : { affectedRows: 0 }; });
await refused('staff saves a formula', () => as(U.lagos, `select save_formulation(null, $1::jsonb, '[]', '[]')`, [JSON.stringify({ ...HEAD, code: 'X' })]), /Only the owner/);
await refused('staff writes a formula row directly', () => as(U.lagos, `insert into formulations (code, title) values ('X', 'x')`), /permission denied|row-level/);
await refused('owner writes a formula row directly', () => as(U.owner, `insert into formulations (code, title) values ('Y', 'y')`), /permission denied|row-level/);
await refused('signing a formula that adds up to 99%', () => as(U.owner, `select sign_formulation($1, 'prepared', 'Ade')`, [F1]), /add up to 99 percent/);
await ok('owner corrects the draft to 100%', async () => {
  await as(U.owner, `select save_formulation($1, $2::jsonb, $3::jsonb, $4::jsonb)`, [F1, JSON.stringify(HEAD), JSON.stringify([...ING, { name: 'Vitamin E', role: 'Antioxidant', percent: 1 }]), JSON.stringify(STEPS)]);
  eq(Number((await one(U.owner, `select count(*) n from formulation_ingredients where formulation_id = $1`, [F1])).n), 4);
});
await refused('approving before it is signed as prepared', () => as(U.owner, `select sign_formulation($1, 'approved', 'MD')`, [F1]), /signed as prepared/);
await ok('prepared, witnessed and approved', async () => {
  await as(U.owner, `select sign_formulation($1, 'prepared', 'Ade', 'Formulator')`, [F1]);
  eq((await one(U.owner, `select status from formulations where id = $1`, [F1])).status, 'signed');
  await as(U.owner, `select sign_formulation($1, 'witnessed', 'Bisi')`, [F1]);
  await as(U.owner, `select unsign_formulation($1, 'witnessed')`, [F1]);
  await as(U.owner, `select sign_formulation($1, 'witnessed', 'Bisi O.')`, [F1]);
  await as(U.owner, `select sign_formulation($1, 'approved', 'MD', 'Managing Director')`, [F1]);
  eq((await one(U.owner, `select status from formulations where id = $1`, [F1])).status, 'approved');
});
await refused('changing a signed version', () => as(U.owner, `select save_formulation($1, $2::jsonb, '[]', '[]')`, [F1, JSON.stringify(HEAD)]), /cannot be changed/);
await refused('removing a signature from an approved version', () => as(U.owner, `select unsign_formulation($1, 'witnessed')`, [F1]), /approved version/);
await refused('deleting a signed version', () => as(U.owner, `select delete_formulation($1)`, [F1]), /kept as the record/);
let F2;
await ok('a new version copies the formula as a draft', async () => {
  F2 = (await one(U.owner, `select new_formulation_version($1) id`, [F1])).id;
  const f = await one(U.owner, `select version, status, based_on from formulations where id = $1`, [F2]);
  eq(f.version, 2); eq(f.status, 'draft'); eq(f.based_on, F1);
  eq((await one(U.owner, `select packaging from formulations where id = $1`, [F2])).packaging, 'Amber PET bottle, 100 ml, flip cap');
  eq(Number((await one(U.owner, `select count(*) n from formulation_ingredients where formulation_id = $1`, [F2])).n), 4);
  eq(Number((await one(U.owner, `select count(*) n from formulation_signoffs where formulation_id = $1`, [F2])).n), 0);
});
await refused('a second draft of the same formula', () => as(U.owner, `select new_formulation_version($1)`, [F1]), /already a draft/);
await ok('owner deletes an unsigned draft', async () => {
  await as(U.owner, `select delete_formulation($1)`, [F2]);
  eq((await as(U.owner, `select 1 from formulations where id = $1`, [F2])).rows.length, 0);
});

console.log('Special requests');
let RQ;
await ok('Lagos staff take a custom order with a deposit', async () => {
  RQ = (await one(U.lagos, `insert into special_requests (kind, title, client_name, location_id, price) values ('order', 'Custom oil blend', 'Kemi', $1, 25000) returning id`, [loc.Lagos])).id;
  await as(U.lagos, `insert into request_payments (request_id, amount, method) values ($1, 10000, 'transfer')`, [RQ]);
  eq(Number((await one(U.lagos, `select fx_rate from request_payments where request_id = $1`, [RQ])).fx_rate), 1);
});
await ok('Lagos staff move the order along', async () => { await as(U.lagos, `update special_requests set status = 'ready' where id = $1`, [RQ]); });
await refused('UK staff take a request for Lagos', () => as(U.uk, `insert into special_requests (title, client_name, location_id) values ('x', 'y', $1)`, [loc.Lagos]), /row-level security/);
await ok('UK staff see no Lagos requests or payments', async () => {
  eq((await as(U.uk, `select 1 from special_requests`)).rows.length, 0);
  eq((await as(U.uk, `select 1 from request_payments`)).rows.length, 0);
});
await refused('UK staff record a payment on a Lagos request', () => as(U.uk, `insert into request_payments (request_id, amount) values ($1, 5)`, [RQ]), /row-level security/);
await refused('an unknown status', () => as(U.lagos, `update special_requests set status = 'lost' where id = $1`, [RQ]), /check constraint/);
await refused('staff remove a payment', () => as(U.lagos, `delete from request_payments where request_id = $1`, [RQ]));
await refused('staff delete a request', () => as(U.lagos, `delete from special_requests where id = $1`, [RQ]));
await ok('owner sees the request and its payment', async () => {
  eq((await as(U.owner, `select 1 from special_requests`)).rows.length, 1);
  eq((await as(U.owner, `select 1 from request_payments`)).rows.length, 1);
});

console.log('Batch records');
let B1;
await ok('owner issues a batch record from a formula', async () => {
  B1 = (await one(U.owner, `select issue_batch_record($1, 'hair-2601', $2, 20, '2026-12-26', '2028-12-25') id`, [F1, loc.Lagos])).id;
  const b = await one(U.owner, `select batch_no, status, formula_label, formula_status from batch_records where id = $1`, [B1]);
  eq(b.batch_no, 'HAIR-2601'); eq(b.status, 'open'); eq(b.formula_label, 'FRM-HAIR v1'); eq(b.formula_status, 'approved');
  const lines = (await as(U.owner, `select name, theoretical from batch_record_lines where batch_id = $1 order by position`, [B1])).rows;
  eq(lines.length, 4); eq(Number(lines.find((l) => l.name === 'Coconut oil').theoretical), 12);
  eq(Number((await one(U.owner, `select count(*) n from batch_record_steps where batch_id = $1`, [B1])).n), 1);
  eq(Number((await one(U.owner, `select count(*) n from batch_record_checks where batch_id = $1`, [B1])).n), 3);
});
await refused('the same batch number twice', () => as(U.owner, `select issue_batch_record($1, 'HAIR-2601', $2, 20)`, [F1, loc.Lagos]), /already used/);
await refused('staff issue a batch record', () => as(U.lagos, `select issue_batch_record($1, 'X-1', $2, 20)`, [F1, loc.Lagos]), /Only the owner/);
await refused('an expiry date before manufacture', () => as(U.owner, `select issue_batch_record($1, 'X-2', $2, 20, '2026-12-26', '2026-01-01')`, [F1, loc.Lagos]), /after the manufacture date/);
await ok('UK staff cannot see a Lagos batch record', async () => {
  for (const tb of ['batch_records', 'batch_record_lines', 'batch_record_steps', 'batch_record_checks', 'batch_record_signoffs', 'product_labels', 'compliance_docs', 'compliance_results', 'compliance_files'])
    eq((await as(U.uk, `select 1 from ${tb}`)).rows.length, 0);
});
await refused('UK staff fill in a Lagos batch', () => as(U.uk, `select save_batch_progress($1, '{}', '[]', '[]', null)`, [B1]), /own store/);
await refused('staff write a batch line directly', () => as(U.lagos, `update batch_record_lines set actual = 1 where batch_id = $1`, [B1]).then((r) => (r.affectedRows ? r : Promise.reject(new Error('no rows: row-level security')))), /row-level|permission denied/);
await refused('completing with weights and steps blank', () => as(U.lagos, `select complete_batch($1)`, [B1]), /actual weight of every ingredient \(4/);
const fillBatch = async (id, who = U.lagos) => {
  const lines = (await as(who, `select id from batch_record_lines where batch_id = $1`, [id])).rows.map((l) => ({ id: l.id, actual: 1.5, lot_no: 'LOT-9', weighed_by: 'Ade', checked_by: 'Bisi' }));
  const steps = (await as(who, `select id from batch_record_steps where batch_id = $1`, [id])).rows.map((s) => ({ id: s.id, done: true, done_by: 'Ade', actual_note: '41°C' }));
  await as(who, `select save_batch_progress($1, $2::jsonb, $3::jsonb, $4::jsonb, null)`, [id, JSON.stringify({ units_made: '200', units_rejected: '3', samples_retained: '2', expiry_on: '2028-12-25' }), JSON.stringify(lines), JSON.stringify(steps)]);
};
await ok('Lagos staff fill in the batch and complete it', async () => {
  await fillBatch(B1);
  eq((await one(U.lagos, `select done_at is not null d from batch_record_steps where batch_id = $1`, [B1])).d, true);
  await as(U.lagos, `select complete_batch($1)`, [B1]);
  eq((await one(U.lagos, `select status from batch_records where id = $1`, [B1])).status, 'completed');
});
await ok('a completed batch keeps its weights but takes check results', async () => {
  await as(U.lagos, `select save_batch_progress($1, $2::jsonb, $3::jsonb, '[]', $4::jsonb)`, [B1, JSON.stringify({ units_made: '1' }), JSON.stringify([]),
    JSON.stringify([{ test: 'Appearance', specification: 'Clear oil', result: 'Clear golden oil', passed: true, tested_by: 'QC' }, { test: 'Fill volume', specification: '100 ml', result: '', passed: '' }])]);
  eq(Number((await one(U.lagos, `select units_made from batch_records where id = $1`, [B1])).units_made), 200);
  eq(Number((await one(U.lagos, `select count(*) n from batch_record_checks where batch_id = $1`, [B1])).n), 2);
});
await refused('releasing before it is signed', () => as(U.owner, `select release_batch($1, 'MD')`, [B1]), /signed as manufactured and as checked/);
await ok('Lagos staff sign as manufactured and checked', async () => {
  await as(U.lagos, `select sign_batch($1, 'manufactured', 'Ade', 'Production')`, [B1]);
  await as(U.lagos, `select sign_batch($1, 'checked', 'Bisi', 'Supervisor')`, [B1]);
});
await refused('staff release a batch', () => as(U.lagos, `select release_batch($1, 'Ade')`, [B1]), /Only the owner/);
await refused('releasing with a check result blank', () => as(U.owner, `select release_batch($1, 'MD')`, [B1]), /every check \(1 still blank/);
await ok('owner releases once every check passes', async () => {
  await as(U.lagos, `select save_batch_progress($1, '{}', '[]', '[]', $2::jsonb)`, [B1, JSON.stringify([{ test: 'Appearance', result: 'Clear', passed: true }, { test: 'Fill volume', result: '100 ml', passed: true }])]);
  await as(U.owner, `select release_batch($1, 'MD', 'Managing Director')`, [B1]);
  eq((await one(U.owner, `select status from batch_records where id = $1`, [B1])).status, 'released');
});
await refused('changing a released batch', () => as(U.lagos, `select save_batch_progress($1, '{}', '[]', '[]', '[]')`, [B1]), /released/);
await refused('adding stock for a formula with no product', () => as(U.lagos, `select record_batch_stock($1)`, [B1]), /Link the formula to a product/);
await ok('a released batch of a linked product goes into stock once', async () => {
  const prod = (await one(U.owner, `insert into products (sku, name, unit) values ('BMR-P', 'Batch oil 100ml', 'bottle') returning id`)).id;
  const fid = (await one(U.owner, `select save_formulation(null, $1::jsonb, $2::jsonb, $3::jsonb) id`, [JSON.stringify({ ...HEAD, code: 'frm-bmr', product_id: prod }), JSON.stringify([{ name: 'Oil', percent: 100 }]), JSON.stringify(STEPS)])).id;
  const b = (await one(U.owner, `select issue_batch_record($1, 'BMR-1', $2, 10) id`, [fid, loc.Lagos])).id;
  await fillBatch(b);
  await as(U.lagos, `select complete_batch($1)`, [b]);
  await as(U.lagos, `select save_batch_progress($1, '{}', '[]', '[]', $2::jsonb)`, [b, JSON.stringify([{ test: 'Appearance', result: 'OK', passed: true }])]);
  await as(U.lagos, `select sign_batch($1, 'manufactured', 'Ade')`, [b]);
  await as(U.lagos, `select sign_batch($1, 'checked', 'Bisi')`, [b]);
  await as(U.owner, `select release_batch($1, 'MD')`, [b]);
  await as(U.lagos, `select record_batch_stock($1)`, [b]);
  eq(Number((await one(U.owner, `select sum(quantity) q from stock_movements where product_id = $1 and kind = 'produce'`, [prod])).q), 195);
  eq((await one(U.owner, `select note from production_runs where product_id = $1`, [prod])).note, 'Batch BMR-1');
  await refused('adding the same batch to stock twice', () => as(U.lagos, `select record_batch_stock($1)`, [b]), /already in stock/);
});
await ok('owner rejects a failed batch and deletes one issued by mistake', async () => {
  const r = (await one(U.owner, `select issue_batch_record($1, 'REJ-1', $2, 5) id`, [F1, loc.Lagos])).id;
  await refused('rejecting without a reason', () => as(U.owner, `select reject_batch($1, '')`, [r]), /reason/);
  await as(U.owner, `select reject_batch($1, 'Contaminated')`, [r]);
  eq((await one(U.owner, `select status from batch_records where id = $1`, [r])).status, 'rejected');
  const d = (await one(U.owner, `select issue_batch_record($1, 'DEL-1', $2, 5) id`, [F1, loc.Lagos])).id;
  await refused('staff delete a batch record', () => as(U.lagos, `select delete_batch_record($1)`, [d]), /Only the owner/);
  await as(U.owner, `select delete_batch_record($1)`, [d]);
  eq((await as(U.owner, `select 1 from batch_records where id = $1`, [d])).rows.length, 0);
});

console.log('Product labels');
await ok('owner saves a label for a product', async () => {
  await as(U.owner, `insert into product_labels (product_id, directions, nafdac_no, art) values ($1, 'Take 2 spoons daily', 'A7-1234', 'honey')`, [P]);
  eq((await one(U.owner, `select art from product_labels where product_id = $1`, [P])).art, 'honey');
});
await ok('staff can read labels to print them', async () => {
  eq((await as(U.lagos, `select directions from product_labels where product_id = $1`, [P])).rows.length, 1);
});
await refused('staff change a label', () => as(U.lagos, `update product_labels set directions = 'x' where product_id = $1 returning 1`, [P]).then((r) => (r.rows.length ? r : Promise.reject(new Error('row-level security')))), /row-level/);
await refused('staff add a label', async () => {
  const p2 = (await one(U.owner, `insert into products (sku, name, unit) values ('LBL-2', 'Label test', 'pc') returning id`)).id;
  await as(U.lagos, `insert into product_labels (product_id) values ($1)`, [p2]);
}, /row-level/);
await refused('a label colour that is not a colour', () => as(U.owner, `update product_labels set colour = 'red' where product_id = $1`, [P]), /check constraint/);

console.log('Lab tests and certificates');
let CD;
await ok('owner records a microbial test with results for a batch', async () => {
  CD = (await one(U.owner, `select save_compliance_doc(null, $1::jsonb, $2::jsonb) id`, [JSON.stringify({ kind: 'test', doc_type: 'Microbial limit test', product_id: P, batch_id: B1, issuer: 'Sample Lab', sent_on: '2026-12-20', issued_on: '2026-12-27', result: 'pass', cost: '45000' }),
    JSON.stringify([{ parameter: 'Total aerobic count', specification: 'Lab limit', result: '120 cfu/g', passed: true }, { parameter: 'Salmonella', specification: 'Absent', result: 'Absent', passed: true }, { parameter: ' ', result: 'x' }])])).id;
  eq(Number((await one(U.owner, `select count(*) n from compliance_results where doc_id = $1`, [CD])).n), 2);
  eq((await one(U.owner, `select result from compliance_docs where id = $1`, [CD])).result, 'pass');
});
await ok('saving again replaces the result lines', async () => {
  await as(U.owner, `select save_compliance_doc($1, $2::jsonb, $3::jsonb)`, [CD, JSON.stringify({ doc_type: 'Microbial limit test', result: 'fail' }), JSON.stringify([{ parameter: 'E. coli', result: 'Present', passed: false }])]);
  eq(Number((await one(U.owner, `select count(*) n from compliance_results where doc_id = $1`, [CD])).n), 1);
  eq((await one(U.owner, `select result, product_id from compliance_docs where id = $1`, [CD])).product_id, null);
});
await ok('owner records a certificate with an expiry', async () => {
  const id = (await one(U.owner, `select save_compliance_doc(null, $1::jsonb, '[]') id`, [JSON.stringify({ kind: 'certificate', doc_type: 'NAFDAC registration certificate', issued_on: '2026-01-01', expires_on: '2031-01-01', result: 'na' })])).id;
  eq((await one(U.owner, `select expires_on::text e from compliance_docs where id = $1`, [id])).e, '2031-01-01');
  await as(U.owner, `insert into compliance_files (doc_id, path, name) values ($1, 'x/cert.pdf', 'cert.pdf')`, [id]);
});
await refused('an expiry before the issue date', () => as(U.owner, `select save_compliance_doc(null, $1::jsonb, '[]')`, [JSON.stringify({ doc_type: 'CAC certificate', issued_on: '2026-05-01', expires_on: '2026-01-01' })]), /after the date issued/);
await refused('staff record a lab test', () => as(U.lagos, `select save_compliance_doc(null, $1::jsonb, '[]')`, [JSON.stringify({ doc_type: 'Heavy metals' })]), /Only the owner/);
await ok('staff see no tests, results or files', async () => {
  for (const tb of ['compliance_docs', 'compliance_results', 'compliance_files']) eq((await as(U.lagos, `select 1 from ${tb}`)).rows.length, 0);
});
await refused('staff write a test directly', () => as(U.lagos, `insert into compliance_docs (kind, doc_type) values ('test', 'x')`), /row-level|permission denied/);
await refused('staff attach a file', () => as(U.lagos, `insert into compliance_files (doc_id, path) values ($1, 'y')`, [CD]), /row-level/);

console.log('Strangers');
await ok('an unassigned new account reads its own profile only', async () => {
  const r = await as(U.stranger, `select id from profiles`); eq(r.rows.length, 1);
});
await ok('an unassigned new account reads no products, stock or stores', async () => {
  for (const t of ['products', 'stock_levels', 'stock_movements', 'transfers', 'locations', 'product_materials', 'production_runs', 'exchange_rates', 'expenses', 'receipts', 'patients', 'patient_visits', 'patient_treatments', 'patient_feedback', 'patient_files', 'patient_access_log', 'special_requests', 'request_payments', 'formulations', 'formulation_ingredients', 'formulation_steps', 'formulation_signoffs', 'batch_records', 'batch_record_lines', 'batch_record_steps', 'batch_record_checks', 'batch_record_signoffs'])
    eq((await as(U.stranger, `select 1 from ${t}`)).rows.length, 0);
});
await refused('an unassigned new account records a sale', () => sell(U.stranger, 'UK', [[P, 1]]), /own store/);
await refused('an unassigned new account sends a transfer', () => as(U.stranger, `select send_transfer($1,$2,$3,1,'')`, [P, loc.UK, loc.Lagos]), /own store/);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
