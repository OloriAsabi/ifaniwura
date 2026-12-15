import React, { useMemo, useState } from 'react';
import { supabase } from '../supabase';
import { go, readRoute } from '../route';
import { saveProduct } from '../data';
import { friendlyError, money, num } from '../format';
import { parseCsv, toCsv, download } from '../csv';

const BLANK = { sku: '', name: '', category: '', unit: 'pcs', cost_price: '', sell_price: '', sell_price_gbp: '', reorder_level: '', active: true };
const BASE_COLUMNS = ['sku', 'name', 'category', 'unit', 'cost_price', 'sell_price', 'sell_price_gbp', 'reorder_level'];
// One opening-stock column per store, e.g. opening_lagos, opening_abuja, opening_uk.
const openingCol = (l) => `opening_${l.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;

export default function Products({ stock, locations, refresh, notify }) {
  const { id } = readRoute();
  const editing = id === 'new' ? BLANK : stock?.find((p) => p.id === id);
  const [importing, setImporting] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const list = useMemo(() => (stock ?? []).filter((p) => showArchived || p.active), [stock, showArchived]);

  if (!stock) return <p className="muted pad">Loading…</p>;
  if (id && editing) {
    return <ProductForm initial={editing} onDone={async (msg) => { if (msg) { notify(msg); await refresh(); } go('products'); }} />;
  }

  const exportStock = () => download(`ifaniwura-stock-${new Date().toLocaleDateString('en-CA')}.csv`, toCsv(stock, [
    { label: 'sku', get: (p) => p.sku },
    { label: 'name', get: (p) => p.name },
    { label: 'category', get: (p) => p.category },
    { label: 'unit', get: (p) => p.unit },
    { label: 'cost_price', get: (p) => p.cost_price },
    { label: 'sell_price', get: (p) => p.sell_price },
    { label: 'sell_price_gbp', get: (p) => p.sell_price_gbp },
    { label: 'reorder_level', get: (p) => p.reorder_level },
    ...locations.map((l) => ({ label: `on_hand_${openingCol(l).slice(8)}`, get: (p) => p.perStore[l.id] ?? 0 })),
    { label: 'on_hand_total', get: (p) => p.total },
    { label: 'stock_value_ngn', get: (p) => p.total * Number(p.cost_price) },
    { label: 'active', get: (p) => (p.active ? 'yes' : 'no') },
  ]));

  return (
    <>
      <div className="head-row">
        <h1>Products</h1>
        <div className="actions">
          <button onClick={() => go('products', 'new')}>Add product</button>
          <button className="ghost" onClick={() => setImporting(!importing)}>Import from spreadsheet</button>
          <button className="ghost" onClick={exportStock} disabled={!stock.length}>Download stock CSV</button>
        </div>
      </div>
      {importing && <Import stock={stock} locations={locations} onDone={async (msg) => { setImporting(false); notify(msg); await refresh(); }} />}
      <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
      <div className="scroll">
        <table className="stack">
          <thead><tr><th>Product</th><th>SKU</th><th>Category</th><th className="r">Cost</th><th className="r">Price ₦</th><th className="r">Price £</th><th className="r">All stores</th><th /></tr></thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} className={p.active ? '' : 'dim'}>
                <td data-l="Product"><a href={`#product/${p.id}`}>{p.name}</a></td>
                <td data-l="SKU">{p.sku}</td>
                <td data-l="Category">{p.category}</td>
                <td data-l="Cost" className="r">{money(p.cost_price)}</td>
                <td data-l="Price ₦" className="r">{money(p.sell_price)}</td>
                <td data-l="Price £" className="r">{money(p.sell_price_gbp, 'GBP')}</td>
                <td data-l="All stores" className="r">{num(p.total)} {p.unit}</td>
                <td><button className="link" onClick={() => go('products', p.id)}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ProductForm({ initial, onDone }) {
  const [f, setF] = useState({ ...initial });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr('');
    try {
      await saveProduct({
        ...(f.id ? { id: f.id } : {}),
        sku: f.sku.trim(),
        name: f.name.trim(),
        category: f.category.trim(),
        unit: f.unit.trim() || 'pcs',
        cost_price: Number(f.cost_price) || 0,
        sell_price: Number(f.sell_price) || 0,
        sell_price_gbp: Number(f.sell_price_gbp) || 0,
        reorder_level: Math.max(0, Math.floor(Number(f.reorder_level) || 0)),
        active: f.active,
      });
      onDone(f.id ? `Saved ${f.name.trim()}` : `Added ${f.name.trim()}. Record its opening stock from its page.`);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  return (
    <form className="card sheet" onSubmit={save}>
      <p><button type="button" className="link" onClick={() => onDone()}>← Products</button></p>
      <h1>{f.id ? 'Edit product' : 'New product'}</h1>
      <div className="grid2">
        <label>Name<input required value={f.name} onChange={set('name')} autoFocus /></label>
        <label>SKU / code<input required value={f.sku} onChange={set('sku')} /></label>
        <label>Category<input value={f.category} onChange={set('category')} /></label>
        <label>Unit<input value={f.unit} onChange={set('unit')} placeholder="pcs, kg, bottle, carton" /></label>
        <label>Cost price (₦, what you pay)<input type="number" inputMode="decimal" min="0" step="0.01" value={f.cost_price} onChange={set('cost_price')} /></label>
        <label>Selling price in Nigeria (₦)<input type="number" inputMode="decimal" min="0" step="0.01" value={f.sell_price} onChange={set('sell_price')} /></label>
        <label>Selling price in the UK (£)<input type="number" inputMode="decimal" min="0" step="0.01" value={f.sell_price_gbp} onChange={set('sell_price_gbp')} /></label>
        <label>Reorder when a store's stock reaches<input type="number" inputMode="numeric" min="0" step="1" value={f.reorder_level} onChange={set('reorder_level')} /></label>
      </div>
      {f.id && <label className="check"><input type="checkbox" checked={f.active} onChange={set('active')} /> Active (untick to archive; its history is kept)</label>}
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="ghost" onClick={() => onDone()} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

function Import({ stock, locations, onDone }) {
  const [rows, setRows] = useState(null);
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const known = useMemo(() => new Map(stock.map((p) => [p.sku.toLowerCase(), p])), [stock]);

  const columns = [...BASE_COLUMNS, ...locations.map(openingCol)];
  const template = () => download('ifaniwura-products-template.csv',
    columns.join(',') + '\r\n' + ['SOAP-001', 'Black soap 250g', 'Soaps', 'pcs', 800, 1500, 6, 20, ...locations.map((_, i) => [120, 40, 0][i] ?? 0)].join(',') + '\r\n');

  const read = async (file) => {
    setErr(''); setRows(null);
    const parsed = parseCsv(await file.text());
    const bad = [];
    const seen = new Set();
    const ok = parsed.map((r, i) => {
      const line = i + 2;
      const sku = r.sku?.trim();
      if (!sku || !r.name?.trim()) { bad.push(`Row ${line}: needs sku and name`); return null; }
      if (seen.has(sku.toLowerCase())) { bad.push(`Row ${line}: SKU ${sku} appears twice`); return null; }
      seen.add(sku.toLowerCase());
      const n = (v) => Number(String(v ?? '').replace(/[₦,\s]/g, '')) || 0;
      return {
        sku, name: r.name.trim(), category: r.category ?? '', unit: r.unit || 'pcs',
        cost_price: n(r.cost_price), sell_price: n(r.sell_price), sell_price_gbp: n(r.sell_price_gbp),
        reorder_level: Math.max(0, Math.floor(n(r.reorder_level))),
        opening: Object.fromEntries(locations.map((l) => [l.id, Math.max(0, Math.floor(n(r[openingCol(l)])))])),
        exists: known.has(sku.toLowerCase()),
      };
    }).filter(Boolean);
    setProblems(bad);
    setRows(ok);
  };

  const run = async () => {
    setBusy(true); setErr('');
    try {
      const payload = rows.map(({ opening, exists, ...p }) => p);
      const { data, error } = await supabase.from('products').upsert(payload, { onConflict: 'sku' }).select('id, sku');
      if (error) throw error;
      // Opening stock only for products new in this import: for an existing
      // product it would be counted on top of what is already recorded.
      const ids = new Map(data.map((p) => [p.sku, p.id]));
      const openings = rows.filter((r) => !r.exists).flatMap((r) => locations
        .filter((l) => r.opening[l.id] > 0)
        .map((l) => ({
          product_id: ids.get(r.sku), location_id: l.id, kind: 'opening', quantity: r.opening[l.id],
          unit_price: l.currency === 'NGN' ? r.cost_price : null, note: 'Imported opening stock',
        })));
      if (openings.length) {
        const { error: e2 } = await supabase.from('stock_movements').insert(openings);
        if (e2) throw e2;
      }
      const added = rows.filter((r) => !r.exists).length;
      onDone(`Imported: ${added} new, ${rows.length - added} updated`);
    } catch (e) { setErr(friendlyError(e)); setBusy(false); }
  };

  const skipped = rows?.filter((r) => r.exists && Object.values(r.opening).some((v) => v > 0)).length ?? 0;

  return (
    <div className="card">
      <h2>Import products</h2>
      <p>Save your spreadsheet as CSV with these columns: <code>{columns.join(', ')}</code>. A row whose SKU already exists updates that product.</p>
      <div className="actions">
        <button className="ghost" type="button" onClick={template}>Download template</button>
        <label className="file">Choose CSV file<input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files[0] && read(e.target.files[0])} /></label>
      </div>
      {problems.length > 0 && <ul className="error">{problems.slice(0, 10).map((p) => <li key={p}>{p}</li>)}{problems.length > 10 && <li>…and {problems.length - 10} more</li>}</ul>}
      {rows && (
        <>
          <p><b>{rows.length}</b> products ready: {rows.filter((r) => !r.exists).length} new, {rows.filter((r) => r.exists).length} updates.</p>
          {skipped > 0 && <p className="muted small">{skipped} existing products have opening stock values; they are ignored for products that already exist. Use “Adjust count” on the product to correct stock.</p>}
          {err && <p className="error">{err}</p>}
          <button onClick={run} disabled={busy || !rows.length}>{busy ? 'Importing…' : `Import ${rows.length} products`}</button>
        </>
      )}
    </div>
  );
}
