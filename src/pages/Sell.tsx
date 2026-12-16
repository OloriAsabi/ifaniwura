import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { loadReceipts, recordSale } from '../data';
import { PAYMENTS, dateTime, friendlyError, money, num, paymentLabel, priceFor, qty, receiptNo, symbol } from '../format';
import { StorePicker } from './Product';
import type { PageProps, PaymentMethod, Receipt, StockItem } from '../types';

// Quantity and price hold the input's text while typing.
interface CartLine { product_id: string; quantity: string; price: string }

export default function Sell({ stock, locations, storeId, isOwner, profile, refresh, notify }: PageProps) {
  const { productId: id } = useParams();
  const navigate = useNavigate();
  const prefilled = useRef('');
  // Stores this person may sell at: staff their own, the owner any.
  const workable = useMemo(() => (isOwner ? locations : locations.filter((l) => l.id === profile.location_id)), [isOwner, locations, profile.location_id]);
  const [loc, setLoc] = useState(workable.some((l) => l.id === storeId) ? storeId : workable.length === 1 ? workable[0].id : '');
  const store = workable.find((l) => l.id === loc);
  const cur = store?.currency ?? 'NGN';

  const [lines, setLines] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState('');
  const [phone, setPhone] = useState('');
  const [payment, setPayment] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [recent, setRecent] = useState<Receipt[] | null>(null);

  const sellable = useMemo(() => (stock ?? []).filter((p) => p.kind === 'product' && p.active), [stock]);
  const byId = useMemo(() => Object.fromEntries(sellable.map((p) => [p.id, p])), [sellable]);
  const have = (p: StockItem) => (loc ? p.perStore[loc] ?? 0 : 0);

  const add = (p: StockItem) => setLines((ls) => {
    const at = ls.findIndex((l) => l.product_id === p.id);
    if (at >= 0) return ls.map((l, i) => (i === at ? { ...l, quantity: String((Number(l.quantity) || 0) + 1) } : l));
    return [...ls, { product_id: p.id, quantity: '1', price: String(priceFor(p, cur) || '') }];
  });

  // "Sell" on a product's page lands here with that product in the basket.
  useEffect(() => {
    if (!id || !byId[id] || prefilled.current === id) return;
    prefilled.current = id;
    add(byId[id]);
    navigate('/sell', { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, byId]);

  useEffect(() => {
    setRecent(null);
    loadReceipts(isOwner ? storeId || undefined : profile.location_id ?? undefined).then(setRecent).catch(() => setRecent([]));
  }, [isOwner, storeId, profile.location_id]);

  // Prices follow the store's currency: ₦ in Nigeria, £ in the UK.
  const pickStore = (next: string) => {
    if (next === loc) return;
    const c = workable.find((l) => l.id === next)?.currency ?? 'NGN';
    setLoc(next);
    setLines((ls) => ls.map((l) => (byId[l.product_id] ? { ...l, price: String(priceFor(byId[l.product_id], c) || '') } : l)));
  };

  const set = (i: number, patch: Partial<CartLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((s, l) => s + Math.round((Number(l.quantity) || 0) * (Number(l.price) || 0) * 100) / 100, 0);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!loc || !store) { setErr('Choose a store.'); return; }
    if (!lines.length) { setErr('Add at least one item.'); return; }
    for (const l of lines) {
      const p = byId[l.product_id];
      const n = Number(l.quantity);
      if (!p) { setErr('An item in the basket is no longer for sale. Remove it.'); return; }
      if (!(n > 0) || !Number.isInteger(n)) { setErr(`Enter a whole number for ${p.name}.`); return; }
      if (l.price === '' || !(Number(l.price) >= 0)) { setErr(`Enter a price for ${p.name}.`); return; }
      if (n > have(p)) { setErr(`Only ${qty(have(p), p)} of ${p.name} at ${store.name}.`); return; }
    }
    setBusy(true); setErr('');
    try {
      const receiptId = await recordSale({
        locationId: loc,
        lines: lines.map((l) => ({ product_id: l.product_id, quantity: Number(l.quantity), unit_price: Number(l.price) })),
        customerName: customer.trim(), customerPhone: phone.trim(), payment, note: note.trim(),
      });
      notify(`Sold at ${store.name}: ${money(total, cur)}`);
      await refresh();
      navigate(`/receipt/${receiptId}`);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  if (!stock) return <p className="muted pad">Loading…</p>;

  return (
    <>
      <h1 className="page-title">Sell</h1>
      <form className="card" onSubmit={save}>
        <StorePicker value={loc} onChange={pickStore} options={workable} />

        <label>Add an item
          <select value="" onChange={(e) => { const p = byId[e.target.value]; if (p) add(p); }} disabled={!loc}>
            <option value="">{loc ? 'Choose a product…' : 'Choose a store first'}</option>
            {sellable.map((p) => (
              <option key={p.id} value={p.id} disabled={have(p) <= 0}>
                {p.name} · {have(p) > 0 ? `${num(have(p))} in stock` : 'none in stock'}
              </option>
            ))}
          </select>
        </label>

        {lines.length === 0 ? <p className="muted">The basket is empty.</p> : (
          <div className="cart">
            {lines.map((l, i) => {
              const p = byId[l.product_id];
              const over = p && Number(l.quantity) > have(p);
              return (
                <div className="cart-line" key={l.product_id}>
                  <span className="row-main">
                    <span className="name">{p?.name ?? 'No longer for sale'}</span>
                    <span className={`meta ${over ? 'neg' : ''}`}>{p ? `${qty(have(p), p)} at ${store?.name ?? 'this store'}` : ''}</span>
                  </span>
                  <label>Qty
                    <input type="number" inputMode="numeric" min="1" step="1" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} />
                  </label>
                  <label>Price ({symbol(cur)})
                    <input type="number" inputMode="decimal" min="0" step="0.01" value={l.price} onChange={(e) => set(i, { price: e.target.value })} />
                  </label>
                  <b className="r">{money((Number(l.quantity) || 0) * (Number(l.price) || 0), cur)}</b>
                  <button type="button" className="ghost small" aria-label={`Remove ${p?.name ?? 'item'}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>
                </div>
              );
            })}
            <p className="cart-total">Total <b>{money(total, cur)}</b></p>
          </div>
        )}

        <div className="grid2">
          <label>Customer name (optional)<input value={customer} onChange={(e) => setCustomer(e.target.value)} autoComplete="off" /></label>
          <label>Customer phone (optional, for WhatsApp)<input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" placeholder={cur === 'GBP' ? '07…' : '080…'} /></label>
        </div>
        <div className="seg" role="group" aria-label="Paid by">
          {PAYMENTS.map(([k, label]) => (
            <button type="button" key={k} className={payment === k ? 'on' : ''} onClick={() => setPayment(k)}>{label}</button>
          ))}
        </div>
        <label>Note (optional)<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Delivery address, order no." /></label>
        {err && <p className="error">{err}</p>}
        <div className="actions">
          <button disabled={busy || !lines.length}>{busy ? 'Saving…' : `Complete sale${lines.length ? ` · ${money(total, cur)}` : ''}`}</button>
          {lines.length > 0 && <button type="button" className="ghost" disabled={busy} onClick={() => { setLines([]); setErr(''); }}>Clear basket</button>}
        </div>
      </form>

      <h2>Recent receipts</h2>
      {!recent ? <p className="muted">Loading…</p> : recent.length === 0 ? <p className="muted">No sales yet.</p> : (
        <ul className="list">
          {recent.map((r) => (
            <li key={r.id}>
              <button className="row" onClick={() => navigate(`/receipt/${r.id}`)}>
                <span className="row-main">
                  <span className="name">{receiptNo(r.number, r.locations?.name)}{r.customer_name ? ` · ${r.customer_name}` : ''}</span>
                  <span className="meta">{dateTime(r.created_at)} · {paymentLabel(r.payment_method)} · {r.profiles?.full_name || '—'}</span>
                </span>
                <span className="qty">{money(r.total, r.currency)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
