import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { addRequestPayment, deleteRequest, deleteRequestPayment, loadRequest, loadRequests, saveRequest, setRequestStatus } from '../data';
import { PAYMENTS, dateTime, friendlyError, money, num, paymentLabel, symbol } from '../format';
import { waNumber } from '../clinic';
import type { Currency, PageProps, PaymentMethod, RequestFields, RequestKind, RequestPayment, RequestStatus, SpecialRequest } from '../types';
import { BRAND } from '../brand';

export const KIND_LABEL: Record<RequestKind, string> = { order: 'Custom order', service: 'Spiritual service' };
const STATUS: Record<RequestStatus, string> = { requested: 'Requested', in_progress: 'In progress', ready: 'Ready', done: 'Done', cancelled: 'Cancelled' };
// The next step for each status, as a button.
const NEXT: Partial<Record<RequestStatus, { to: RequestStatus; label: (k: RequestKind) => string }>> = {
  requested: { to: 'in_progress', label: () => 'Start work' },
  in_progress: { to: 'ready', label: (k) => (k === 'order' ? 'Mark ready for collection' : 'Mark ready') },
  ready: { to: 'done', label: (k) => (k === 'order' ? 'Collected: mark done' : 'Service given: mark done') },
};
const OPEN: RequestStatus[] = ['requested', 'in_progress', 'ready'];

export const refNo = (ref: number) => `REQ-${String(ref).padStart(4, '0')}`;
const paidOf = (r: SpecialRequest) => (r.request_payments ?? []).reduce((s, p) => s + Number(p.amount), 0);
const today = () => new Date().toLocaleDateString('en-CA');
// <input type="datetime-local"> works in local time without a zone.
const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');

export default function Requests(props: PageProps) {
  const { id } = useParams();
  if (id === 'new') return <RequestEditor {...props} />;
  if (id) return <RequestPage {...props} id={id} />;
  return <RequestList {...props} />;
}

function RequestList({ storeId, locations }: PageProps) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<SpecialRequest[] | null>(null);
  const [err, setErr] = useState('');
  const [show, setShow] = useState<'open' | 'done' | 'cancelled' | 'all'>('open');
  const [kind, setKind] = useState<RequestKind | ''>('');
  const [q, setQ] = useState('');
  useEffect(() => { loadRequests().then(setRows).catch((e) => setErr(friendlyError(e))); }, []);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (rows ?? [])
      .filter((r) => !storeId || r.location_id === storeId)
      .filter((r) => show === 'all' || (show === 'open' ? OPEN.includes(r.status) : r.status === show))
      .filter((r) => !kind || r.kind === kind)
      .filter((r) => !t || [r.title, r.client_name, r.client_phone, refNo(r.ref)].some((x) => x.toLowerCase().includes(t)))
      // Open ones soonest due first; the rest newest first.
      .sort((a, b) => (show === 'open'
        ? (a.due_at ? Date.parse(a.due_at) : Infinity) - (b.due_at ? Date.parse(b.due_at) : Infinity)
        : Date.parse(b.created_at) - Date.parse(a.created_at)));
  }, [rows, storeId, show, kind, q]);

  const counts = (s: typeof show) => (rows ?? []).filter((r) => (!storeId || r.location_id === storeId) && (s === 'all' || (s === 'open' ? OPEN.includes(r.status) : r.status === s))).length;
  const now = Date.now();

  return (
    <>
      <div className="head-row">
        <h1>Special requests</h1>
        <div className="actions"><button onClick={() => navigate('/requests/new')}>New request</button></div>
      </div>
      <p className="muted small">Custom orders made for a client, and spiritual services such as readings, prayers and cleansings. Record deposits and balances as they’re paid.</p>
      <div className="seg" role="group" aria-label="Show">
        {(['open', 'done', 'cancelled', 'all'] as const).map((k) => (
          <button key={k} type="button" className={show === k ? 'on' : ''} onClick={() => setShow(k)}>
            {k === 'open' ? 'Open' : k === 'done' ? 'Done' : k === 'cancelled' ? 'Cancelled' : 'All'} ({num(counts(k))})
          </button>
        ))}
      </div>
      <div className="filters">
        <select value={kind} onChange={(e) => setKind(e.target.value as RequestKind | '')} aria-label="Kind">
          <option value="">Orders and services</option>
          <option value="order">Custom orders</option>
          <option value="service">Spiritual services</option>
        </select>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client, phone, request or REQ number" aria-label="Search" />
      </div>
      {err && <p className="error">{err}</p>}
      {!rows ? <p className="muted">Loading…</p> : shown.length === 0 ? <p className="muted pad">{rows.length ? 'Nothing here.' : 'No requests yet. Record a custom order or a booking with “New request”.'}</p> : (
        <ul className="list">
          {shown.map((r) => {
            const balance = Number(r.price) - paidOf(r);
            const late = OPEN.includes(r.status) && r.due_at && Date.parse(r.due_at) < now;
            return (
              <li key={r.id}>
                <Link className="row" to={`/requests/${r.id}`}>
                  <span className="row-main">
                    <span className="name">{r.title}</span>
                    <span className="meta">{refNo(r.ref)} · {KIND_LABEL[r.kind]} · {r.client_name}{!storeId && locations.length > 1 && r.locations ? ` · ${r.locations.name}` : ''}</span>
                    {r.due_at && <span className={late ? 'neg small' : 'meta'}>{r.kind === 'service' ? 'Booked for' : 'Due'} {when(r.due_at)}{late ? ' · overdue' : ''}</span>}
                  </span>
                  <span className="row-side">
                    <span className={`status s-${r.status}`}>{STATUS[r.status]}</span>
                    {Number(r.price) > 0 && r.status !== 'cancelled' && <span className={balance > 0.005 ? 'meta' : 'meta good'}>{balance > 0.005 ? `${money(balance, r.currency)} to pay` : 'Paid'}</span>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function RequestEditor({ locations, storeId, profile, isOwner, notify, request, onDone }: PageProps & { request?: SpecialRequest; onDone?: () => void }) {
  const navigate = useNavigate();
  const workable = isOwner ? locations : locations.filter((l) => l.id === profile.location_id);
  const startStore = request?.location_id ?? (storeId || workable[0]?.id || '');
  const currencyOf = (loc: string): Currency => locations.find((l) => l.id === loc)?.currency ?? 'NGN';
  const [f, setF] = useState<RequestFields>(() => request
    ? { kind: request.kind, title: request.title, details: request.details, client_name: request.client_name, client_phone: request.client_phone, location_id: request.location_id, due_at: request.due_at, price: request.price, currency: request.currency, status: request.status, notes: request.notes }
    : { kind: 'order', title: '', details: '', client_name: '', client_phone: '', location_id: startStore, due_at: null, price: 0, currency: currencyOf(startStore), status: 'requested', notes: '' });
  const [deposit, setDeposit] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: keyof RequestFields) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) { setErr(f.kind === 'order' ? 'Say what the client asked for.' : 'Say which service.'); return; }
    if (!f.client_name.trim()) { setErr('Enter the client’s name.'); return; }
    if (!f.location_id) { setErr('Choose the store.'); return; }
    const dep = Number(deposit) || 0;
    if (dep < 0 || (Number(f.price) > 0 && dep > Number(f.price))) { setErr('The deposit can’t be more than the price.'); return; }
    setBusy(true); setErr('');
    try {
      const saved = await saveRequest({ ...f, title: f.title.trim(), details: f.details.trim(), client_name: f.client_name.trim(), client_phone: f.client_phone.trim(), notes: f.notes.trim(), price: Number(f.price) || 0 }, request?.id);
      if (!request && dep > 0) await addRequestPayment({ request_id: saved.id, amount: dep, paid_on: today(), method, note: 'Deposit' });
      notify(request ? 'Saved' : `Recorded ${refNo(saved.ref)}`);
      if (onDone) onDone(); else navigate(`/requests/${saved.id}`, { replace: true });
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  return (
    <form className="card sheet" onSubmit={save}>
      {!request && <p><Link to="/requests">← Special requests</Link></p>}
      <h1>{request ? `Edit ${refNo(request.ref)}` : 'New request'}</h1>
      <div className="seg" role="group" aria-label="Kind">
        <button type="button" className={f.kind === 'order' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'order' })}>Custom order</button>
        <button type="button" className={f.kind === 'service' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'service' })}>Spiritual service</button>
      </div>
      <div className="grid2">
        <label className="span2">{f.kind === 'order' ? 'What the client asked for' : 'Service'}
          <input value={f.title} onChange={set('title')} required autoFocus={!request}
            placeholder={f.kind === 'order' ? 'e.g. Herbal mixture for joint pain, 2 bottles' : 'e.g. Spiritual reading, cleansing, prayer'} />
        </label>
        <label className="span2">Details<textarea value={f.details} onChange={set('details')} placeholder={f.kind === 'order' ? 'Ingredients, size, scent, anything the client specified' : 'What the client needs, where, anything to prepare'} /></label>
        <label>Client name<input value={f.client_name} onChange={set('client_name')} required /></label>
        <label>Client phone (WhatsApp)<input type="tel" value={f.client_phone} onChange={set('client_phone')} /></label>
        <label>{f.kind === 'order' ? 'Ready by' : 'Date and time booked'}
          <input type="datetime-local" value={toLocalInput(f.due_at)} onChange={(e) => setF({ ...f, due_at: e.target.value ? new Date(e.target.value).toISOString() : null })} />
        </label>
        <label>Store
          <select value={f.location_id} onChange={(e) => setF({ ...f, location_id: e.target.value, currency: request ? f.currency : currencyOf(e.target.value) })} disabled={workable.length < 2}>
            {workable.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <label>Price ({symbol(f.currency)})<input type="number" inputMode="decimal" min="0" step="0.01" value={f.price || ''} onChange={(e) => setF({ ...f, price: Number(e.target.value) })} placeholder="Agreed price" /></label>
        {!request && <>
          <label>Deposit paid now ({symbol(f.currency)}, optional)<input type="number" inputMode="decimal" min="0" step="0.01" value={deposit} onChange={(e) => setDeposit(e.target.value)} /></label>
          {Number(deposit) > 0 && <label>Paid by<select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>{PAYMENTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
        </>}
        <label className="span2">Private notes (staff only)<textarea value={f.notes} onChange={set('notes')} /></label>
      </div>
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Saving…' : request ? 'Save' : 'Record request'}</button>
        <button type="button" className="ghost" onClick={() => (onDone ? onDone() : navigate('/requests'))}>Cancel</button>
      </div>
    </form>
  );
}

function RequestPage(props: PageProps & { id: string }) {
  const { id, isOwner, notify } = props;
  const navigate = useNavigate();
  const [r, setR] = useState<SpecialRequest | null | undefined>(undefined);
  const [payments, setPayments] = useState<RequestPayment[]>([]);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false);

  const load = async () => {
    try { const x = await loadRequest(id); setR(x.request); setPayments(x.payments); }
    catch (e) { setErr(friendlyError(e)); setR(null); }
  };
  useEffect(() => { setR(undefined); load(); }, [id]);

  if (r === undefined) return <p className="muted">Loading…</p>;
  if (!r) return <><p><Link to="/requests">← Special requests</Link></p><p className="error">{err || 'This request was not found.'}</p></>;
  if (editing) return <RequestEditor {...props} request={r} onDone={async () => { setEditing(false); await load(); }} />;

  const paid = payments.reduce((s, p) => s + Number(p.amount), 0);
  const balance = Number(r.price) - paid;
  const next = NEXT[r.status];
  const move = async (to: RequestStatus, msg: string) => {
    try { await setRequestStatus(r.id, to); notify(msg); await load(); } catch (e) { setErr(friendlyError(e)); }
  };
  const remove = async () => {
    if (!window.confirm(`Delete ${refNo(r.ref)} and its payments for good?`)) return;
    try { await deleteRequest(r.id); notify(`Deleted ${refNo(r.ref)}`); navigate('/requests'); } catch (e) { setErr(friendlyError(e)); }
  };
  const removePayment = async (p: RequestPayment) => {
    if (!window.confirm(`Remove the payment of ${money(p.amount, r.currency)}?`)) return;
    try { await deleteRequestPayment(p.id); notify('Payment removed'); await load(); } catch (e) { setErr(friendlyError(e)); }
  };

  const phone = waNumber(r.client_phone);
  const first = r.client_name.trim().split(/\s+/)[0];
  const owing = balance > 0.005 ? ` The balance to pay is ${money(balance, r.currency)}.` : '';
  const message = r.kind === 'order'
    ? (r.status === 'ready' ? `Hello ${first}, your order from ${BRAND.short} (${r.title}) is ready for collection.${owing} Thank you.`
      : `Hello ${first}, this is ${BRAND.short} about your order (${r.title}), ref ${refNo(r.ref)}.${owing}`)
    : `Hello ${first}, this is ${BRAND.short} confirming your ${r.title}${r.due_at ? ` on ${when(r.due_at)}` : ''}.${owing} Thank you.`;

  return (
    <>
      <p><Link to="/requests">← Special requests</Link></p>
      {err && <p className="error">{err}</p>}
      <section className="card">
        <div className="head-row">
          <h1>{r.title}</h1>
          <span className={`status s-${r.status}`}>{STATUS[r.status]}</span>
        </div>
        <p className="meta">{refNo(r.ref)} · {KIND_LABEL[r.kind]} · {r.locations?.name} · recorded {dateTime(r.created_at)}{r.profiles?.full_name ? ` by ${r.profiles.full_name}` : ''}</p>
        <dl className="facts">
          <div><dt>Client</dt><dd>{r.client_name}</dd></div>
          {r.client_phone && <div><dt>Phone</dt><dd>{r.client_phone}</dd></div>}
          {r.due_at && <div><dt>{r.kind === 'order' ? 'Ready by' : 'Booked for'}</dt><dd>{when(r.due_at)}</dd></div>}
          <div><dt>Price</dt><dd>{money(r.price, r.currency)}</dd></div>
          <div><dt>Paid</dt><dd>{money(paid, r.currency)}</dd></div>
          <div><dt>Balance</dt><dd className={balance > 0.005 ? 'neg' : ''}>{money(Math.max(balance, 0), r.currency)}{balance < -0.005 ? ` (${money(-balance, r.currency)} overpaid)` : ''}</dd></div>
        </dl>
        {r.details && <><h3>Details</h3><p className="clinical">{r.details}</p></>}
        {r.notes && <><h3>Private notes</h3><p className="clinical">{r.notes}</p></>}
        <div className="actions">
          {next && <button onClick={() => move(next.to, `${refNo(r.ref)}: ${STATUS[next.to].toLowerCase()}`)}>{next.label(r.kind)}</button>}
          {phone && <a className="button ghost" href={`https://wa.me/${phone}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer noopener">WhatsApp the client</a>}
          <button className="ghost" onClick={() => setEditing(true)}>Edit</button>
          {OPEN.includes(r.status) && <button className="ghost" onClick={() => window.confirm('Cancel this request?') && move('cancelled', `${refNo(r.ref)} cancelled`)}>Cancel request</button>}
          {!OPEN.includes(r.status) && <button className="ghost" onClick={() => move('in_progress', `${refNo(r.ref)} reopened`)}>Reopen</button>}
          {isOwner && <button className="ghost" onClick={remove}>Delete</button>}
        </div>
      </section>

      <div className="head-row">
        <h2>Payments</h2>
        {!paying && <button onClick={() => setPaying(true)}>Record a payment</button>}
      </div>
      {paying && <PaymentForm request={r} balance={balance} onDone={async (msg) => { setPaying(false); if (msg) { notify(msg); await load(); } }} />}
      {payments.length === 0 ? <p className="muted">No payments yet.</p> : (
        <ul className="list">
          {payments.map((p) => (
            <li key={p.id} className="row static">
              <span className="row-main">
                <span className="name">{money(p.amount, r.currency)}</span>
                <span className="meta">{new Date(p.paid_on).toLocaleDateString()} · {paymentLabel(p.method)}{p.note ? ` · ${p.note}` : ''}{p.profiles?.full_name ? ` · ${p.profiles.full_name}` : ''}</span>
              </span>
              {isOwner && <button className="ghost small" onClick={() => removePayment(p)}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function PaymentForm({ request, balance, onDone }: { request: SpecialRequest; balance: number; onDone: (msg?: string) => void }) {
  const [amount, setAmount] = useState(balance > 0 ? String(Math.round(balance * 100) / 100) : '');
  const [paidOn, setPaidOn] = useState(today());
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!(Number(amount) > 0)) { setErr('Enter an amount above 0.'); return; }
    setBusy(true); setErr('');
    try {
      await addRequestPayment({ request_id: request.id, amount: Number(amount), paid_on: paidOn, method, note: note.trim() });
      onDone(`Payment of ${money(Number(amount), request.currency)} recorded`);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };
  return (
    <form className="card sheet" onSubmit={save}>
      <div className="grid2">
        <label>Amount ({symbol(request.currency)})<input type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus /></label>
        <label>Date paid<input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} required /></label>
        <label>Paid by<select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>{PAYMENTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>Note<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Deposit, balance, transfer ref…" /></label>
      </div>
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button>
        <button type="button" className="ghost" onClick={() => onDone()}>Cancel</button>
      </div>
    </form>
  );
}
