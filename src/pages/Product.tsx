import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { loadMovements, loadProduction, recordMovement, recordProduction, sendTransfer, undoMovement, undoProduction } from '../data';
import type { Currency, Location, Movement, MovementKind, PageProps, ProductionRun, RecipeLine, StockItem } from '../types';
import { KINDS, dateTime, friendlyError, kindsFor, lowStores, money, num, pct, priceFor, qty, symbol, wholeOnly } from '../format';

type FormKind = MovementKind | 'transfer' | 'make';
type RecipeUse = RecipeLine & { material: StockItem };

interface FormProps {
  product: StockItem;
  workable: Location[];
  storeId: string;
  onClose: () => void;
  onSaved: (text: string) => Promise<void>;
}

export default function Product({ stock, locations, storeId, transfers, refresh, notify, isOwner, profile }: PageProps) {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const product = stock?.find((p) => p.id === id);
  const [moves, setMoves] = useState<Movement[] | null>(null);
  const [form, setForm] = useState<FormKind | null>(null);
  const [runs, setRuns] = useState<ProductionRun[] | null>(null);
  // What the owner is about to undo: one entry, or a whole batch.
  const [undoing, setUndoing] = useState<{ move?: Movement; run?: ProductionRun } | null>(null);
  const [err, setErr] = useState('');

  const loadHistory = useCallback(async () => {
    try { setMoves(await loadMovements({ productId: id, locationId: storeId || undefined })); setErr(''); }
    catch (e) { setErr(friendlyError(e)); }
  }, [id, storeId]);

  const loadRuns = useCallback(async () => {
    try { setRuns(await loadProduction(id)); } catch { setRuns([]); }
  }, [id]);

  useEffect(() => { loadHistory(); loadRuns(); }, [loadHistory, loadRuns]);

  if (!stock) return <p className="muted pad">Loading…</p>;
  if (!product) return <p className="pad">Product not found. <Link to="/stock">Back to stock</Link></p>;

  // Stores this person may record at: staff their own, the owner any.
  const workable = isOwner ? locations : locations.filter((l) => l.id === profile.location_id);
  const kinds = kindsFor(product, isOwner);
  const isMaterial = product.kind === 'material';
  const lows = lowStores(product, locations);
  const inTransit = transfers.filter((t) => t.product_id === product.id).reduce((n, t) => n + Number(t.quantity), 0);
  const saved = async (text: string) => { setForm(null); notify(text); await Promise.all([refresh(), loadHistory(), loadRuns()]); };
  const byId = Object.fromEntries(stock.map((p) => [p.id, p]));
  const recipe = product.recipe.map((r) => ({ ...r, material: byId[r.material_id] })).filter((r): r is RecipeUse => !!r.material);
  const materialCost = recipe.reduce((s, r) => s + r.quantity * Number(r.material.cost_price), 0);
  const cost = Number(product.cost_price);
  // Where this material is used.
  const usedIn = isMaterial ? stock.filter((p) => p.recipe.some((r) => r.material_id === product.id)) : [];

  return (
    <>
      <p><Link to="/stock">← All stock</Link></p>
      <section className="hero card">
        {product.image_url && <img className="hero-photo" src={product.image_url} alt={product.name} />}
        <div>
          <h1>{product.name}</h1>
          <p className="meta">{isMaterial ? 'Material · ' : ''}{product.sku}{product.category ? ` · ${product.category}` : ''}{!product.active ? ' · archived' : ''}</p>
          <dl className="facts">
            <div><dt>{isMaterial ? `Average cost per ${product.unit}` : 'Average cost'}</dt><dd>{money(cost)}</dd></div>
            {!isMaterial && <>
              <div><dt>Price (₦)</dt><dd>{money(product.sell_price)} <small className="muted">{pct(product.sell_price - cost, Number(product.sell_price))} margin</small></dd></div>
              <div><dt>Price (£)</dt><dd>{money(product.sell_price_gbp, 'GBP')}</dd></div>
            </>}
            <div><dt>Reorder at</dt><dd>{qty(product.reorder_level, product)}</dd></div>
          </dl>
        </div>
        <div className="store-counts">
          {locations.map((l) => (
            <div key={l.id} className={`${lows.includes(l) ? 'low' : ''} ${storeId === l.id ? 'here' : ''}`}>
              <span>{l.name}</span>
              <b>{num(product.perStore[l.id] ?? 0)}</b>
            </div>
          ))}
          <div className="sum"><span>All stores</span><b>{num(product.total)}</b></div>
          {inTransit > 0 && <p className="transit-note">+ {qty(inTransit, product)} in transit between stores (<Link to="/transfers">see transfers</Link>)</p>}
        </div>
      </section>

      {product.active && (
        <div className="actions">
          {!isMaterial && <button onClick={() => navigate(`/sell/${product.id}`)}>Sell</button>}
          {!isMaterial && recipe.length > 0 && <button className="ghost" onClick={() => setForm('make')}>Make a batch</button>}
          {kinds.map(([k, v]) => (
            <button key={k} className="ghost" onClick={() => setForm(k)}>{v.verb}</button>
          ))}
          {locations.length > 1 && <button className="ghost" onClick={() => setForm('transfer')}>Send to another store</button>}
          {isOwner && <button className="ghost" onClick={() => navigate(`/products/${product.id}`)}>Edit product</button>}
          {!isMaterial && <button className="ghost" onClick={() => navigate(`/product/${product.id}/label`)}>Label / sticker</button>}
        </div>
      )}

      {form === 'make' ? (
        <MakeForm product={product} recipe={recipe} workable={workable} storeId={storeId} onClose={() => setForm(null)} onSaved={saved} />
      ) : form === 'transfer' ? (
        <TransferForm product={product} locations={locations} workable={workable} storeId={storeId} onClose={() => setForm(null)} onSaved={saved} />
      ) : form && (
        <MoveForm kind={form} product={product} workable={workable} storeId={storeId} onClose={() => setForm(null)} onSaved={saved} />
      )}

      {!isMaterial && (
        <section className="card">
          <h2>Materials for one {product.unit === 'pcs' ? 'item' : product.unit}</h2>
          {recipe.length === 0 ? (
            <p className="muted">No recipe yet. {isOwner
              ? <>Add the materials one item uses under <button className="link" onClick={() => navigate(`/products/${product.id}`)}>Edit product</button>, then use “Make a batch” to turn materials into stock.</>
              : 'The owner adds it under Products.'}</p>
          ) : (
            <table className="stack">
              <thead><tr><th>Material</th><th className="r">Uses</th><th className="r">Cost now</th></tr></thead>
              <tbody>
                {recipe.map((r) => (
                  <tr key={r.material_id}>
                    <td data-l="Material"><Link to={`/product/${r.material_id}`}>{r.material.name}</Link></td>
                    <td data-l="Uses" className="r">{qty(r.quantity, r.material)}</td>
                    <td data-l="Cost now" className="r">{money(r.quantity * Number(r.material.cost_price))}</td>
                  </tr>
                ))}
                <tr className="total"><td data-l="">Materials per item</td><td /><td data-l="Total" className="r"><b>{money(materialCost)}</b></td></tr>
              </tbody>
            </table>
          )}
          {runs && runs.length > 0 && <>
            <h3>Recent batches</h3>
            <table className="stack">
              <thead><tr><th>When</th><th>Store</th><th className="r">Made</th><th className="r">Materials</th><th className="r">Labour + other</th><th className="r">Cost each</th><th>By</th>{isOwner && <th />}</tr></thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className={r.undone_at ? 'dim' : ''}>
                    <td data-l="When">{dateTime(r.created_at)}{r.undone_at && <span className="status s-cancelled" title={r.undo_reason}> undone</span>}</td>
                    <td data-l="Store">{r.locations?.name}</td>
                    <td data-l="Made" className="r">{qty(r.quantity, product)}</td>
                    <td data-l="Materials" className="r">{money(r.materials_cost)}</td>
                    <td data-l="Labour + other" className="r">{money(Number(r.labour_cost) + Number(r.other_cost))}</td>
                    <td data-l="Cost each" className="r"><b>{money(r.unit_cost)}</b></td>
                    <td data-l="By">{r.profiles?.full_name || '—'}</td>
                    {isOwner && <td>{!r.undone_at && <button className="link" onClick={() => setUndoing({ run: r })}>Undo batch</button>}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </>}
        </section>
      )}
      {isMaterial && usedIn.length > 0 && (
        <p className="muted">Used in: {usedIn.map((p, i) => <Fragment key={p.id}>{i ? ', ' : ''}<Link to={`/product/${p.id}`}>{p.name}</Link></Fragment>)}</p>
      )}

      {undoing && <UndoBox target={undoing} product={product} onClose={() => setUndoing(null)} onDone={saved} />}
      <h2>History{storeId ? ` · ${locations.find((l) => l.id === storeId)?.name ?? ''}` : ''}</h2>
      {err && <p className="error">{err}</p>}
      {!moves ? <p className="muted">Loading…</p>
        : moves.length === 0 ? <p className="muted">Nothing recorded yet.</p>
        : <MoveTable moves={moves} showStore={!storeId} onUndo={isOwner ? (m) => setUndoing({ move: m }) : undefined} />}
    </>
  );
}

export const UNDOABLE: MovementKind[] = ['receive', 'opening', 'damage', 'adjust'];

export function MoveTable({ moves, showProduct = false, showStore = true, onUndo }: { moves: Movement[]; showProduct?: boolean; showStore?: boolean; onUndo?: (m: Movement) => void }) {
  // Lines that have been reversed, among those shown.
  const undone = new Set(moves.map((m) => m.reverses).filter((x): x is number => x != null));
  return (
    <div className="scroll">
      <table className="stack">
        <thead>
          <tr>
            <th>When</th>
            {showProduct && <th>Product</th>}
            {showStore && <th>Store</th>}
            <th>What</th>
            <th className="r">Qty</th>
            <th className="r">Price</th>
            <th>By</th>
            <th>Note</th>
            {onUndo && <th />}
          </tr>
        </thead>
        <tbody>
          {moves.map((m) => (
            <tr key={m.id} className={undone.has(m.id) || m.reverses ? 'dim' : ''}>
              <td data-l="When">{dateTime(m.created_at)}</td>
              {showProduct && <td data-l="Product"><Link to={`/product/${m.product_id}`}>{m.products?.name ?? '—'}</Link></td>}
              {showStore && <td data-l="Store">{m.locations?.name ?? '—'}</td>}
              <td data-l="What">{m.reverses ? 'Undo: ' : ''}{KINDS[m.kind]?.label ?? m.kind}{undone.has(m.id) && <span className="status s-cancelled"> undone</span>}{m.receipt_id && <> · <Link to={`/receipt/${m.receipt_id}`}>receipt</Link></>}</td>
              <td data-l="Qty" className={`r ${m.quantity < 0 ? 'neg' : 'pos'}`}>{m.quantity > 0 ? '+' : ''}{num(m.quantity)}</td>
              <td data-l="Price" className="r">{m.unit_price != null ? money(m.unit_price, m.locations?.currency) : ''}</td>
              <td data-l="By">{m.profiles?.full_name || '—'}</td>
              <td data-l="Note">{m.note}</td>
              {onUndo && <td>{UNDOABLE.includes(m.kind) && !m.reverses && !undone.has(m.id) && <button className="link" onClick={() => onUndo(m)}>Undo</button>}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StorePicker({ value, onChange, options, label = 'Store' }: { value: string; onChange: (id: string) => void; options: Location[]; label?: string }) {
  // A single choice is made for the person, and a choice that is no longer
  // offered (the "To" list changes with "From") is cleared.
  const only = options.length === 1 ? options[0].id : null;
  useEffect(() => {
    if (only && value !== only) onChange(only);
    else if (!only && value && !options.some((l) => l.id === value)) onChange('');
  }, [only, value, options, onChange]);
  if (options.length === 1) return <p className="muted">{label}: <b>{options[0].name}</b></p>;
  return (
    <label>{label}
      <select value={value} onChange={(e) => onChange(e.target.value)} required>
        <option value="" disabled>Choose…</option>
        {options.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
    </label>
  );
}

function MoveForm({ kind, product, workable, storeId, onClose, onSaved }: FormProps & { kind: MovementKind }) {
  const k = KINDS[kind];
  const [loc, setLoc] = useState(workable.some((l) => l.id === storeId) ? storeId : workable.length === 1 ? workable[0].id : '');
  const location = workable.find((l) => l.id === loc);
  const cur = location?.currency ?? 'NGN';
  // Cost prices are kept in ₦; a UK delivery's cost is left for the person to type.
  const defaultPrice = (c: Currency): number | string => (kind === 'receive' || kind === 'opening') ? (c === 'NGN' ? product.cost_price : '')
    : (kind === 'sale' || kind === 'return') ? priceFor(product, c) : '';
  const [qtyText, setQty] = useState('');
  const [direction, setDirection] = useState<1 | -1>(-1); // adjust only
  const [price, setPrice] = useState(String(defaultPrice(cur) ?? ''));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // A delivery: the price can be per unit or for the lot, plus tax and delivery,
  // which are spread over every unit to give the true (landed) cost.
  const isDelivery = kind === 'receive';
  const [priceIs, setPriceIs] = useState<'each' | 'total'>('each');
  const [tax, setTax] = useState('');
  const [delivery, setDelivery] = useState('');

  const pickStore = (id: string) => {
    setLoc(id);
    setPrice(String(defaultPrice(workable.find((l) => l.id === id)?.currency ?? 'NGN') ?? ''));
  };

  const n = Number(qtyText);
  const whole = wholeOnly(product);
  const sign = k.sign || direction;
  const here = loc ? product.perStore[loc] ?? 0 : 0;
  const after = here + sign * (n || 0);
  const priced = kind !== 'adjust' && kind !== 'damage';
  const goods = price === '' ? null : Number(price) * (isDelivery && priceIs === 'total' ? 1 : n || 0);
  const extras = isDelivery ? (Number(tax) || 0) + (Number(delivery) || 0) : 0;
  const landedTotal = goods === null ? (extras ? extras : null) : goods + extras;
  const unitCost = isDelivery ? (landedTotal !== null && n > 0 ? Math.round((landedTotal / n) * 100) / 100 : null) : (price !== '' ? Number(price) : null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!loc || !location) { setErr('Choose a store.'); return; }
    if (!(n > 0) || (whole && !Number.isInteger(n))) { setErr(whole ? 'Enter a whole number above 0.' : 'Enter an amount above 0.'); return; }
    if (kind === 'adjust' && !note.trim()) { setErr('Say why the count is being corrected.'); return; }
    if (after < 0) { setErr(`Only ${num(here)} in stock at ${location.name}.`); return; }
    setBusy(true); setErr('');
    try {
      await recordMovement({
        product_id: product.id,
        location_id: loc,
        kind,
        quantity: sign * n,
        unit_price: priced ? unitCost : null,
        // Keep the sums with the delivery, so the cost can be checked later.
        note: [note.trim(), isDelivery && extras ? `${goods !== null ? `goods ${money(goods, cur)}` : ''}${Number(tax) ? `, tax ${money(Number(tax), cur)}` : ''}${Number(delivery) ? `, delivery ${money(Number(delivery), cur)}` : ''}`.replace(/^, /, '') : ''].filter(Boolean).join(' · '),
      });
      onSaved(`${k.label} at ${location.name}: ${qty(n, product)} of ${product.name}`);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  return (
    <form className="card sheet" onSubmit={save}>
      <h2>{k.verb}</h2>
      <StorePicker value={loc} onChange={pickStore} options={workable} />
      {kind === 'adjust' && (
        <div className="seg" role="group" aria-label="Direction">
          <button type="button" className={direction === -1 ? 'on' : ''} onClick={() => setDirection(-1)}>Remove from count</button>
          <button type="button" className={direction === 1 ? 'on' : ''} onClick={() => setDirection(1)}>Add to count</button>
        </div>
      )}
      <div className="grid2">
        <label>Quantity ({product.unit})
          <input type="number" inputMode={whole ? 'numeric' : 'decimal'} min={whole ? 1 : 0} step={whole ? 1 : 'any'} required autoFocus value={qtyText} onChange={(e) => setQty(e.target.value)} />
        </label>
        {priced && !isDelivery && (
          <label>{kind === 'opening' ? `Cost per unit (${symbol(cur)})` : `Price per unit (${symbol(cur)})`}
            <input type="number" inputMode="decimal" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
        )}
        {isDelivery && (
          <label>Price paid ({symbol(cur)})
            <span className="money-in">
              <select value={priceIs} aria-label="Price is" onChange={(e) => {
                const to = e.target.value as 'each' | 'total';
                // Keep the same money when switching: each × quantity ⇄ total.
                if (price !== '' && n > 0) setPrice(String(to === 'total' ? Math.round(Number(price) * n * 100) / 100 : Math.round((Number(price) / n) * 100) / 100));
                setPriceIs(to);
              }}>
                <option value="each">each</option>
                <option value="total">for all</option>
              </select>
              <input type="number" inputMode="decimal" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
            </span>
          </label>
        )}
        {isDelivery && <>
          <label>Tax / VAT on this purchase ({symbol(cur)}, optional)<input type="number" inputMode="decimal" min="0" step="0.01" value={tax} onChange={(e) => setTax(e.target.value)} /></label>
          <label>Delivery and other charges ({symbol(cur)}, optional)<input type="number" inputMode="decimal" min="0" step="0.01" value={delivery} onChange={(e) => setDelivery(e.target.value)} /></label>
        </>}
      </div>
      {isDelivery && landedTotal !== null && n > 0 && (
        <p className="landed">Total cost {money(landedTotal, cur)} ÷ {qty(n, product)} = <b>{money(unitCost ?? 0, cur)} per {product.unit}</b>{extras ? ' including tax and delivery' : ''}.</p>
      )}
      <label>{kind === 'adjust' ? 'Reason (required)' : 'Note (optional)'}
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === 'receive' ? 'Supplier, invoice no.' : kind === 'sale' ? 'Customer, receipt no.' : ''} />
      </label>
      {location && <p className="muted">Stock at {location.name} after this: <b className={after < 0 ? 'neg' : ''}>{qty(after, product)}</b></p>}
      {(kind === 'receive' || kind === 'opening') && <p className="muted small">This cost updates the average cost of {product.name}{isDelivery ? ', and shows in Profit → Purchases' : ''}. Leave it empty if you don't know it.{isDelivery ? ' Don’t also record this tax or delivery as an expense, or it counts twice.' : ''}</p>}
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="ghost" onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

function TransferForm({ product, locations, workable, storeId, onClose, onSaved }: FormProps & { locations: Location[] }) {
  const [from, setFrom] = useState(workable.some((l) => l.id === storeId) ? storeId : workable.length === 1 ? workable[0].id : '');
  const [to, setTo] = useState('');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const n = Number(qty);
  const whole = wholeOnly(product);
  const available = from ? product.perStore[from] ?? 0 : 0;
  const name = (id: string) => locations.find((l) => l.id === id)?.name ?? '';

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!from || !to) { setErr('Choose both stores.'); return; }
    if (from === to) { setErr('Choose two different stores.'); return; }
    if (!(n > 0) || (whole && !Number.isInteger(n))) { setErr(whole ? 'Enter a whole number above 0.' : 'Enter an amount above 0.'); return; }
    if (n > available) { setErr(`Only ${num(available)} in stock at ${name(from)}.`); return; }
    setBusy(true); setErr('');
    try {
      await sendTransfer({ productId: product.id, from, to, quantity: n, note: note.trim() });
      onSaved(`Sent ${num(n)} ${product.unit} from ${name(from)} to ${name(to)}. ${name(to)} confirms when it arrives.`);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  return (
    <form className="card sheet" onSubmit={save}>
      <h2>Send to another store</h2>
      <div className="grid2">
        <StorePicker label="From" value={from} onChange={setFrom} options={workable} />
        <StorePicker label="To" value={to} onChange={setTo} options={locations.filter((l) => l.id !== from)} />
      </div>
      <div className="grid2">
        <label>Quantity ({product.unit})
          <input type="number" inputMode={whole ? 'numeric' : 'decimal'} min={whole ? 1 : 0} step={whole ? 1 : 'any'} required value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        <label>Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Courier, waybill no." />
        </label>
      </div>
      {from && <p className="muted">{num(available)} {product.unit} at {name(from)}. The stock leaves {name(from)} now and is added to {to ? name(to) : 'the other store'} when they confirm it arrived.</p>}
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Sending…' : 'Send'}</button>
        <button type="button" className="ghost" onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

function MakeForm({ product, recipe, workable, storeId, onClose, onSaved }: FormProps & { recipe: RecipeUse[] }) {
  const [loc, setLoc] = useState(workable.some((l) => l.id === storeId) ? storeId : workable.length === 1 ? workable[0].id : '');
  const [count, setCount] = useState('');
  const [labour, setLabour] = useState('');
  const [other, setOther] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const n = Number(count);
  const valid = n > 0 && Number.isInteger(n);
  const location = workable.find((l) => l.id === loc);
  const lines = recipe.map((r) => {
    const need = r.quantity * (valid ? n : 1);
    const have = loc ? r.material.perStore[loc] ?? 0 : 0;
    return { ...r, need, have, short: valid && need > have + 1e-9 };
  });
  const materials = lines.reduce((s, r) => s + r.need * Number(r.material.cost_price), 0);
  const extra = (Number(labour) || 0) + (Number(other) || 0);
  const each = valid ? (materials + extra) / n : 0;
  // How many the store's materials allow.
  const canMake = loc ? Math.floor(Math.min(...lines.map((r) => r.have / r.quantity)) + 1e-9) : null;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!loc || !location) { setErr('Choose a store.'); return; }
    if (!valid) { setErr('Enter how many you made: a whole number above 0.'); return; }
    if (lines.some((r) => r.short)) { setErr(`Not enough materials at ${location.name} for ${num(n)}.`); return; }
    if ((Number(labour) || 0) < 0 || (Number(other) || 0) < 0) { setErr('Costs cannot be negative.'); return; }
    setBusy(true); setErr('');
    try {
      await recordProduction({ productId: product.id, locationId: loc, quantity: n, labour: Number(labour) || 0, other: Number(other) || 0, note: note.trim() });
      onSaved(`Made ${qty(n, product)} of ${product.name} at ${location.name}, ${money(each)} each`);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  return (
    <form className="card sheet" onSubmit={save}>
      <h2>Make a batch</h2>
      <p className="muted small">The materials are taken out of the store's stock and the finished {product.name} added to it.</p>
      <StorePicker value={loc} onChange={setLoc} options={workable} />
      <div className="grid2">
        <label>How many made ({product.unit})
          <input type="number" inputMode="numeric" min="1" step="1" required autoFocus value={count} onChange={(e) => setCount(e.target.value)} />
        </label>
        <label>Labour for this batch (₦)
          <input type="number" inputMode="decimal" min="0" step="0.01" value={labour} onChange={(e) => setLabour(e.target.value)} placeholder="Filling, labelling, packing pay" />
        </label>
        <label>Other costs for this batch (₦)
          <input type="number" inputMode="decimal" min="0" step="0.01" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Gas, power, filtering, transport" />
        </label>
        <label>Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Batch no. (e.g. HON-2612-01), who made it" />
        </label>
      </div>
      {loc && (
        <table className="stack">
          <thead><tr><th>Material</th><th className="r">{valid ? 'Needed' : 'Per item'}</th><th className="r">At {location?.name}</th></tr></thead>
          <tbody>
            {lines.map((r) => (
              <tr key={r.material_id} className={r.short ? 'short' : ''}>
                <td data-l="Material">{r.material.name}</td>
                <td data-l={valid ? 'Needed' : 'Per item'} className="r">{qty(r.need, r.material)}</td>
                <td data-l={`At ${location?.name}`} className={`r ${r.short ? 'neg' : ''}`}>{qty(r.have, r.material)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {location && canMake != null && <p className="muted">Materials at {location.name} are enough for <b>{num(Math.max(canMake, 0))}</b>.</p>}
      {valid && (
        <p className="cost-line">Materials {money(materials)} + labour and other {money(extra)} = <b>{money(materials + extra)}</b>, so <b>{money(each)}</b> each.</p>
      )}
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Saving…' : 'Save batch'}</button>
        <button type="button" className="ghost" onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

// A product photo, or an empty tile so rows line up.
export function Thumb({ src, small }: { src?: string | null; small?: boolean }) {
  return src
    ? <img className={`thumb${small ? ' sm' : ''}`} src={src} alt="" loading="lazy" />
    : <span className={`thumb empty${small ? ' sm' : ''}`} aria-hidden="true" />;
}

// Owner only: reverse a mistaken entry or batch, with a reason. Both lines stay
// in the history, marked, and cancel each other out in stock and in Profit.
function UndoBox({ target, product, onClose, onDone }: { target: { move?: Movement; run?: ProductionRun }; product: StockItem; onClose: () => void; onDone: (msg: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const { move, run } = target;
  const what = move
    ? `${KINDS[move.kind]?.label ?? move.kind} of ${num(Math.abs(move.quantity))} ${product.unit} on ${dateTime(move.created_at)}${move.locations ? ` at ${move.locations.name}` : ''}`
    : `the batch of ${num(run!.quantity)} ${product.unit} made on ${dateTime(run!.created_at)}${run!.locations ? ` at ${run!.locations.name}` : ''}`;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) { setErr('Say why, so the history explains itself.'); return; }
    setBusy(true); setErr('');
    try {
      if (move) await undoMovement(move.id, reason.trim()); else await undoProduction(run!.id, reason.trim());
      await onDone(`Undone: ${what}`);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };
  return (
    <form className="card sheet warn" onSubmit={save}>
      <h2>Undo {move ? 'this entry' : 'this batch'}?</h2>
      <p>Undo {what}.</p>
      <p className="muted small">{move
        ? `Its quantity is taken back out of stock and its cost out of ${product.name}'s average cost. It stays in the history, marked “undone”, with your reason.`
        : `The ${product.unit} made are taken out of stock and the materials they used are put back. A batch already partly sold can’t be undone.`}</p>
      <label>Reason (required)<input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus placeholder={move ? 'e.g. Made in-house, not bought: recorded as a batch instead' : 'e.g. Wrong number entered'} /></label>
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Undoing…' : 'Undo'}</button>
        <button type="button" className="ghost" onClick={onClose} disabled={busy}>Keep it</button>
      </div>
    </form>
  );
}
