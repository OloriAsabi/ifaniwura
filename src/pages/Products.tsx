import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../supabase';
import { saveProduct, setRecipe } from '../data';
import { friendlyError, money, num, qty } from '../format';
import { parseCsv, toCsv, download } from '../csv';
import type { ItemKind, Location, NewMovement, PageProps, RecipeLine, StockItem } from '../types';

// Number fields hold the input's text while editing.
type NumText = number | string;
interface FormState {
  id?: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  kind: ItemKind;
  recipe: RecipeLine[];
  cost_price: NumText;
  sell_price: NumText;
  sell_price_gbp: NumText;
  reorder_level: NumText;
  active: boolean;
}

interface ImportRow {
  sku: string;
  name: string;
  category: string;
  unit: string;
  kind: ItemKind;
  cost_price: number;
  sell_price: number;
  sell_price_gbp: number;
  reorder_level: number;
  opening: Record<string, number>;
  exists: boolean;
}

const BLANK: FormState = { sku: '', name: '', category: '', unit: 'pcs', kind: 'product', recipe: [], cost_price: '', sell_price: '', sell_price_gbp: '', reorder_level: '', active: true };
// type: "product" (or empty) for things you sell, "material" for things used to make them.
const BASE_COLUMNS = ['sku', 'name', 'type', 'category', 'unit', 'cost_price', 'sell_price', 'sell_price_gbp', 'reorder_level'];
// One opening-stock column per store, e.g. opening_lagos, opening_abuja, opening_uk.
const openingCol = (l: Location) => `opening_${l.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;

export default function Products({ stock, locations, refresh, notify }: PageProps) {
  const { id } = useParams();
  const navigate = useNavigate();
  const editing: FormState | undefined = id === 'new' ? BLANK : stock?.find((p) => p.id === id);
  const [importing, setImporting] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [view, setView] = useState<ItemKind>('product');

  const list = useMemo(() => (stock ?? []).filter((p) => p.kind === view && (showArchived || p.active)), [stock, showArchived, view]);

  if (!stock) return <p className="muted pad">Loading…</p>;
  if (id && editing) {
    return <ProductForm initial={editing} materials={stock.filter((p) => p.kind === 'material' && p.active)} onDone={async (msg?: string) => { if (msg) { notify(msg); await refresh(); } navigate('/products'); }} />;
  }

  const exportStock = () => download(`ifaniwura-stock-${new Date().toLocaleDateString('en-CA')}.csv`, toCsv<StockItem>(stock, [
    { label: 'sku', get: (p) => p.sku },
    { label: 'name', get: (p) => p.name },
    { label: 'type', get: (p) => p.kind },
    { label: 'category', get: (p) => p.category },
    { label: 'unit', get: (p) => p.unit },
    { label: 'cost_price', get: (p) => p.cost_price },
    { label: 'sell_price', get: (p) => p.sell_price },
    { label: 'sell_price_gbp', get: (p) => p.sell_price_gbp },
    { label: 'reorder_level', get: (p) => p.reorder_level },
    ...locations.map((l) => ({ label: `on_hand_${openingCol(l).slice(8)}`, get: (p: StockItem) => p.perStore[l.id] ?? 0 })),
    { label: 'on_hand_total', get: (p) => p.total },
    { label: 'stock_value_ngn', get: (p) => p.total * Number(p.cost_price) },
    { label: 'active', get: (p) => (p.active ? 'yes' : 'no') },
  ]));

  return (
    <>
      <div className="head-row">
        <h1>Products</h1>
        <div className="actions">
          <button onClick={() => navigate(`/products/${'new'}`)}>Add product or material</button>
          <button className="ghost" onClick={() => setImporting(!importing)}>Import from spreadsheet</button>
          <button className="ghost" onClick={exportStock} disabled={!stock.length}>Download stock CSV</button>
        </div>
      </div>
      {importing && <Import stock={stock} locations={locations} onDone={async (msg: string) => { setImporting(false); notify(msg); await refresh(); }} />}
      <div className="seg" role="group" aria-label="Show">
        <button type="button" className={view === 'product' ? 'on' : ''} onClick={() => setView('product')}>Products you sell ({num(stock.filter((p) => p.kind === 'product' && p.active).length)})</button>
        <button type="button" className={view === 'material' ? 'on' : ''} onClick={() => setView('material')}>Materials ({num(stock.filter((p) => p.kind === 'material' && p.active).length)})</button>
      </div>
      <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
      {list.length === 0 && <p className="muted pad">{view === 'material' ? 'No materials yet. Add the fabric, beads, oils or packaging you make products from, with type “Material”.' : 'No products yet.'}</p>}
      {list.length > 0 && <div className="scroll">
        <table className="stack">
          <thead><tr><th>{view === 'material' ? 'Material' : 'Product'}</th><th>SKU</th><th>Category</th><th className="r">Average cost</th>{view === 'product' && <><th className="r">Price ₦</th><th className="r">Margin</th><th className="r">Price £</th></>}<th className="r">All stores</th><th /></tr></thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} className={p.active ? '' : 'dim'}>
                <td data-l="Product"><Link to={`/product/${p.id}`}>{p.name}</Link></td>
                <td data-l="SKU">{p.sku}</td>
                <td data-l="Category">{p.category}</td>
                <td data-l="Average cost" className="r">{money(p.cost_price)}{view === 'material' ? ` / ${p.unit}` : ''}</td>
                {view === 'product' && <>
                  <td data-l="Price ₦" className="r">{money(p.sell_price)}</td>
                  <td data-l="Margin" className={`r ${Number(p.sell_price) < Number(p.cost_price) ? 'neg' : ''}`}>{Number(p.sell_price) ? `${Math.round(((p.sell_price - p.cost_price) / p.sell_price) * 100)}%` : '—'}</td>
                  <td data-l="Price £" className="r">{money(p.sell_price_gbp, 'GBP')}</td>
                </>}
                <td data-l="All stores" className="r">{qty(p.total, p)}</td>
                <td><button className="link" onClick={() => navigate(`/products/${p.id}`)}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </>
  );
}

function ProductForm({ initial, materials, onDone }: { initial: FormState; materials: StockItem[]; onDone: (msg?: string) => void }) {
  const [f, setF] = useState<FormState>({ ...initial });
  const [lines, setLines] = useState(initial.recipe.map((r) => ({ material_id: r.material_id, quantity: String(r.quantity) })));
  const isMaterial = f.kind === 'material';
  const matById = Object.fromEntries(materials.map((m) => [m.id, m]));
  const recipeCost = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * Number(matById[l.material_id]?.cost_price ?? 0), 0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: keyof FormState) => (e: ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const recipe = isMaterial ? [] : lines.filter((l) => l.material_id);
    if (recipe.some((l) => !(Number(l.quantity) > 0))) { setErr('Each material needs an amount above 0.'); return; }
    if (new Set(recipe.map((l) => l.material_id)).size < recipe.length) { setErr('A material is listed twice.'); return; }
    setBusy(true); setErr('');
    try {
      const saved = await saveProduct({
        ...(f.id ? { id: f.id } : {}),
        kind: f.kind,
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
      const before = JSON.stringify(initial.recipe.map((r) => [r.material_id, Number(r.quantity)]));
      const after = JSON.stringify(recipe.map((l) => [l.material_id, Number(l.quantity)]));
      if (!isMaterial && before !== after) await setRecipe(saved.id, recipe.map((l) => ({ material_id: l.material_id, quantity: Number(l.quantity) })));
      onDone(f.id ? `Saved ${f.name.trim()}` : `Added ${f.name.trim()}. Record its opening stock from its page.`);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  return (
    <form className="card sheet" onSubmit={save}>
      <p><button type="button" className="link" onClick={() => onDone()}>← Products</button></p>
      <h1>{f.id ? `Edit ${isMaterial ? 'material' : 'product'}` : 'New product or material'}</h1>
      <div className="seg" role="group" aria-label="Type">
        <button type="button" className={!isMaterial ? 'on' : ''} onClick={() => setF({ ...f, kind: 'product' })}>Product you sell</button>
        <button type="button" className={isMaterial ? 'on' : ''} onClick={() => setF({ ...f, kind: 'material' })}>Material you make things from</button>
      </div>
      <div className="grid2">
        <label>Name<input required value={f.name} onChange={set('name')} autoFocus /></label>
        <label>SKU / code<input required value={f.sku} onChange={set('sku')} /></label>
        <label>Category<input value={f.category} onChange={set('category')} /></label>
        <label>Unit<input value={f.unit} onChange={set('unit')} placeholder={isMaterial ? 'm, yard, kg, litre, pcs' : 'pcs, bottle, set'} /></label>
        <label>{isMaterial ? `Cost per ${f.unit || 'unit'} (₦)` : 'Cost per item (₦)'}<input type="number" inputMode="decimal" min="0" step="0.0001" value={f.cost_price} onChange={set('cost_price')} /></label>
        {!isMaterial && <>
          <label>Selling price in Nigeria (₦)<input type="number" inputMode="decimal" min="0" step="0.01" value={f.sell_price} onChange={set('sell_price')} /></label>
          <label>Selling price in the UK (£)<input type="number" inputMode="decimal" min="0" step="0.01" value={f.sell_price_gbp} onChange={set('sell_price_gbp')} /></label>
        </>}
        <label>Reorder when a store's stock reaches<input type="number" inputMode="decimal" min="0" step="any" value={f.reorder_level} onChange={set('reorder_level')} /></label>
      </div>
      <p className="muted small">The cost updates itself: each delivery received at a price{isMaterial ? '' : ', and each batch made,'} is averaged into it. Set it here only to start from, or to correct it.</p>
      {!isMaterial && (
        <section className="recipe">
          <h2>Materials for one item</h2>
          {materials.length === 0 ? (
            <p className="muted">Add your materials first (type “Material”), then list here what one item uses.</p>
          ) : <>
            {lines.map((l, i) => (
              <div className="recipe-line" key={i}>
                <select value={l.material_id} aria-label="Material" onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, material_id: e.target.value } : x)))}>
                  <option value="">Choose material…</option>
                  {materials.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.unit})</option>)}
                </select>
                <input type="number" inputMode="decimal" min="0" step="any" aria-label="Amount per item" placeholder={`Amount${matById[l.material_id] ? ` (${matById[l.material_id].unit})` : ''}`} value={l.quantity}
                  onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
                <span className="muted r">{matById[l.material_id] ? money((Number(l.quantity) || 0) * Number(matById[l.material_id].cost_price)) : ''}</span>
                <button type="button" className="ghost small" aria-label="Remove" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>
              </div>
            ))}
            <div className="actions">
              <button type="button" className="ghost small" onClick={() => setLines([...lines, { material_id: '', quantity: '' }])}>+ Add material</button>
            </div>
            {lines.length > 0 && <p>Materials per item at today's costs: <b>{money(recipeCost)}</b>. Labour and other costs are added when a batch is made.</p>}
          </>}
        </section>
      )}
      {f.id && <label className="check"><input type="checkbox" checked={f.active} onChange={set('active')} /> Active (untick to archive; its history is kept)</label>}
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="ghost" onClick={() => onDone()} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

function Import({ stock, locations, onDone }: { stock: StockItem[]; locations: Location[]; onDone: (msg: string) => void }) {
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const known = useMemo(() => new Map(stock.map((p) => [p.sku.toLowerCase(), p])), [stock]);

  const columns = [...BASE_COLUMNS, ...locations.map(openingCol)];
  const template = () => download('ifaniwura-products-template.csv',
    columns.join(',') + '\r\n'
    + ['DRS-001', 'Adire maxi dress', 'product', 'Dresses', 'pcs', 0, 45000, 120, 5, ...locations.map((_, i) => [10, 4, 0][i] ?? 0)].join(',') + '\r\n'
    + ['FAB-001', 'Indigo adire fabric', 'material', 'Fabric', 'm', 3500, 0, 0, 20, ...locations.map((_, i) => [60, 0, 0][i] ?? 0)].join(',') + '\r\n');

  const read = async (file: File) => {
    setErr(''); setRows(null);
    const parsed = parseCsv(await file.text());
    const bad: string[] = [];
    const seen = new Set();
    const ok = parsed.map((r, i): ImportRow | null => {
      const line = i + 2;
      const sku = r.sku?.trim();
      if (!sku || !r.name?.trim()) { bad.push(`Row ${line}: needs sku and name`); return null; }
      if (seen.has(sku.toLowerCase())) { bad.push(`Row ${line}: SKU ${sku} appears twice`); return null; }
      seen.add(sku.toLowerCase());
      const n = (v: string | undefined) => Number(String(v ?? '').replace(/[₦,\s]/g, '')) || 0;
      return {
        sku, name: r.name.trim(), category: r.category ?? '', unit: r.unit || 'pcs',
        kind: /^mat/i.test(r.type ?? '') ? 'material' : 'product',
        cost_price: n(r.cost_price), sell_price: n(r.sell_price), sell_price_gbp: n(r.sell_price_gbp),
        reorder_level: Math.max(0, Math.floor(n(r.reorder_level))),
        // Materials may start part-used (12.5 m); products are whole items.
        opening: Object.fromEntries(locations.map((l) => [l.id, Math.max(0, /^mat/i.test(r.type ?? '') ? n(r[openingCol(l)]) : Math.floor(n(r[openingCol(l)])))])),
        exists: known.has(sku.toLowerCase()),
      };
    }).filter((r): r is ImportRow => r !== null);
    setProblems(bad);
    setRows(ok);
  };

  const run = async () => {
    if (!rows) return;
    setBusy(true); setErr('');
    try {
      const payload = rows.map(({ opening: _o, exists: _e, ...p }) => p);
      const { data, error } = await supabase.from('products').upsert(payload, { onConflict: 'sku' }).select('id, sku');
      if (error) throw error;
      // Opening stock only for products new in this import: for an existing
      // product it would be counted on top of what is already recorded.
      const ids = new Map((data as { id: string; sku: string }[]).map((p) => [p.sku, p.id]));
      const openings = rows.filter((r) => !r.exists).flatMap((r) => locations
        .filter((l) => r.opening[l.id] > 0)
        .map((l): NewMovement => ({
          product_id: ids.get(r.sku)!, location_id: l.id, kind: 'opening', quantity: r.opening[l.id],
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
        <label className="file">Choose CSV file<input type="file" accept=".csv,text/csv" onChange={(e) => { const file = e.target.files?.[0]; if (file) read(file); }} /></label>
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
