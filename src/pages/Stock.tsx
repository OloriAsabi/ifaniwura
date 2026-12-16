import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { lowStores, money, num, qty } from '../format';
import { Thumb } from './Product';
import type { ItemKind, PageProps, StockItem } from '../types';

export default function Stock({ stock, locations, store, storeId }: PageProps) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [view, setView] = useState<ItemKind>('product');

  const viewed = useMemo(() => (store ? [store] : locations), [store, locations]);
  const allActive = useMemo(() => (stock ?? []).filter((p) => p.active), [stock]);
  const active = useMemo(() => allActive.filter((p) => p.kind === view), [allActive, view]);
  const hasMaterials = allActive.some((p) => p.kind === 'material');
  const lowMaterials = useMemo(() => allActive.filter((p) => p.kind === 'material' && lowStores(p, viewed).length).length, [allActive, viewed]);
  const lowOf = (p: StockItem) => lowStores(p, viewed);
  const low = useMemo(() => active.filter((p) => lowStores(p, viewed).length), [active, viewed]);
  const categories = useMemo(() => [...new Set(active.map((p) => p.category).filter(Boolean))].sort(), [active]);
  const totals = useMemo(() => ({
    units: active.reduce((s, p) => s + p.on_hand, 0),
    value: active.reduce((s, p) => s + p.stock_value, 0),
  }), [active]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return active.filter((p) =>
      (!cat || p.category === cat) &&
      (!lowOnly || lowStores(p, viewed).length) &&
      (!needle || p.name.toLowerCase().includes(needle) || p.sku.toLowerCase().includes(needle)));
  }, [active, q, cat, lowOnly, viewed]);

  if (!stock) return <p className="muted pad">Loading stock…</p>;

  return (
    <>
      <h1 className="page-title">{store ? `${store.name} stock` : 'All stores'}</h1>
      {hasMaterials && (
        <div className="seg" role="group" aria-label="Show">
          <button type="button" className={view === 'product' ? 'on' : ''} onClick={() => setView('product')}>Products</button>
          <button type="button" className={view === 'material' ? 'on' : ''} onClick={() => setView('material')}>Materials{lowMaterials ? ` · ${num(lowMaterials)} low` : ''}</button>
        </div>
      )}
      <section className="stats">
        <div><b>{num(active.length)}</b><span>{view === 'material' ? 'Materials' : 'Products'}</span></div>
        {view === 'product' && <div><b>{num(totals.units)}</b><span>Units in stock</span></div>}
        <div><b>{money(totals.value)}</b><span>Stock value at cost</span></div>
        <button className={`stat-alert ${low.length ? 'hot' : ''}`} onClick={() => setLowOnly(!lowOnly)}>
          <b>{num(low.length)}</b><span>{lowOnly ? 'Showing low stock · show all' : 'Low stock · tap to list'}</span>
        </button>
      </section>

      <div className="filters">
        <input type="search" placeholder="Search name or SKU" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search products" />
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
          <option value="">All categories</option>
          {categories.map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>

      {active.length === 0 ? (
        <div className="card empty">
          <h2>No products yet</h2>
          <p>The owner adds products under <Link to="/products">Products</Link>, one at a time or from a spreadsheet.</p>
        </div>
      ) : shown.length === 0 ? (
        <p className="muted pad">Nothing matches.</p>
      ) : (
        <ul className="list">
          {shown.map((p) => {
            const lows = lowOf(p);
            return (
              <li key={p.id}>
                <button className="row" onClick={() => navigate(`/product/${p.id}`)}>
                  <Thumb src={p.image_url} />
                  <span className="row-main">
                    <span className="name">{p.name}</span>
                    <span className="meta">{p.sku}{p.category ? ` · ${p.category}` : ''}</span>
                    {!storeId && locations.length > 1 && (
                      <span className="per-store">
                        {locations.map((l) => (
                          <span key={l.id} className={lows.includes(l) ? 'low' : ''}>{l.name} {num(p.perStore[l.id] ?? 0)}</span>
                        ))}
                      </span>
                    )}
                  </span>
                  <span className={`qty ${lows.length ? 'low' : ''}`}>
                    {num(p.on_hand)} <small>{p.unit}</small>
                    {lows.length > 0 && <em>{storeId ? `reorder at ${qty(p.reorder_level, p)}` : `low in ${lows.map((l) => l.name).join(', ')}`}</em>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
