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
  alter default privileges in schema public grant all on tables to authenticated, anon;
  alter default privileges in schema public grant all on sequences to authenticated, anon;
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
await refused('staff edits price', () => as(U.lagos, `update products set sell_price = 1 where id = $1`, [P]));
await refused('duplicate SKU', () => as(U.owner, `insert into products (sku, name) values ('SOAP-1','dup')`), /duplicate key/);

console.log('Movements');
const mv = (u, store, kind, q, extra = '') => as(u, `insert into stock_movements (product_id, location_id, kind, quantity${extra ? ', note' : ''}) values ($1,$2,$3,$4${extra ? ", 'x'" : ''})`, [P, loc[store], kind, q]);
await ok('owner records opening stock at Lagos (10)', async () => { await mv(U.owner, 'Lagos', 'opening', 10); eq(await onHand('Lagos'), 10); });
await ok('Lagos staff sells 3 at Lagos', async () => { await mv(U.lagos, 'Lagos', 'sale', -3); eq(await onHand('Lagos'), 7); });
await refused('Lagos staff sells at Abuja', () => mv(U.lagos, 'Abuja', 'sale', -1), /own store/);
await refused('selling more than in stock', () => mv(U.lagos, 'Lagos', 'sale', -8), /Not enough stock/);
await refused('a sale that adds stock', () => mv(U.lagos, 'Lagos', 'sale', 2), /sign_matches_kind/);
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
await ok('UK staff sells 1 at UK', async () => { await mv(U.uk, 'UK', 'sale', -1); eq(await onHand('UK'), 3); });
await ok('ledger adds up: 10 −3 −1 −4 −2 +2 at Lagos; +4 −1 at UK', async () => {
  const r = (await as(U.lagos, `select l.name, s.on_hand from stock_levels s join locations l on l.id = s.location_id order by l.name`)).rows;
  eq(JSON.stringify(r), JSON.stringify([{ name: 'Lagos', on_hand: 2 }, { name: 'UK', on_hand: 3 }]));
});

console.log('Strangers');
await ok('an unassigned new account reads its own profile only', async () => {
  const r = await as(U.stranger, `select id from profiles`); eq(r.rows.length, 1);
});
await ok('an unassigned new account reads no products, stock or stores', async () => {
  for (const t of ['products', 'stock_levels', 'stock_movements', 'transfers', 'locations'])
    eq((await as(U.stranger, `select 1 from ${t}`)).rows.length, 0);
});
await refused('an unassigned new account records a sale', () => as(U.stranger, `insert into stock_movements (product_id, location_id, kind, quantity) values ($1,$2,'sale',-1)`, [P, loc.UK]), /own store|row-level/);
await refused('an unassigned new account sends a transfer', () => as(U.stranger, `select send_transfer($1,$2,$3,1,'')`, [P, loc.UK, loc.Lagos]), /own store/);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
