// Batch manufacturing records: issued from a formula, filled in while the
// batch is made, signed, released, then added to stock. Printable blank (for
// the bench) or completed (for the file).
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  completeBatch, deleteBatch, issueBatch, loadBatch, loadBatches, loadFormulation, loadFormulations, recordBatchStock,
  rejectBatch, releaseBatch, reopenBatch, saveBatchProgress, signBatch, unsignBatch,
} from '../data';
import { dateTime, friendlyError } from '../format';
import type { BatchCheck, BatchRecord, BatchSignRole, BatchStatus, FullBatch, Formulation, PageProps } from '../types';
import { BRAND } from '../brand';
const logo = BRAND.logo;

const COMPANY = BRAND.company;
const STATUS: Record<BatchStatus, string> = { open: 'In production', completed: 'Awaiting release', released: 'Released', rejected: 'Rejected' };
const STATUS_CLASS: Record<BatchStatus, string> = { open: 's-requested', completed: 's-ready', released: 's-done', rejected: 's-cancelled' };
const SIGNS: [BatchSignRole, string, string][] = [
  ['manufactured', 'Manufactured by', 'Production'],
  ['checked', 'Checked by', 'Supervisor'],
  ['released', 'Released by (QA)', 'Quality assurance'],
];

const today = () => new Date().toLocaleDateString('en-CA');
const day = (s: string | null | undefined) => (s ? new Date(s + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const n3 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const fmt = (n: number | null | undefined) => (n == null ? '' : n3.format(Number(n)));
// Small amounts read better in g / ml.
const qty = (v: number, unit: string) => (v > 0 && v < 1 ? `${n3.format(v * 1000)} ${unit === 'L' ? 'ml' : 'g'}` : `${n3.format(v)} ${unit}`);

function Status({ s }: { s: BatchStatus }) {
  return <span className={`status ${STATUS_CLASS[s]}`}>{STATUS[s]}</span>;
}

export default function Batches(props: PageProps) {
  const { id, mode } = useParams();
  if (id === 'new') return props.isOwner ? <IssueForm {...props} /> : <p className="pad">Only the owner issues batch records.</p>;
  if (id && mode === 'print') return <LoadBatch id={id}>{(b) => <BatchPrint b={b} />}</LoadBatch>;
  if (id) return <LoadBatch id={id}>{(b, reload) => <BatchView {...props} b={b} reload={reload} />}</LoadBatch>;
  return <BatchList isOwner={props.isOwner} />;
}

function LoadBatch({ id, children }: { id: string; children: (b: FullBatch, reload: () => Promise<void>) => JSX.Element }) {
  const [b, setB] = useState<FullBatch | null>(null);
  const [err, setErr] = useState('');
  const reload = async () => { try { setB(await loadBatch(id)); } catch (e) { setErr(friendlyError(e)); } };
  useEffect(() => { setB(null); setErr(''); reload(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <p className="error pad">{err} <Link to="/batches">All batch records</Link></p>;
  if (!b) return <p className="muted pad">Loading batch record…</p>;
  return children(b, reload);
}

// ── List ──
function BatchList({ isOwner }: { isOwner: boolean }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<BatchRecord[] | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | BatchStatus>('');
  useEffect(() => { loadBatches().then(setRows).catch((e) => setErr(friendlyError(e))); }, []);
  const shown = (rows ?? []).filter((b) => (!status || b.status === status)
    && (!q || `${b.batch_no} ${b.title} ${b.products?.name ?? ''}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <>
      <div className="head-row page-title">
        <h1>Batch records</h1>
        {isOwner && <Link className="button" to="/batches/new">Issue batch record</Link>}
      </div>
      <p className="muted">The record of making each batch: what was weighed, each step done, the checks, and who signed. NAFDAC inspectors ask to see these.</p>
      {err && <p className="error">{err}</p>}
      <div className="filters">
        <input type="search" placeholder="Search batch no. or product" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value as BatchStatus | '')} aria-label="Status">
          <option value="">All statuses</option>
          {(Object.keys(STATUS) as BatchStatus[]).map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}
        </select>
      </div>
      {!rows ? <p className="muted">Loading…</p> : shown.length === 0 ? (
        <p className="muted">{rows.length ? 'No batch record matches.' : isOwner ? 'No batch records yet. Open a formula and choose Issue batch record, or use the button above.' : 'No batch records for your store yet.'}</p>
      ) : (
        <table className="stack">
          <thead><tr><th>Batch no.</th><th>Product</th><th>Store</th><th>Made</th><th>Expires</th><th className="r">Units</th><th>Status</th></tr></thead>
          <tbody>
            {shown.map((b) => (
              <tr key={b.id} className="click" onClick={() => navigate(`/batches/${b.id}`)}>
                <td data-l="Batch no."><Link to={`/batches/${b.id}`} onClick={(e) => e.stopPropagation()}><b>{b.batch_no}</b></Link></td>
                <td data-l="Product">{b.products?.name ?? b.title}<div className="muted small">{b.formula_label}</div></td>
                <td data-l="Store">{b.locations?.name}</td>
                <td data-l="Made">{day(b.manufactured_on)}</td>
                <td data-l="Expires">{day(b.expiry_on)}</td>
                <td data-l="Units" className="r">{b.units_made == null ? '—' : fmt(b.units_made)}</td>
                <td data-l="Status"><Status s={b.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ── Issue a record from a formula (owner) ──
function addMonths(iso: string, months: number) {
  const d = new Date(iso + 'T00:00:00'); d.setMonth(d.getMonth() + months); d.setDate(d.getDate() - 1);
  return d.toLocaleDateString('en-CA');
}
// "24 months", "2 years", "18 mths" → months
function shelfMonths(s: string) {
  const m = s.match(/(\d+(?:\.\d+)?)\s*(y|yr|year|m|mo|mth|month)/i);
  if (!m) return 0;
  return Math.round(Number(m[1]) * (/^y/i.test(m[2]) ? 12 : 1));
}

function IssueForm({ locations, storeId, notify }: PageProps) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [formulas, setFormulas] = useState<Formulation[] | null>(null);
  const [formulaId, setFormulaId] = useState(params.get('formula') ?? '');
  const [shelf, setShelf] = useState('');
  const [batchNo, setBatchNo] = useState('');
  const [location, setLocation] = useState(storeId || locations[0]?.id || '');
  const [size, setSize] = useState('');
  const [made, setMade] = useState(today());
  const [expiry, setExpiry] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { loadFormulations().then(setFormulas).catch((e) => setErr(friendlyError(e))); }, []);
  const f = formulas?.find((x) => x.id === formulaId);

  // When a formula is chosen: its batch size, a batch number, an expiry from its shelf life.
  useEffect(() => {
    if (!f) return;
    setSize((s) => s || (f.batch_size == null ? '' : String(f.batch_size)));
    const stem = (f.products?.sku || f.code).toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
    setBatchNo(`${stem}-${made.slice(2, 4)}${made.slice(5, 7)}${made.slice(8, 10)}`);
    loadFormulation(f.id).then((full) => setShelf(full.shelf_life)).catch(() => setShelf(''));
  }, [formulaId, formulas]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const m = shelfMonths(shelf); if (m) setExpiry(addMonths(made, m)); }, [shelf, made]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f) { setErr('Choose the formula.'); return; }
    setBusy(true); setErr('');
    try {
      const id = await issueBatch({ formula: f.id, batchNo, location, size: Number(size), made, expiry });
      notify(`Batch record ${batchNo.toUpperCase()} issued`);
      navigate(`/batches/${id}`);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  return (
    <form className="card sheet" onSubmit={submit}>
      <p><Link to="/batches">← Batch records</Link></p>
      <h1>Issue a batch record</h1>
      <p className="muted">The formula’s ingredients and method are copied into the record, with each ingredient’s amount worked out for this batch size. Changing the formula later never changes an issued record.</p>
      <div className="grid2">
        <label className="span2">Formula
          <select value={formulaId} onChange={(e) => { setFormulaId(e.target.value); setSize(''); }} required>
            <option value="">{formulas ? 'Choose…' : 'Loading…'}</option>
            {(formulas ?? []).map((x) => <option key={x.id} value={x.id}>{x.code} v{x.version} · {x.title} ({x.status})</option>)}
          </select>
        </label>
        <label>Batch number<input value={batchNo} onChange={(e) => setBatchNo(e.target.value.toUpperCase())} placeholder="HON-261226" required /></label>
        <label>Store where it is made
          <select value={location} onChange={(e) => setLocation(e.target.value)} required>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <label>Batch size
          <span className="with-unit">
            <input type="number" inputMode="decimal" min="0" step="any" value={size} onChange={(e) => setSize(e.target.value)} required />
            <span>{f?.batch_unit ?? ''}</span>
          </span>
        </label>
        <label>Manufacture date<input type="date" value={made} onChange={(e) => setMade(e.target.value)} required /></label>
        <label>Expiry date<input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></label>
      </div>
      {shelf && <p className="muted small">Expiry suggested from the formula’s shelf life: {shelf}.</p>}
      {f && f.status === 'draft' && <p className="privacy">This formula is still a draft. You can issue a record (for trial batches), but for NAFDAC, batches should be made from a signed, approved formula.</p>}
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Issuing…' : 'Issue batch record'}</button>
        <Link className="button ghost" to="/batches">Cancel</Link>
      </div>
    </form>
  );
}

// ── Fill in, sign, release ──
type LineForm = { id: string; actual: string; lot_no: string; weighed_by: string; checked_by: string };
type StepForm = { id: string; done: boolean; actual_note: string; done_by: string };
type CheckForm = { test: string; specification: string; result: string; passed: '' | 'true' | 'false'; tested_by: string };

function BatchView({ b, reload, isOwner, profile, notify, refresh }: PageProps & { b: FullBatch; reload: () => Promise<void> }) {
  const navigate = useNavigate();
  const open = b.status === 'open';
  const editable = open || b.status === 'completed'; // completed: checks and notes only
  const me = profile.full_name || '';
  const [head, setHead] = useState(() => ({
    manufactured_on: b.manufactured_on, expiry_on: b.expiry_on ?? '',
    units_made: b.units_made == null ? '' : String(b.units_made), units_rejected: b.units_rejected ? String(b.units_rejected) : '',
    samples_retained: b.samples_retained ? String(b.samples_retained) : '', notes: b.notes,
  }));
  const [lines, setLines] = useState<LineForm[]>(() => b.batch_record_lines.map((l) => ({ id: l.id, actual: l.actual == null ? '' : String(l.actual), lot_no: l.lot_no, weighed_by: l.weighed_by, checked_by: l.checked_by })));
  const [steps, setSteps] = useState<StepForm[]>(() => b.batch_record_steps.map((s) => ({ id: s.id, done: s.done, actual_note: s.actual_note, done_by: s.done_by })));
  const [checks, setChecks] = useState<CheckForm[]>(() => b.batch_record_checks.map((c) => ({ test: c.test, specification: c.specification, result: c.result, passed: c.passed == null ? '' : c.passed ? 'true' : 'false', tested_by: c.tested_by })));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [signing, setSigning] = useState<BatchSignRole | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [stocking, setStocking] = useState(false);

  // Re-seed the form when the record reloads (after save, sign, complete…).
  useEffect(() => {
    setHead({ manufactured_on: b.manufactured_on, expiry_on: b.expiry_on ?? '', units_made: b.units_made == null ? '' : String(b.units_made), units_rejected: b.units_rejected ? String(b.units_rejected) : '', samples_retained: b.samples_retained ? String(b.samples_retained) : '', notes: b.notes });
    setLines(b.batch_record_lines.map((l) => ({ id: l.id, actual: l.actual == null ? '' : String(l.actual), lot_no: l.lot_no, weighed_by: l.weighed_by, checked_by: l.checked_by })));
    setSteps(b.batch_record_steps.map((s) => ({ id: s.id, done: s.done, actual_note: s.actual_note, done_by: s.done_by })));
    setChecks(b.batch_record_checks.map((c) => ({ test: c.test, specification: c.specification, result: c.result, passed: c.passed == null ? '' : c.passed ? 'true' : 'false', tested_by: c.tested_by })));
    setDirty(false);
  }, [b]);

  const touch = () => setDirty(true);
  const setLine = (i: number, k: keyof LineForm, v: string) => { setLines((a) => a.map((x, j) => (j === i ? { ...x, [k]: v } : x))); touch(); };
  const setStep = (i: number, patch: Partial<StepForm>) => { setSteps((a) => a.map((x, j) => (j === i ? { ...x, ...patch } : x))); touch(); };
  const setCheck = (i: number, k: keyof CheckForm, v: string) => { setChecks((a) => a.map((x, j) => (j === i ? { ...x, [k]: v } as CheckForm : x))); touch(); };

  const made = Number(head.units_made) || 0;
  const good = made - (Number(head.units_rejected) || 0) - (Number(head.samples_retained) || 0);
  const signed = (r: BatchSignRole) => b.batch_record_signoffs.find((s) => s.role === r);
  const stepsDone = steps.filter((s) => s.done).length;
  const weighed = lines.filter((l) => l.actual !== '').length;

  const save = async (quiet = false) => {
    setErr('');
    const checksOut: BatchCheck[] = checks.filter((c) => c.test.trim()).map((c) => ({ test: c.test.trim(), specification: c.specification, result: c.result, passed: c.passed === '' ? null : c.passed === 'true', tested_by: c.tested_by }));
    await saveBatchProgress(b.id, head, lines, steps, checksOut);
    if (!quiet) notify('Batch record saved');
  };
  const act = async (fn: () => Promise<unknown>, msg: string, saveFirst = false) => {
    if (busy) return;
    setBusy(true); setErr('');
    try {
      if (saveFirst && dirty && editable) await save(true);
      await fn();
      notify(msg);
      await reload();
    } catch (e) { setErr(friendlyError(e)); }
    setBusy(false);
  };

  return (
    <>
      <div className="head-row page-title no-print">
        <div>
          <p><Link to="/batches">← Batch records</Link></p>
          <h1>Batch {b.batch_no}</h1>
          <p className="muted">{b.products?.name ?? b.title} · {b.formula_label}{b.dosage_form && ` · ${b.dosage_form}`} · {b.locations?.name} · <Status s={b.status} /></p>
        </div>
      </div>
      <div className="actions">
        <Link className="button ghost" to={`/batches/${b.id}/print`}>{open ? 'Print (to fill in by hand)' : 'Print batch record'}</Link>
        {b.product_id && b.status !== 'rejected' && <Link className="button ghost" to={`/product/${b.product_id}/label?batch=${b.id}`}>Print labels</Link>}
        {isOwner && <Link className="button ghost" to={`/compliance/new?kind=test&batch=${b.id}${b.product_id ? `&product=${b.product_id}` : ''}${b.formulation_id ? `&formula=${b.formulation_id}` : ''}`}>Add lab test</Link>}
        {isOwner && open && !b.batch_record_signoffs.length && <button className="ghost danger" disabled={busy} onClick={() => { if (window.confirm(`Delete batch record ${b.batch_no}? It was issued by mistake and has no signatures.`)) act(async () => { await deleteBatch(b.id); navigate('/batches'); }, 'Batch record deleted'); }}>Delete</button>}
      </div>

      {b.formula_status === 'draft' && <p className="privacy">Issued from a draft formula (a trial batch). For NAFDAC, make batches from a signed, approved formula.</p>}
      {b.status === 'completed' && <p className="privacy">Made and waiting for release. Weights and steps are locked; check results and notes can still be entered. {isOwner ? 'If something needs correcting, reopen it.' : 'Ask the owner to reopen it if a weight or step needs correcting.'}</p>}
      {b.status === 'released' && <p className="privacy">Released: this record is final and locked.</p>}
      {b.status === 'rejected' && <p className="privacy error">Rejected: {b.reject_reason}</p>}

      <section className="card">
        <h2>Batch details</h2>
        <div className="grid2">
          <label>Batch size<input value={`${fmt(b.batch_size)} ${b.batch_unit}`} disabled /></label>
          <label>Manufacture date<input type="date" value={head.manufactured_on} disabled={!open} onChange={(e) => { setHead({ ...head, manufactured_on: e.target.value }); touch(); }} /></label>
          <label>Expiry date<input type="date" value={head.expiry_on} disabled={!open} onChange={(e) => { setHead({ ...head, expiry_on: e.target.value }); touch(); }} /></label>
        </div>
        {b.packaging && <p className="small clinical"><b>Packaging:</b> {b.packaging}</p>}
        {b.storage && <p className="small"><b>Storage:</b> {b.storage}</p>}
      </section>

      <section className="card">
        <div className="head-row"><h2>1. Weighing and dispensing</h2><span className={weighed === lines.length ? 'ok-tag' : 'alert-tag'}>{weighed} of {lines.length} weighed</span></div>
        <p className="muted small">Weigh each ingredient, enter the actual amount and the supplier’s lot number. A second person checks the weight.</p>
        {b.batch_record_lines.map((l, i) => {
          const f = lines[i];
          const actual = f.actual === '' ? null : Number(f.actual);
          const off = actual != null && l.theoretical > 0 ? ((actual - l.theoretical) / l.theoretical) * 100 : 0;
          return (
            <div key={l.id} className="ing-row">
              <div className="row-head">
                <span className="ing-no">{i + 1}. {l.name}{l.role && <span className="muted"> · {l.role}</span>}</span>
                <span className="muted small">{fmt(l.percent)}% · target <b>{qty(Number(l.theoretical), l.unit)}</b>{actual != null && Math.abs(off) > 2 && <span className="alert-tag" style={{ marginLeft: 6 }}>{off > 0 ? '+' : ''}{off.toFixed(1)}%</span>}</span>
              </div>
              <div className="row-fields">
                <label>Actual ({l.unit})<input type="number" inputMode="decimal" min="0" step="any" value={f.actual} disabled={!open} onChange={(e) => setLine(i, 'actual', e.target.value)} /></label>
                <label>Lot / batch no.<input value={f.lot_no} disabled={!open} onChange={(e) => setLine(i, 'lot_no', e.target.value)} placeholder="Supplier lot" /></label>
                <label>Weighed by<input value={f.weighed_by} disabled={!open} onChange={(e) => setLine(i, 'weighed_by', e.target.value)} onFocus={() => { if (open && !f.weighed_by && me) setLine(i, 'weighed_by', me); }} /></label>
                <label>Checked by<input value={f.checked_by} disabled={!open} onChange={(e) => setLine(i, 'checked_by', e.target.value)} /></label>
              </div>
            </div>
          );
        })}
      </section>

      <section className="card">
        <div className="head-row"><h2>2. Manufacturing steps</h2><span className={stepsDone === steps.length ? 'ok-tag' : 'alert-tag'}>{stepsDone} of {steps.length} done</span></div>
        {b.batch_record_steps.length === 0 && <p className="muted">The formula had no method steps.</p>}
        {b.batch_record_steps.map((s, i) => {
          const f = steps[i];
          return (
            <div key={s.id} className={`step-row${f.done ? ' done' : ''}`}>
              <div className="row-head">
                <label className="check" style={{ margin: 0 }}>
                  <input type="checkbox" checked={f.done} disabled={!open} onChange={(e) => setStep(i, { done: e.target.checked, done_by: e.target.checked && !f.done_by ? me : f.done_by })} />
                  <b>Step {i + 1}</b>
                </label>
                {s.done_at && <span className="muted small">done {dateTime(s.done_at)}</span>}
              </div>
              <p className="clinical" style={{ margin: '0 0 6px' }}>{s.instruction}</p>
              {(s.equipment || s.temperature || s.duration || s.check_point) && <p className="muted small" style={{ marginTop: 0 }}>{[s.equipment && `Equipment: ${s.equipment}`, s.temperature && `Temperature: ${s.temperature}`, s.duration && `Time: ${s.duration}`, s.check_point && `Check: ${s.check_point}`].filter(Boolean).join(' · ')}</p>}
              <div className="row-fields">
                <label className="span-all">What was observed (actual temperature, time…)<input value={f.actual_note} disabled={!open} onChange={(e) => setStep(i, { actual_note: e.target.value })} placeholder="e.g. 42°C for 20 min, clear" /></label>
                <label>Done by<input value={f.done_by} disabled={!open} onChange={(e) => setStep(i, { done_by: e.target.value })} /></label>
              </div>
            </div>
          );
        })}
      </section>

      <section className="card">
        <h2>3. Yield and reconciliation</h2>
        <div className="grid2">
          <label>Units made{b.products && ` (${b.products.unit})`}<input type="number" inputMode="decimal" min="0" step="any" value={head.units_made} disabled={!open} onChange={(e) => { setHead({ ...head, units_made: e.target.value }); touch(); }} /></label>
          <label>Rejected / damaged<input type="number" inputMode="decimal" min="0" step="any" value={head.units_rejected} disabled={!open} onChange={(e) => { setHead({ ...head, units_rejected: e.target.value }); touch(); }} placeholder="0" /></label>
          <label>Retained as samples<input type="number" inputMode="decimal" min="0" step="any" value={head.samples_retained} disabled={!open} onChange={(e) => { setHead({ ...head, samples_retained: e.target.value }); touch(); }} placeholder="0" /></label>
        </div>
        {made > 0 && <p className="cost-line">Good units for sale: <b>{fmt(good)}</b>{good < 0 && <span className="error"> (more rejected and samples than made)</span>}</p>}
        <p className="muted small">Keep retained samples until at least a year after expiry: NAFDAC may ask to test them.</p>
      </section>

      <section className="card">
        <h2>4. Quality checks</h2>
        <p className="muted small">In-process and finished-product checks. Enter a result and pass or fail for each before release. Add lab tests (e.g. microbial count) when results come back.</p>
        <table className="stack">
          <thead><tr><th>Test</th><th>Specification</th><th>Result</th><th>Pass?</th><th>Tested by</th>{editable && <th />}</tr></thead>
          <tbody>
            {checks.map((c, i) => (
              <tr key={i}>
                <td data-l="Test">{editable ? <input value={c.test} onChange={(e) => setCheck(i, 'test', e.target.value)} aria-label="Test" /> : c.test}</td>
                <td data-l="Specification">{editable ? <input value={c.specification} onChange={(e) => setCheck(i, 'specification', e.target.value)} aria-label="Specification" /> : c.specification}</td>
                <td data-l="Result">{editable ? <input value={c.result} onChange={(e) => setCheck(i, 'result', e.target.value)} aria-label="Result" /> : c.result}</td>
                <td data-l="Pass?">{editable ? (
                  <select value={c.passed} onChange={(e) => setCheck(i, 'passed', e.target.value)} aria-label="Pass or fail">
                    <option value="">—</option><option value="true">Pass</option><option value="false">Fail</option>
                  </select>
                ) : c.passed === 'true' ? <span className="good">Pass</span> : c.passed === 'false' ? <span className="error">Fail</span> : '—'}</td>
                <td data-l="Tested by">{editable ? <input value={c.tested_by} onChange={(e) => setCheck(i, 'tested_by', e.target.value)} aria-label="Tested by" /> : c.tested_by}</td>
                {editable && <td><button type="button" className="link" onClick={() => { setChecks(checks.filter((_, j) => j !== i)); touch(); }}>Remove</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
        {editable && <div className="actions"><button type="button" className="ghost small" onClick={() => { setChecks([...checks, { test: '', specification: '', result: '', passed: '', tested_by: '' }]); touch(); }}>+ Add check</button></div>}
        <label style={{ marginTop: 10 }}>Notes and deviations<textarea value={head.notes} disabled={!editable} onChange={(e) => { setHead({ ...head, notes: e.target.value }); touch(); }} placeholder="Anything that did not go to plan, and what was done about it" /></label>
      </section>

      {err && <p className="error">{err}</p>}
      {editable && (
        <div className="actions save-bar">
          <button disabled={busy || !dirty} onClick={() => act(() => save(true), 'Batch record saved')}>{dirty ? 'Save' : 'Saved'}</button>
          {open && <button className="ghost" disabled={busy} onClick={() => act(() => completeBatch(b.id), 'Batch marked as made', true)}>Mark batch as made</button>}
          {isOwner && b.status === 'completed' && <button className="ghost" disabled={busy} onClick={() => act(() => reopenBatch(b.id), 'Batch reopened for correction', true)}>Reopen for correction</button>}
        </div>
      )}

      <section className="card">
        <h2>5. Sign-off and release</h2>
        <table className="stack">
          <thead><tr><th>Role</th><th>Name</th><th>Designation</th><th>Date</th><th /></tr></thead>
          <tbody>
            {SIGNS.map(([r, title]) => {
              const s = signed(r);
              return (
                <tr key={r}>
                  <td data-l="Role"><b>{title}</b></td>
                  <td data-l="Name">{s?.name ?? <span className="muted">Not signed</span>}</td>
                  <td data-l="Designation">{s?.designation}</td>
                  <td data-l="Date">{s ? day(s.signed_on) : ''}</td>
                  <td>
                    {!s && r !== 'released' && editable && <button className="link" onClick={() => setSigning(r)}>Record signature</button>}
                    {s && r !== 'released' && editable && <button className="link" disabled={busy} onClick={() => { if (window.confirm(`Remove ${s.name}'s signature?`)) act(() => unsignBatch(b.id, r), 'Signature removed'); }}>Remove</button>}
                    {!s && r === 'released' && isOwner && b.status === 'completed' && <button className="link" onClick={() => setSigning('released')}>Release batch</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {signing && (
          <SignForm role={signing} defaultName={signing === 'released' ? me : ''} busy={busy} onCancel={() => setSigning(null)}
            onSign={(name, designation, date) => act(async () => {
              if (signing === 'released') await releaseBatch(b.id, name, designation, date);
              else await signBatch(b.id, signing, name, designation, date);
              setSigning(null);
            }, signing === 'released' ? `Batch ${b.batch_no} released` : `${SIGNS.find(([r]) => r === signing)![1]} ${name} recorded`, true)} />
        )}
        {b.status === 'completed' && !isOwner && <p className="muted small">The owner releases the batch once it is signed and every check has passed.</p>}
        {isOwner && editable && !rejecting && <div className="actions"><button className="ghost danger" onClick={() => setRejecting(true)}>Reject batch</button></div>}
        {rejecting && <RejectForm busy={busy} onCancel={() => setRejecting(false)} onReject={(reason) => act(async () => { await rejectBatch(b.id, reason); setRejecting(false); }, `Batch ${b.batch_no} rejected`, true)} />}
      </section>

      {b.status === 'released' && (
        <section className="card">
          <h2>Stock</h2>
          {b.production_id ? (
            <p>{fmt(Number(b.units_made) - b.units_rejected - b.samples_retained)} good units of {b.products?.name} were added to {b.locations?.name} stock as batch {b.batch_no}. {b.product_id && <Link to={`/product/${b.product_id}`}>See the product</Link>}</p>
          ) : !b.product_id ? (
            <p className="muted">This formula isn’t linked to a product, so the batch can’t go into stock. Link the formula to a product (Edit formula → Product it makes) for future batches, or record it with Make a batch on the product page.</p>
          ) : stocking ? (
            <StockForm busy={busy} good={Number(b.units_made) - b.units_rejected - b.samples_retained} unit={b.products?.unit ?? ''} onCancel={() => setStocking(false)}
              onSave={(labour, other) => act(async () => { await recordBatchStock(b.id, labour, other); await refresh(); setStocking(false); }, `Batch ${b.batch_no} added to stock`)} />
          ) : (
            <>
              <p>Add the {fmt(Number(b.units_made) - b.units_rejected - b.samples_retained)} good units to {b.locations?.name} stock. The materials in the product’s recipe are taken out, as with Make a batch.</p>
              <div className="actions"><button onClick={() => setStocking(true)}>Add to stock</button></div>
            </>
          )}
        </section>
      )}
    </>
  );
}

function SignForm({ role, defaultName, onSign, onCancel, busy }: { role: BatchSignRole; defaultName: string; onSign: (name: string, designation: string, date: string) => void; onCancel: () => void; busy: boolean }) {
  const [, title, hint] = SIGNS.find(([r]) => r === role)!;
  const [name, setName] = useState(defaultName);
  const [designation, setDesignation] = useState(hint);
  const [date, setDate] = useState(today());
  return (
    <form className="sheet" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSign(name.trim(), designation.trim(), date); }}>
      <h3>{title}</h3>
      <div className="grid2">
        <label>Full name<input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></label>
        <label>Designation<input value={designation} onChange={(e) => setDesignation(e.target.value)} /></label>
        <label>Date signed<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
      </div>
      {role === 'released' && <p className="muted small">Releasing locks the record for good. Every check must have passed.</p>}
      <div className="actions">
        <button disabled={busy}>{role === 'released' ? 'Release batch' : 'Record signature'}</button>
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function RejectForm({ onReject, onCancel, busy }: { onReject: (reason: string) => void; onCancel: () => void; busy: boolean }) {
  const [reason, setReason] = useState('');
  return (
    <form className="sheet" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) onReject(reason.trim()); }}>
      <h3>Reject this batch</h3>
      <label>Reason<textarea value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus placeholder="e.g. Failed microbial test; batch destroyed on …" /></label>
      <div className="actions">
        <button className="danger-fill" disabled={busy}>Reject batch</button>
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function StockForm({ good, unit, onSave, onCancel, busy }: { good: number; unit: string; onSave: (labour: number, other: number) => void; onCancel: () => void; busy: boolean }) {
  const [labour, setLabour] = useState('');
  const [other, setOther] = useState('');
  return (
    <form className="sheet" onSubmit={(e) => { e.preventDefault(); onSave(Number(labour) || 0, Number(other) || 0); }}>
      <h3>Add {fmt(good)} {unit} to stock</h3>
      <div className="grid2">
        <label>Labour for this batch (₦)<input type="number" inputMode="decimal" min="0" step="any" value={labour} onChange={(e) => setLabour(e.target.value)} placeholder="0" /></label>
        <label>Other costs (₦)<input type="number" inputMode="decimal" min="0" step="any" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Gas, power, transport" /></label>
      </div>
      <div className="actions">
        <button disabled={busy}>Add to stock</button>
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

// ── Printable batch manufacturing record ──
function BatchPrint({ b }: { b: FullBatch }) {
  const [blank, setBlank] = useState(b.status === 'open' && !b.batch_record_lines.some((l) => l.actual != null));
  useEffect(() => {
    const before = document.title;
    document.title = `${COMPANY} batch record ${b.batch_no}`;
    return () => { document.title = before; };
  }, [b]);
  const v = (s: string | number | null | undefined) => (blank || s == null || s === '' ? '' : String(s));
  const signed = (r: BatchSignRole) => (blank ? undefined : b.batch_record_signoffs.find((s) => s.role === r));
  const made = b.units_made == null ? null : Number(b.units_made);
  const good = made == null ? null : made - b.units_rejected - b.samples_retained;
  const checks = useMemo(() => {
    const rows = b.batch_record_checks.length ? b.batch_record_checks : [];
    return blank ? [...rows.map((c) => ({ ...c, result: '', passed: null, tested_by: '' })), { test: '', specification: '', result: '', passed: null, tested_by: '' }] : rows;
  }, [b, blank]);

  return (
    <>
      <div className="no-print">
        <p><Link to={`/batches/${b.id}`}>← Back to batch {b.batch_no}</Link></p>
        <div className="actions">
          <button onClick={() => window.print()}>Print or save as PDF</button>
          <label className="check" style={{ margin: 0 }}><input type="checkbox" checked={blank} onChange={(e) => setBlank(e.target.checked)} />Blank copy to fill in by hand</label>
        </div>
      </div>
      <article className={`doc${b.formula_status === 'draft' ? ' draft' : ''}`}>
        <header className="doc-head">
          <img src={logo} alt="" />
          <div>
            <div className="doc-co">{COMPANY}</div>
            <h1>Batch Manufacturing Record</h1>
          </div>
        </header>
        <table className="doc-meta">
          <tbody>
            <tr><th>Product</th><td colSpan={3}><b>{b.products?.name ?? b.title}</b></td></tr>
            <tr><th>Batch no.</th><td><b>{b.batch_no}</b></td><th>Formula</th><td>{b.formula_label}</td></tr>
            <tr><th>Dosage form</th><td>{b.dosage_form || '—'}</td><th>Batch size</th><td>{fmt(b.batch_size)} {b.batch_unit}</td></tr>
            <tr><th>Manufactured</th><td>{day(b.manufactured_on)}</td><th>Expiry</th><td>{day(b.expiry_on)}</td></tr>
            <tr><th>Site</th><td>{b.locations?.name}</td><th>Status</th><td>{blank ? '' : STATUS[b.status]}</td></tr>
          </tbody>
        </table>

        <h2>1. Weighing and dispensing</h2>
        <table className="doc-table">
          <thead><tr><th>#</th><th>Ingredient</th><th>%</th><th>Target</th><th>Actual</th><th>Lot no.</th><th>Weighed by</th><th>Checked by</th></tr></thead>
          <tbody>
            {b.batch_record_lines.map((l, i) => (
              <tr key={l.id}>
                <td>{i + 1}</td><td>{l.name}</td><td>{fmt(l.percent)}</td><td>{qty(Number(l.theoretical), l.unit)}</td>
                <td>{v(l.actual == null ? '' : `${fmt(l.actual)} ${l.unit}`)}</td><td>{v(l.lot_no)}</td><td>{v(l.weighed_by)}</td><td>{v(l.checked_by)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h2>2. Manufacturing steps</h2>
        <table className="doc-table">
          <thead><tr><th>Step</th><th>Instruction</th><th>Observed</th><th>Done by</th><th>Date / time</th></tr></thead>
          <tbody>
            {b.batch_record_steps.map((s, i) => (
              <tr key={s.id}>
                <td>{i + 1}</td>
                <td>{s.instruction}{(s.temperature || s.duration || s.check_point) && <div className="doc-sub">{[s.temperature, s.duration, s.check_point && `Check: ${s.check_point}`].filter(Boolean).join(' · ')}</div>}</td>
                <td>{v(s.actual_note)}</td><td>{v(s.done_by)}</td><td>{v(s.done_at ? dateTime(s.done_at) : '')}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h2>3. Yield and reconciliation</h2>
        <table className="doc-meta">
          <tbody>
            <tr><th>Units made</th><td>{v(made == null ? '' : fmt(made))}</td><th>Rejected</th><td>{v(made == null ? '' : fmt(b.units_rejected))}</td></tr>
            <tr><th>Samples kept</th><td>{v(made == null ? '' : fmt(b.samples_retained))}</td><th>Good units</th><td>{v(good == null ? '' : fmt(good))}</td></tr>
            {b.packaging && <tr><th>Packaging</th><td colSpan={3}>{b.packaging}</td></tr>}
          </tbody>
        </table>

        <h2>4. Quality checks</h2>
        <table className="doc-table">
          <thead><tr><th>Test</th><th>Specification</th><th>Result</th><th>Pass / fail</th><th>Tested by</th></tr></thead>
          <tbody>
            {checks.map((c, i) => (
              <tr key={i}><td>{c.test}</td><td>{c.specification}</td><td>{c.result}</td><td>{c.passed == null ? '' : c.passed ? 'Pass' : 'Fail'}</td><td>{c.tested_by}</td></tr>
            ))}
          </tbody>
        </table>
        <table className="doc-meta"><tbody><tr><th>Notes and deviations</th><td className="clinical doc-notes">{v(b.notes)}</td></tr></tbody></table>

        <h2>5. Sign-off and release</h2>
        <table className="doc-table doc-sign">
          <thead><tr><th>Role</th><th>Name</th><th>Designation</th><th>Signature</th><th>Date</th></tr></thead>
          <tbody>
            {SIGNS.map(([r, title]) => { const s = signed(r); return (
              <tr key={r}><th>{title}</th><td>{s?.name}</td><td>{s?.designation}</td><td /><td>{s ? day(s.signed_on) : ''}</td></tr>
            ); })}
          </tbody>
        </table>
        {!blank && b.status === 'rejected' && <p><b>Rejected:</b> {b.reject_reason}</p>}
        <footer className="doc-foot">{COMPANY} · Batch {b.batch_no} · {b.formula_label} · printed {day(today())}</footer>
      </article>
    </>
  );
}
