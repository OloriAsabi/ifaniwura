import React, { useCallback, useEffect, useState } from 'react';
import { go } from '../route';
import { loadMovements, recordMovement, sendTransfer } from '../data';
import { KINDS, dateTime, friendlyError, lowStores, money, num, priceFor, symbol } from '../format';

export default function Product({ id, stock, locations, storeId, transfers, refresh, notify, isOwner, profile }) {
  const product = stock?.find((p) => p.id === id);
  const [moves, setMoves] = useState(null);
  const [form, setForm] = useState(null); // a KINDS key, or 'transfer'
  const [err, setErr] = useState('');

  const loadHistory = useCallback(async () => {
    try { setMoves(await loadMovements({ productId: id, locationId: storeId || undefined })); setErr(''); }
    catch (e) { setErr(friendlyError(e)); }
  }, [id, storeId]);

  useEffect(() => { loadHistory(); }, [loadHistory]);

  if (!stock) return <p className="muted pad">Loading…</p>;
  if (!product) return <p className="pad">Product not found. <a href="#stock">Back to stock</a></p>;

  // Stores this person may record at: staff their own, the owner any.
  const workable = isOwner ? locations : locations.filter((l) => l.id === profile.location_id);
  const kinds = Object.entries(KINDS).filter(([, v]) => !v.system && (v.staff || isOwner));
  const lows = lowStores(product, locations);
  const inTransit = transfers.filter((t) => t.product_id === product.id).reduce((n, t) => n + t.quantity, 0);
  const saved = async (text) => { setForm(null); notify(text); await Promise.all([refresh(), loadHistory()]); };

  return (
    <>
      <p><a href="#stock">← All stock</a></p>
      <section className="hero card">
        <div>
          <h1>{product.name}</h1>
          <p className="meta">{product.sku}{product.category ? ` · ${product.category}` : ''}{!product.active ? ' · archived' : ''}</p>
          <dl className="facts">
            <div><dt>Cost</dt><dd>{money(product.cost_price)}</dd></div>
            <div><dt>Price (₦)</dt><dd>{money(product.sell_price)}</dd></div>
            <div><dt>Price (£)</dt><dd>{money(product.sell_price_gbp, 'GBP')}</dd></div>
            <div><dt>Reorder at</dt><dd>{num(product.reorder_level)} {product.unit}</dd></div>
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
          {inTransit > 0 && <p className="transit-note">+ {num(inTransit)} {product.unit} in transit between stores (<a href="#transfers">see transfers</a>)</p>}
        </div>
      </section>

      {product.active && (
        <div className="actions">
          {kinds.map(([k, v]) => (
            <button key={k} className={k === 'sale' ? '' : 'ghost'} onClick={() => setForm(k)}>{v.verb}</button>
          ))}
          {locations.length > 1 && <button className="ghost" onClick={() => setForm('transfer')}>Send to another store</button>}
          {isOwner && <button className="ghost" onClick={() => go('products', product.id)}>Edit product</button>}
        </div>
      )}

      {form === 'transfer' ? (
        <TransferForm product={product} locations={locations} workable={workable} storeId={storeId} onClose={() => setForm(null)} onSaved={saved} />
      ) : form && (
        <MoveForm kind={form} product={product} workable={workable} storeId={storeId} onClose={() => setForm(null)} onSaved={saved} />
      )}

      <h2>History{storeId ? ` · ${locations.find((l) => l.id === storeId)?.name ?? ''}` : ''}</h2>
      {err && <p className="error">{err}</p>}
      {!moves ? <p className="muted">Loading…</p>
        : moves.length === 0 ? <p className="muted">Nothing recorded yet.</p>
        : <MoveTable moves={moves} showStore={!storeId} />}
    </>
  );
}

export function MoveTable({ moves, showProduct = false, showStore = true }) {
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
          </tr>
        </thead>
        <tbody>
          {moves.map((m) => (
            <tr key={m.id}>
              <td data-l="When">{dateTime(m.created_at)}</td>
              {showProduct && <td data-l="Product"><a href={`#product/${m.product_id}`}>{m.products?.name ?? '—'}</a></td>}
              {showStore && <td data-l="Store">{m.locations?.name ?? '—'}</td>}
              <td data-l="What">{KINDS[m.kind]?.label ?? m.kind}</td>
              <td data-l="Qty" className={`r ${m.quantity < 0 ? 'neg' : 'pos'}`}>{m.quantity > 0 ? '+' : ''}{num(m.quantity)}</td>
              <td data-l="Price" className="r">{m.unit_price != null ? money(m.unit_price, m.locations?.currency) : ''}</td>
              <td data-l="By">{m.profiles?.full_name || '—'}</td>
              <td data-l="Note">{m.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StorePicker({ value, onChange, options, label = 'Store' }) {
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

function MoveForm({ kind, product, workable, storeId, onClose, onSaved }) {
  const k = KINDS[kind];
  const [loc, setLoc] = useState(workable.some((l) => l.id === storeId) ? storeId : workable.length === 1 ? workable[0].id : '');
  const location = workable.find((l) => l.id === loc);
  const cur = location?.currency ?? 'NGN';
  // Cost prices are kept in ₦; a UK delivery's cost is left for the person to type.
  const defaultPrice = (c) => (kind === 'receive' || kind === 'opening') ? (c === 'NGN' ? product.cost_price : '')
    : (kind === 'sale' || kind === 'return') ? priceFor(product, c) : '';
  const [qty, setQty] = useState('');
  const [direction, setDirection] = useState(-1); // adjust only
  const [price, setPrice] = useState(String(defaultPrice(cur) ?? ''));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const pickStore = (id) => {
    setLoc(id);
    setPrice(String(defaultPrice(workable.find((l) => l.id === id)?.currency ?? 'NGN') ?? ''));
  };

  const n = Math.floor(Number(qty));
  const sign = k.sign || direction;
  const here = loc ? product.perStore[loc] ?? 0 : 0;
  const after = here + sign * (n || 0);
  const priced = kind !== 'adjust' && kind !== 'damage';

  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!loc) { setErr('Choose a store.'); return; }
    if (!(n > 0)) { setErr('Enter a whole number above 0.'); return; }
    if (kind === 'adjust' && !note.trim()) { setErr('Say why the count is being corrected.'); return; }
    if (after < 0) { setErr(`Only ${num(here)} in stock at ${location.name}.`); return; }
    setBusy(true); setErr('');
    try {
      await recordMovement({
        product_id: product.id,
        location_id: loc,
        kind,
        quantity: sign * n,
        unit_price: priced && price !== '' ? Number(price) : null,
        note: note.trim(),
      });
      onSaved(`${k.label} at ${location.name}: ${num(n)} ${product.unit} of ${product.name}`);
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
          <input type="number" inputMode="numeric" min="1" step="1" required autoFocus value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        {priced && (
          <label>{kind === 'receive' || kind === 'opening' ? `Cost per unit (${symbol(cur)})` : `Price per unit (${symbol(cur)})`}
            <input type="number" inputMode="decimal" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
        )}
      </div>
      <label>{kind === 'adjust' ? 'Reason (required)' : 'Note (optional)'}
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === 'receive' ? 'Supplier, invoice no.' : kind === 'sale' ? 'Customer, receipt no.' : ''} />
      </label>
      {loc && <p className="muted">Stock at {location.name} after this: <b className={after < 0 ? 'neg' : ''}>{num(after)} {product.unit}</b></p>}
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="ghost" onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

function TransferForm({ product, locations, workable, storeId, onClose, onSaved }) {
  const [from, setFrom] = useState(workable.some((l) => l.id === storeId) ? storeId : workable.length === 1 ? workable[0].id : '');
  const [to, setTo] = useState('');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const n = Math.floor(Number(qty));
  const available = from ? product.perStore[from] ?? 0 : 0;
  const name = (id) => locations.find((l) => l.id === id)?.name ?? '';

  const save = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!from || !to) { setErr('Choose both stores.'); return; }
    if (from === to) { setErr('Choose two different stores.'); return; }
    if (!(n > 0)) { setErr('Enter a whole number above 0.'); return; }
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
          <input type="number" inputMode="numeric" min="1" step="1" required value={qty} onChange={(e) => setQty(e.target.value)} />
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
