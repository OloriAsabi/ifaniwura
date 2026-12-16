import { useEffect, useMemo, useState } from 'react';
import { loadMovements } from '../data';
import { KINDS, friendlyError, money, num } from '../format';
import { toCsv, download } from '../csv';
import { MoveTable } from './Product';
import type { Currency, Movement, MovementKind, PageProps } from '../types';

const todayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

export default function Activity({ isOwner, storeId, store }: PageProps) {
  const [moves, setMoves] = useState<Movement[] | null>(null);
  const [kind, setKind] = useState<MovementKind | ''>('');
  const [err, setErr] = useState('');

  useEffect(() => {
    setMoves(null);
    loadMovements({ limit: 1000, locationId: storeId || undefined }).then(setMoves).catch((e) => setErr(friendlyError(e)));
  }, [storeId]);

  const shown = useMemo(() => (moves ?? []).filter((m) => !kind || m.kind === kind), [moves, kind]);

  // Today's sales at the price on each sale line, per currency (₦ and £ never add up).
  const today = useMemo(() => {
    const t0 = todayStart();
    const byCur: Partial<Record<Currency, number>> = {};
    let units = 0;
    for (const m of moves ?? []) {
      if (m.kind !== 'sale' || new Date(m.created_at) < t0) continue;
      units += -m.quantity;
      const cur = m.locations?.currency ?? 'NGN';
      byCur[cur] = (byCur[cur] ?? 0) + -m.quantity * Number(m.unit_price ?? 0);
    }
    return { units, byCur: Object.keys(byCur).length ? byCur : { [store?.currency ?? 'NGN']: 0 } as typeof byCur };
  }, [moves, store]);

  const exportCsv = () => download(`ifaniwura-movements-${store ? store.name.toLowerCase() + '-' : ''}${new Date().toLocaleDateString('en-CA')}.csv`, toCsv<Movement>(shown, [
    { label: 'Date', get: (m) => new Date(m.created_at).toLocaleString('en-NG') },
    { label: 'Store', get: (m) => m.locations?.name },
    { label: 'SKU', get: (m) => m.products?.sku },
    { label: 'Product', get: (m) => m.products?.name },
    { label: 'Type', get: (m) => KINDS[m.kind]?.label ?? m.kind },
    { label: 'Quantity', get: (m) => m.quantity },
    { label: 'Unit price', get: (m) => m.unit_price ?? '' },
    { label: 'Currency', get: (m) => m.locations?.currency },
    { label: 'Recorded by', get: (m) => m.profiles?.full_name },
    { label: 'Note', get: (m) => m.note },
  ]));

  return (
    <>
      <h1 className="page-title">Activity{store ? ` · ${store.name}` : ''}</h1>
      <section className="stats">
        <div><b>{num(today.units)}</b><span>Units sold today</span></div>
        {(Object.entries(today.byCur) as [Currency, number][]).map(([cur, v]) => (
          <div key={cur}><b>{money(v, cur)}</b><span>Sales today ({cur === 'GBP' ? 'UK' : 'Nigeria'})</span></div>
        ))}
      </section>
      <div className="filters">
        <select value={kind} onChange={(e) => setKind(e.target.value as MovementKind | '')} aria-label="Type">
          <option value="">All activity</option>
          {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        {isOwner && <button className="ghost" onClick={exportCsv} disabled={!shown.length}>Download CSV</button>}
      </div>
      {err && <p className="error">{err}</p>}
      {!moves ? <p className="muted pad">Loading…</p>
        : shown.length === 0 ? <p className="muted pad">Nothing recorded yet.</p>
        : <MoveTable moves={shown} showProduct showStore={!storeId} />}
      {moves?.length === 1000 && <p className="muted small">Showing the latest 1,000 entries.</p>}
    </>
  );
}
