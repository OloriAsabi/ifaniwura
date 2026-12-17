import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { deleteExpense, loadExpenses, loadProfit, loadPurchases, loadRequestIncome, saveExpenses, saveRate } from '../data';
import { friendlyError, money, moneyWhole, num, pct, qty, symbol } from '../format';
import { toCsv, download } from '../csv';
import type { Currency, Expense, Location, Movement, PageProps, ProfitLine, RequestPayment } from '../types';

type PeriodKey = 'month' | 'last' | 'quarter' | 'year' | 'custom';
type Rates = PageProps['rates'];
interface Tally { id: string; units: number; revenue: number; cost: number }

const CATEGORIES = ['Rent', 'Salaries', 'Electricity / diesel', 'Transport & shipping', 'Marketing', 'Packaging', 'Supplies', 'Legal fees', 'Design', 'Bank & card fees', 'Repairs', 'Other'];

const startOfMonth = (d: Date, add = 0) => new Date(d.getFullYear(), d.getMonth() + add, 1);
const isoDay = (d: Date) => d.toLocaleDateString('en-CA');
const PERIODS: Record<PeriodKey, { label: string; range?: (t: Date) => [Date, Date] }> = {
  month: { label: 'This month', range: (t) => [startOfMonth(t), startOfMonth(t, 1)] },
  last: { label: 'Last month', range: (t) => [startOfMonth(t, -1), startOfMonth(t)] },
  quarter: { label: 'Last 3 months', range: (t) => [startOfMonth(t, -2), startOfMonth(t, 1)] },
  year: { label: 'This year', range: (t) => [new Date(t.getFullYear(), 0, 1), new Date(t.getFullYear() + 1, 0, 1)] },
  custom: { label: 'Choose dates' },
};

export default function Profit({ stock, locations, store, storeId, rates, refresh, notify }: PageProps) {
  const [period, setPeriod] = useState<PeriodKey>('month');
  const [custom, setCustom] = useState(() => ({ from: isoDay(startOfMonth(new Date())), to: isoDay(new Date()) }));
  const [lines, setLines] = useState<ProfitLine[] | null>(null);
  const [expenses, setExpenses] = useState<Expense[] | null>(null);
  const [purchases, setPurchases] = useState<Movement[] | null>(null);
  const [requestPay, setRequestPay] = useState<RequestPayment[] | null>(null);
  const [err, setErr] = useState('');
  const [adding, setAdding] = useState(false);

  // [from, to): `to` is the day after the last day shown.
  const [from, to] = useMemo((): [Date, Date] => {
    const range = PERIODS[period].range;
    if (range) return range(new Date());
    const f = new Date(`${custom.from}T00:00`);
    const t = new Date(`${custom.to}T00:00`); t.setDate(t.getDate() + 1);
    return [f, t];
  }, [period, custom]);

  const load = useCallback(async () => {
    if (!(from < to)) { setErr('The start date must be before the end date.'); return; }
    setErr('');
    try {
      const [l, e, b, q] = await Promise.all([loadProfit(from, to), loadExpenses(from, to), loadPurchases(from, to), loadRequestIncome(from, to)]);
      setLines(l); setExpenses(e); setPurchases(b); setRequestPay(q);
    } catch (e) { setErr(friendlyError(e)); }
  }, [from, to]);

  useEffect(() => { setLines(null); setExpenses(null); setRequestPay(null); load(); }, [load]);

  const byId = useMemo(() => Object.fromEntries((stock ?? []).map((p) => [p.id, p])), [stock]);
  const rateFor = (cur: Currency): number | null => (cur === 'NGN' ? 1 : rates[cur] ?? null);
  const foreign = [...new Set(locations.map((l) => l.currency).filter((c) => c !== 'NGN'))];

  const r = useMemo(() => {
    if (!lines || !expenses) return null;
    const rows = lines.filter((l) => !storeId || l.location_id === storeId).map((l) => ({
      ...l, units: Number(l.units), revenue: Number(l.revenue), cost: Number(l.cost),
      unpriced: Number(l.unpriced), no_rate: Number(l.no_rate),
    }));
    const sales = rows.filter((l) => l.kind === 'sale' || l.kind === 'return');
    const losses = rows.filter((l) => l.kind === 'damage' || l.kind === 'adjust');
    const exp = expenses.filter((e) => !storeId || e.location_id === storeId).map((e) => {
      const rate = e.fx_rate != null ? Number(e.fx_rate) : rateFor(e.currency);
      return { ...e, ngn: rate == null ? null : Number(e.amount) * rate };
    });
    const sum = <T,>(list: T[], k: keyof T) => list.reduce((s, x) => s + ((x[k] as number | null) ?? 0), 0);
    // Money received for custom orders and services, in ₦ at the rate of the day it was paid.
    const reqs = (requestPay ?? []).filter((p) => !storeId || p.special_requests?.location_id === storeId).map((p) => {
      const rate = p.fx_rate != null ? Number(p.fx_rate) : rateFor(p.special_requests?.currency ?? 'NGN');
      return { location_id: p.special_requests?.location_id ?? '', ngn: rate == null ? null : Number(p.amount) * rate };
    });

    const productMap: Record<string, Tally> = {};
    for (const l of sales) {
      const p = (productMap[l.product_id] ??= { id: l.product_id, units: 0, revenue: 0, cost: 0 });
      p.units += l.units; p.revenue += l.revenue; p.cost += l.cost;
    }
    const products = Object.values(productMap).map((p) => ({ ...p, item: byId[p.id], profit: p.revenue - p.cost }))
      .sort((a, b) => b.profit - a.profit);

    const storeRows = locations.map((loc) => {
      const s = sales.filter((l) => l.location_id === loc.id);
      const lo = losses.filter((l) => l.location_id === loc.id);
      const ex = exp.filter((e) => e.location_id === loc.id);
      const revenue = sum(s, 'revenue') + sum(reqs.filter((q) => q.location_id === loc.id), 'ngn'), cost = sum(s, 'cost'), lost = sum(lo, 'cost'), over = sum(ex, 'ngn');
      return { loc, revenue, cost, lost, over, net: revenue - cost - lost - over };
    });
    const companyOver = sum(exp.filter((e) => !e.location_id), 'ngn');

    const lossRows = Object.values(losses.reduce((m, l) => {
      const x = (m[l.product_id] ??= { id: l.product_id, units: 0, cost: 0 });
      x.units += l.units; x.cost += l.cost; return m;
    }, {} as Record<string, Omit<Tally, 'revenue'>>)).filter((x) => Math.abs(x.cost) > 0.005 || x.units).map((x) => ({ ...x, item: byId[x.id] })).sort((a, b) => b.cost - a.cost);

    const overByCat = Object.entries(exp.reduce((m, e) => { m[e.category] = (m[e.category] ?? 0) + (e.ngn ?? 0); return m; }, {} as Record<string, number>))
      .sort((a, b) => b[1] - a[1]);

    const income = sum(reqs, 'ngn');
    const revenue = sum(sales, 'revenue'), cogs = sum(sales, 'cost'), lost = sum(losses, 'cost'), over = sum(exp, 'ngn');
    return {
      revenue, cogs, gross: revenue - cogs, lost, over, income, net: revenue + income - cogs - lost - over,
      units: sum(sales.filter((l) => l.kind === 'sale'), 'units'),
      products, storeRows, companyOver, lossRows, overByCat, exp,
      unpriced: sum(sales, 'unpriced'),
      noRate: sum(sales, 'no_rate'),
      noCost: products.filter((p) => p.units > 0 && p.cost <= 0).map((p) => p.item?.name ?? '?'),
      expNoRate: exp.filter((e) => e.ngn == null).length,
    };
  }, [lines, expenses, requestPay, storeId, locations, byId, rates]);

  const exportCsv = () => r && download(`ifaniwura-profit-${isoDay(from)}-to-${isoDay(new Date(to.getTime() - 1))}${store ? '-' + store.name.toLowerCase() : ''}.csv`, toCsv(r.products, [
    { label: 'SKU', get: (p) => p.item?.sku },
    { label: 'Product', get: (p) => p.item?.name },
    { label: 'Units sold', get: (p) => p.units },
    { label: 'Sales (NGN)', get: (p) => p.revenue.toFixed(2) },
    { label: 'Cost of goods (NGN)', get: (p) => p.cost.toFixed(2) },
    { label: 'Profit (NGN)', get: (p) => p.profit.toFixed(2) },
    { label: 'Margin', get: (p) => pct(p.profit, p.revenue) },
  ]));

  const removeExpense = async (e: Expense) => {
    try { await deleteExpense(e.id); notify(`Removed ${e.category} ${money(e.amount, e.currency)}`); await load(); }
    catch (e2) { setErr(friendlyError(e2)); }
  };

  return (
    <>
      <h1 className="page-title">Profit{store ? ` · ${store.name}` : ''}</h1>
      <div className="filters">
        <select value={period} onChange={(e) => setPeriod(e.target.value as PeriodKey)} aria-label="Period">
          {Object.entries(PERIODS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        {period === 'custom' && <>
          <input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} aria-label="From" />
          <input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} aria-label="To" />
        </>}
        {r && r.products.length > 0 && <button className="ghost" onClick={exportCsv}>Download CSV</button>}
      </div>
      <p className="muted small">{from.toLocaleDateString('en-GB', { dateStyle: 'medium' })} – {new Date(to.getTime() - 1).toLocaleDateString('en-GB', { dateStyle: 'medium' })}. All amounts in ₦; UK sales and £ costs are converted at the rate on the day they were recorded.</p>

      {err && <p className="error">{err}</p>}
      {!r ? <p className="muted pad">{err ? '' : 'Working it out…'}</p> : <>
        <Warnings r={r} foreign={foreign} rates={rates} />

        <section className="stats figures">
          <div><b>{moneyWhole(r.revenue)}</b><span>Sales · {num(r.units)} items</span></div>
          <div><b>{moneyWhole(r.cogs)}</b><span>Cost of what was sold</span></div>
          <div><b>{moneyWhole(r.gross)}</b><span>Gross profit · {pct(r.gross, r.revenue)} margin</span></div>
          <div><b>{moneyWhole(r.income)}</b><span>Custom orders &amp; services received</span></div>
          <div><b>{moneyWhole(r.lost)}</b><span>Damaged, lost &amp; count corrections</span></div>
          <div><b>{moneyWhole(r.over)}</b><span>Overheads</span></div>
          <div className={`net ${r.net < 0 ? 'hot' : 'good'}`}><b>{moneyWhole(r.net)}</b><span>{r.net < 0 ? 'Net loss' : 'Net profit'}</span></div>
        </section>

        {!storeId && locations.length > 1 && (
          <>
            <h2>By store</h2>
            <div className="scroll">
              <table className="stack">
                <thead><tr><th>Store</th><th className="r">Sales &amp; requests</th><th className="r">Cost of goods</th><th className="r">Losses</th><th className="r">Overheads</th><th className="r">Net</th></tr></thead>
                <tbody>
                  {r.storeRows.map((s) => (
                    <tr key={s.loc.id}>
                      <td data-l="Store">{s.loc.name}</td>
                      <td data-l="Sales &amp; requests" className="r">{money(s.revenue)}</td>
                      <td data-l="Cost of goods" className="r">{money(s.cost)}</td>
                      <td data-l="Losses" className="r">{money(s.lost)}</td>
                      <td data-l="Overheads" className="r">{money(s.over)}</td>
                      <td data-l="Net" className={`r ${s.net < 0 ? 'neg' : ''}`}><b>{money(s.net)}</b></td>
                    </tr>
                  ))}
                  {r.companyOver > 0 && (
                    <tr>
                      <td data-l="Store">Whole company</td><td /><td /><td />
                      <td data-l="Overheads" className="r">{money(r.companyOver)}</td>
                      <td data-l="Net" className="r neg"><b>{money(-r.companyOver)}</b></td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
        {storeId && <p className="muted small">Showing {store?.name}'s own overheads only. Company-wide costs appear under All stores.</p>}

        <h2>By product</h2>
        {r.products.length === 0 ? <p className="muted">No sales in this period.</p> : (
          <div className="scroll">
            <table className="stack">
              <thead><tr><th>Product</th><th className="r">Sold</th><th className="r">Sales</th><th className="r">Cost</th><th className="r">Profit</th><th className="r">Margin</th></tr></thead>
              <tbody>
                {r.products.map((p) => (
                  <tr key={p.id}>
                    <td data-l="Product"><Link to={`/product/${p.id}`}>{p.item?.name ?? '—'}</Link></td>
                    <td data-l="Sold" className="r">{p.item ? qty(p.units, p.item) : num(p.units)}</td>
                    <td data-l="Sales" className="r">{money(p.revenue)}</td>
                    <td data-l="Cost" className="r">{money(p.cost)}</td>
                    <td data-l="Profit" className={`r ${p.profit < 0 ? 'neg' : ''}`}><b>{money(p.profit)}</b></td>
                    <td data-l="Margin" className="r">{pct(p.profit, p.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {r.lossRows.length > 0 && <>
          <h2>Losses</h2>
          <div className="scroll">
            <table className="stack">
              <thead><tr><th>Item</th><th className="r">Quantity</th><th className="r">Value</th></tr></thead>
              <tbody>
                {r.lossRows.map((x) => (
                  <tr key={x.id}>
                    <td data-l="Item"><Link to={`/product/${x.id}`}>{x.item?.name ?? '—'}</Link>{x.item?.kind === 'material' ? <span className="muted"> · material</span> : ''}</td>
                    <td data-l="Quantity" className="r">{x.item ? qty(x.units, x.item) : num(x.units)}</td>
                    <td data-l="Value" className={`r ${x.cost > 0 ? 'neg' : ''}`}>{money(x.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">Damaged or lost stock, and count corrections, at cost. A correction that found extra stock shows as a negative loss.</p>
        </>}

        <Purchases moves={(purchases ?? []).filter((m) => !storeId || m.location_id === storeId)} />

        <div className="head-row">
          <h2>Overheads</h2>
          <button className={adding ? 'ghost' : ''} onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'Add an expense'}</button>
        </div>
        {adding && <ExpenseForm locations={locations} storeId={storeId} rates={rates} onSaved={async (msg: string) => { setAdding(false); notify(msg); await load(); }} />}
        {r.overByCat.length > 0 && (
          <p className="chips">{r.overByCat.map(([c, v]) => <span key={c}>{c} <b>{money(v)}</b></span>)}</p>
        )}
        {r.exp.length === 0 ? <p className="muted">No overheads recorded for this period. Add rent, salaries, power and other running costs to see your true profit.</p> : (
          <div className="scroll">
            <table className="stack">
              <thead><tr><th>Date</th><th>What</th><th>Store</th><th className="r">Amount</th><th className="r">In ₦</th><th>Details</th><th /></tr></thead>
              <tbody>
                {r.exp.map((e) => (
                  <tr key={e.id}>
                    <td data-l="Date">{new Date(`${e.spent_on}T00:00`).toLocaleDateString('en-GB', { dateStyle: 'medium' })}</td>
                    <td data-l="What">{e.category}</td>
                    <td data-l="Store">{e.locations?.name ?? 'Whole company'}</td>
                    <td data-l="Amount" className="r">{money(e.amount, e.currency)}</td>
                    <td data-l="In ₦" className="r">{e.ngn == null ? <span className="neg">no rate</span> : money(e.ngn)}</td>
                    <td data-l="Details">{e.note}</td>
                    <td><button className="link" onClick={() => removeExpense(e)}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {foreign.length > 0 && <RateBox currencies={foreign} rates={rates} onSaved={async (msg: string) => { notify(msg); await refresh(); }} />}

        <details className="card explain">
          <summary>How profit is worked out</summary>
          <ul>
            <li><b>Sales</b> are the prices recorded on each sale, minus refunds on returns.</li>
            <li><b>Cost of what was sold</b> uses each item's average cost on the day it sold. For things you make, that is the materials used (at what you paid for them) plus the labour and other costs entered for the batch, divided by how many were made.</li>
            <li><b>Losses</b> are damaged or lost stock and count corrections, at cost. Materials used in production are not a loss: their cost moves into the products made.</li>
            <li><b>Overheads</b> are the running costs you add here. Don't add a cost here that you already entered as labour on a batch, or it is counted twice.</li>
            <li><b>Custom orders &amp; services</b> = payments received for special requests in the period (deposits and balances, on the day they were paid).</li>
            <li><b>Net profit</b> = sales + custom orders &amp; services − cost of what was sold − losses − overheads. Materials used for a custom order count when they’re recorded, e.g. as a batch or as damaged/used stock.</li>
          </ul>
        </details>
      </>}
    </>
  );
}

function Warnings({ r, foreign, rates }: { r: { noRate: number; unpriced: number; noCost: string[]; expNoRate: number }; foreign: Currency[]; rates: Rates }) {
  const notes: string[] = [];
  const missing = foreign.filter((c) => !rates[c]);
  if (missing.length) notes.push(`Set the exchange rate for ${missing.map((c) => symbol(c)).join(', ')} below, or UK sales and £ costs count as nothing.`);
  if (r.noRate) notes.push(`${num(r.noRate)} sale lines were recorded before an exchange rate was set; they use today's rate.`);
  if (r.unpriced) notes.push(`${num(r.unpriced)} sale lines have no price, so they add no sales. Check them in Activity.`);
  if (r.noCost.length) notes.push(`No cost recorded for ${r.noCost.slice(0, 5).join(', ')}${r.noCost.length > 5 ? ` and ${r.noCost.length - 5} more` : ''}: their profit shows as the full price. Set a cost, add a recipe, or receive stock at a price.`);
  if (r.expNoRate) notes.push(`${num(r.expNoRate)} expenses are in a currency with no rate and are not counted.`);
  if (!notes.length) return null;
  return <div className="card warn"><ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul></div>;
}

type ExpenseLine = { category: string; note: string; amount: string };
const BLANK_LINE: ExpenseLine = { category: '', note: '', amount: '' };

// One payment or receipt can have several lines (e.g. nylon, cartons and tape
// bought on the same day); each line is saved as its own expense.
function ExpenseForm({ locations, storeId, rates, onSaved }: { locations: Location[]; storeId: string; rates: Rates; onSaved: (msg: string) => Promise<void> }) {
  const [f, setF] = useState<{ spent_on: string; currency: Currency; location_id: string }>({ spent_on: isoDay(new Date()), currency: 'NGN', location_id: storeId || '' });
  const [lines, setLines] = useState<ExpenseLine[]>([{ ...BLANK_LINE }]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const setLine = (i: number, k: keyof ExpenseLine) => (e: ChangeEvent<HTMLInputElement>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, [k]: e.target.value } : l)));
  const currencies: Currency[] = ['NGN', ...new Set(locations.map((l) => l.currency).filter((c) => c !== 'NGN'))];
  // A line counts once it has an amount or details; "Add another line" copies the
  // last line's name, so a spare line with only a name is left out, not an error.
  const filled = lines.filter((l) => l.amount !== '' || l.note.trim());
  const total = filled.reduce((s, l) => s + (Number(l.amount) || 0), 0);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!filled.length) { setErr('Enter an amount.'); return; }
    const bad = filled.findIndex((l) => !l.category.trim() || !(Number(l.amount) > 0));
    if (bad >= 0) { setErr(`Line ${lines.indexOf(filled[bad]) + 1}: say what it was and enter an amount above 0.`); return; }
    setBusy(true); setErr('');
    try {
      await saveExpenses(filled.map((l) => ({ ...f, category: l.category.trim(), amount: Number(l.amount), location_id: f.location_id || null, note: l.note.trim() })));
      await onSaved(filled.length === 1 ? `Added ${filled[0].category.trim()}: ${money(total, f.currency)}` : `Added ${filled.length} expenses: ${money(total, f.currency)}`);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  return (
    <form className="card sheet" onSubmit={save}>
      <div className="grid2">
        <label>Date<input type="date" value={f.spent_on} onChange={set('spent_on')} required /></label>
        <label>For
          <select value={f.location_id} onChange={set('location_id')}>
            <option value="">Whole company</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <label>Currency
          <select value={f.currency} onChange={set('currency')}>{currencies.map((c) => <option key={c} value={c}>{symbol(c)} {c}</option>)}</select>
        </label>
      </div>
      <datalist id="expense-cats">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
      {lines.map((l, i) => (
        <div key={i} className="expense-line">
          <label>What<input list="expense-cats" value={l.category} onChange={setLine(i, 'category')} placeholder="Packaging, rent, legal fees…" autoFocus={i === lines.length - 1} /></label>
          <label>Details<input value={l.note} onChange={setLine(i, 'note')} placeholder="e.g. nylon bags 500, cartons, receipt no." /></label>
          <label>Amount ({symbol(f.currency)})<input type="number" inputMode="decimal" min="0" step="0.01" value={l.amount} onChange={setLine(i, 'amount')} /></label>
          {lines.length > 1 && <button type="button" className="ghost small" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button>}
        </div>
      ))}
      <div className="actions">
        <button type="button" className="ghost" onClick={() => setLines([...lines, { ...BLANK_LINE, category: lines[lines.length - 1]?.category ?? '' }])}>Add another line</button>
        {filled.length > 1 && <span className="muted">Total <b>{money(total, f.currency)}</b></span>}
      </div>
      <p className="muted small">Bottles, labels, shrink wrap and other materials you keep in stock: record them with <b>Receive stock</b> on the material instead, so they’re counted in your stock and in what each product costs. Recording them here as well would count them twice.</p>
      {f.currency !== 'NGN' && !rates[f.currency] && <p className="error small">No {symbol(f.currency)} rate is set yet, so this won't count until it is.</p>}
      {err && <p className="error">{err}</p>}
      <div className="actions"><button disabled={busy}>{busy ? 'Saving…' : filled.length > 1 ? `Save ${filled.length} expenses` : 'Save expense'}</button></div>
    </form>
  );
}

function RateBox({ currencies, rates, onSaved }: { currencies: Currency[]; rates: Rates; onSaved: (msg: string) => Promise<void> }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(currencies.map((c) => [c, rates[c] ? String(rates[c]) : ''])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async (c: Currency) => {
    const v = Number(vals[c]);
    if (!(v > 0)) { setErr('Enter a rate above 0.'); return; }
    setBusy(true); setErr('');
    try { await saveRate(c, v); onSaved(`${symbol(c)}1 = ${money(v)} from now on`); }
    catch (e) { setErr(friendlyError(e)); }
    setBusy(false);
  };

  return (
    <section className="card">
      <h2>Exchange rate</h2>
      <p className="muted small">Used for sales and expenses recorded from now on. Past ones keep the rate of their day.</p>
      {currencies.map((c) => (
        <div className="rate-row" key={c}>
          <span>{symbol(c)}1 =</span>
          <span className="money-in"><span className="pre">₦</span><input type="number" inputMode="decimal" min="0" step="0.01" value={vals[c]} onChange={(e) => setVals({ ...vals, [c]: e.target.value })} aria-label={`Naira per ${c}`} /></span>
          <button className="small" disabled={busy || Number(vals[c]) === rates[c]} onClick={() => save(c)}>Save</button>
        </div>
      ))}
      {err && <p className="error">{err}</p>}
    </section>
  );
}

// Everything bought in the period ("Received" stock), totalled per item.
function Purchases({ moves }: { moves: Movement[] }) {
  const rows = useMemo(() => {
    const m = new Map<string, { name: string; sku: string; unit: string; qty: number; spent: number; deliveries: number; unpriced: number }>();
    for (const mv of moves) {
      const r = m.get(mv.product_id) ?? { name: mv.products?.name ?? '', sku: mv.products?.sku ?? '', unit: mv.products?.unit ?? '', qty: 0, spent: 0, deliveries: 0, unpriced: 0 };
      r.qty += Number(mv.quantity); r.deliveries += mv.reverses ? -1 : 1;
      if (mv.unit_price == null) r.unpriced += mv.reverses ? -1 : 1; else r.spent += Number(mv.quantity) * Number(mv.unit_cost ?? 0);
      m.set(mv.product_id, r);
    }
    // A delivery undone in the same period leaves nothing to show.
    return [...m.values()].filter((r) => r.deliveries > 0 || Math.abs(r.qty) > 1e-9).sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));
  }, [moves]);
  const total = rows.reduce((s, r) => s + r.spent, 0);
  const unpriced = rows.reduce((s, r) => s + r.unpriced, 0);

  return (
    <>
      <h2>Purchases</h2>
      {rows.length === 0 ? <p className="muted">No stock received in this period. Record deliveries with “Receive stock” on a product or material.</p> : (
        <>
          <div className="scroll">
            <table className="stack">
              <thead><tr><th>Item</th><th>SKU</th><th className="r">Bought</th><th className="r">Deliveries</th><th className="r">Spent (₦)</th><th className="r">Average per unit</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.sku}>
                    <td data-l="Item">{r.name}</td>
                    <td data-l="SKU">{r.sku}</td>
                    <td data-l="Bought" className="r">{num(r.qty)} {r.unit}</td>
                    <td data-l="Deliveries" className="r">{num(r.deliveries)}</td>
                    <td data-l="Spent (₦)" className="r">{money(r.spent)}</td>
                    <td data-l="Average per unit" className="r">{r.qty > 0 && r.unpriced === 0 ? money(r.spent / r.qty) : '—'}</td>
                  </tr>
                ))}
                <tr><td colSpan={4}><b>Total</b></td><td className="r"><b>{money(total)}</b></td><td /></tr>
              </tbody>
            </table>
          </div>
          <p className="muted small">Stock recorded as “Received” in this period, at the cost entered with each delivery.{unpriced ? ` ${num(unpriced)} deliveries had no cost entered and count as ₦0 here.` : ''}</p>
        </>
      )}
    </>
  );
}
