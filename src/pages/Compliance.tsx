// Lab tests and certificates for NAFDAC (owner only): each test or
// certificate with its results, dates, expiry and the report files.
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  complianceFileUrl, deleteComplianceDoc, deleteComplianceFile, loadBatches, loadComplianceDoc, loadComplianceDocs,
  loadFormulations, saveComplianceDoc, uploadComplianceFile,
} from '../data';
import { friendlyError, money } from '../format';
import type { BatchRecord, ComplianceDoc, ComplianceHead, ComplianceKind, ComplianceLine, ComplianceResult, Formulation, FullComplianceDoc, PageProps } from '../types';

// Common tests and certificates, with the result lines a lab report usually has.
const TESTS: [string, string[]][] = [
  ['Microbial limit test', ['Total aerobic microbial count (TAMC)', 'Total yeast and mould count (TYMC)', 'Escherichia coli', 'Salmonella spp.', 'Staphylococcus aureus', 'Pseudomonas aeruginosa']],
  ['Heavy metals', ['Lead (Pb)', 'Cadmium (Cd)', 'Arsenic (As)', 'Mercury (Hg)']],
  ['Acute toxicity', ['LD50', 'Signs observed', 'Mortality']],
  ['Sub-chronic toxicity', ['Body weight', 'Haematology', 'Liver function', 'Kidney function', 'Histopathology']],
  ['Skin irritation / patch test', ['Erythema', 'Oedema', 'Irritation index']],
  ['Stability study', ['Appearance', 'Odour', 'pH', 'Microbial count', 'Separation / sedimentation']],
  ['Physicochemical analysis', ['Appearance', 'pH', 'Moisture content', 'Total ash', 'Acid-insoluble ash', 'Specific gravity']],
  ['Phytochemical screening', ['Alkaloids', 'Flavonoids', 'Saponins', 'Tannins', 'Terpenoids', 'Glycosides']],
  ['Pesticide residues', []],
  ['Aflatoxins', ['Aflatoxin B1', 'Total aflatoxins']],
  ['Certificate of analysis (CoA)', []],
  ['Plant identification (herbarium)', ['Plant name', 'Voucher number']],
];
const CERTS = [
  'CAC certificate of incorporation', 'CAC status report', 'Trademark registration', 'NAFDAC registration certificate',
  'NAFDAC notification / listing', 'GMP inspection report', 'Premises inspection / approval', 'Tax clearance certificate',
  'SON / MANCAP certificate', 'Lab accreditation', 'Other licence or permit',
];
const RESULT: Record<ComplianceResult, string> = { pending: 'Waiting for result', pass: 'Passed', fail: 'Failed', na: 'Not applicable' };
const RESULT_CLASS: Record<ComplianceResult, string> = { pending: 'r-pending', pass: 'r-pass', fail: 'r-fail', na: 'r-na' };

const today = () => new Date().toLocaleDateString('en-CA');
const day = (s: string | null | undefined) => (s ? new Date(s + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const daysTo = (s: string) => Math.round((new Date(s + 'T00:00:00').getTime() - new Date(today() + 'T00:00:00').getTime()) / 864e5);

type Due = 'expired' | 'soon' | 'pending' | null;
function dueOf(d: ComplianceDoc): Due {
  if (d.expires_on) { const n = daysTo(d.expires_on); if (n < 0) return 'expired'; if (n <= 60) return 'soon'; }
  if (d.kind === 'test' && d.result === 'pending') return 'pending';
  return null;
}
function DueTag({ d }: { d: ComplianceDoc }) {
  const due = dueOf(d);
  if (due === 'expired') return <span className="alert-tag">Expired {day(d.expires_on)}</span>;
  if (due === 'soon') return <span className="alert-tag">Expires in {daysTo(d.expires_on!)} days</span>;
  return null;
}

export default function Compliance(props: PageProps) {
  const { id } = useParams();
  if (id === 'new') return <DocEditor {...props} />;
  if (id) return <DocView {...props} id={id} />;
  return <DocList />;
}

// ── List ──
function DocList() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState<ComplianceDoc[] | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const kind = (params.get('kind') ?? '') as '' | ComplianceKind;
  useEffect(() => { loadComplianceDocs().then(setRows).catch((e) => setErr(friendlyError(e))); }, []);

  const shown = (rows ?? []).filter((d) => (!kind || d.kind === kind)
    && (!q || `${d.doc_type} ${d.title} ${d.issuer} ${d.reference_no} ${d.products?.name ?? ''} ${d.batch_records?.batch_no ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  const alerts = (rows ?? []).filter((d) => dueOf(d)).sort((a, b) => (a.expires_on ?? '9999').localeCompare(b.expires_on ?? '9999'));

  return (
    <>
      <div className="head-row page-title">
        <h1>Lab tests &amp; certificates</h1>
        <div className="actions" style={{ margin: 0 }}>
          <Link className="button" to="/compliance/new?kind=test">Add lab test</Link>
          <Link className="button ghost" to="/compliance/new?kind=certificate">Add certificate</Link>
        </div>
      </div>
      <p className="muted">Keep every lab report and certificate NAFDAC asks for in one place, with the files attached. Expired and expiring ones show at the top.</p>
      {err && <p className="error">{err}</p>}

      {alerts.length > 0 && (
        <section className="card attention">
          <h2>Needs attention</h2>
          <ul className="plain-list">
            {alerts.map((d) => {
              const due = dueOf(d);
              return (
                <li key={d.id}>
                  <Link to={`/compliance/${d.id}`}><b>{d.doc_type}</b>{d.products && ` · ${d.products.name}`}{d.batch_records && ` · batch ${d.batch_records.batch_no}`}</Link>{' '}
                  {due === 'pending'
                    ? <span className="muted">waiting for the result{d.sent_on && ` since ${day(d.sent_on)}`}{d.issuer && ` from ${d.issuer}`}</span>
                    : <DueTag d={d} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="filters">
        <select value={kind} onChange={(e) => { const p = new URLSearchParams(params); if (e.target.value) p.set('kind', e.target.value); else p.delete('kind'); setParams(p, { replace: true }); }} aria-label="Show">
          <option value="">Tests and certificates</option>
          <option value="test">Lab tests only</option>
          <option value="certificate">Certificates only</option>
        </select>
        <input type="search" placeholder="Search type, product, batch, lab, ref. no." value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!rows ? <p className="muted">Loading…</p> : shown.length === 0 ? (
        <p className="muted">{rows.length ? 'Nothing matches.' : 'Nothing recorded yet. Add your first lab test or certificate above.'}</p>
      ) : (
        <table className="stack">
          <thead><tr><th>What</th><th>For</th><th>Lab / issuer</th><th>Issued</th><th>Expires</th><th>Result</th><th className="r">Files</th></tr></thead>
          <tbody>
            {shown.map((d) => (
              <tr key={d.id} className="click" onClick={() => navigate(`/compliance/${d.id}`)}>
                <td data-l="What"><Link to={`/compliance/${d.id}`} onClick={(e) => e.stopPropagation()}><b>{d.doc_type}</b></Link>{d.title && <div className="muted small">{d.title}</div>}</td>
                <td data-l="For">{d.products?.name ?? (d.kind === 'certificate' ? 'Company' : '—')}{d.batch_records && <div className="muted small">Batch {d.batch_records.batch_no}</div>}</td>
                <td data-l="Lab / issuer">{d.issuer || '—'}{d.reference_no && <div className="muted small">Ref. {d.reference_no}</div>}</td>
                <td data-l="Issued">{day(d.issued_on)}</td>
                <td data-l="Expires">{day(d.expires_on)} <DueTag d={d} /></td>
                <td data-l="Result"><span className={`status ${RESULT_CLASS[d.result]}`}>{RESULT[d.result]}</span></td>
                <td data-l="Files" className="r">{d.compliance_files?.length || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ── Add or edit ──
const EMPTY = (kind: ComplianceKind): ComplianceHead => ({
  kind, doc_type: '', title: '', product_id: null, formulation_id: null, batch_id: null, issuer: '', reference_no: '',
  sent_on: kind === 'test' ? today() : null, issued_on: kind === 'certificate' ? today() : null, expires_on: null,
  result: kind === 'test' ? 'pending' : 'na', cost: null, notes: '',
});
type LineForm = { parameter: string; specification: string; result: string; passed: '' | 'true' | 'false' };

function DocEditor({ stock, notify, initial }: PageProps & { initial?: FullComplianceDoc }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [head, setHead] = useState<ComplianceHead>(() => {
    if (initial) { const { kind, doc_type, title, product_id, formulation_id, batch_id, issuer, reference_no, sent_on, issued_on, expires_on, result, cost, notes } = initial; return { kind, doc_type, title, product_id, formulation_id, batch_id, issuer, reference_no, sent_on, issued_on, expires_on, result, cost, notes }; }
    const h = EMPTY((params.get('kind') as ComplianceKind) || 'test');
    return { ...h, product_id: params.get('product'), batch_id: params.get('batch'), formulation_id: params.get('formula') };
  });
  const [lines, setLines] = useState<LineForm[]>(() => (initial?.compliance_results ?? []).map((r) => ({ parameter: r.parameter, specification: r.specification, result: r.result, passed: r.passed == null ? '' : r.passed ? 'true' : 'false' })));
  const [formulas, setFormulas] = useState<Formulation[]>([]);
  const [batches, setBatches] = useState<BatchRecord[]>([]);
  const [other, setOther] = useState(() => !!initial && ![...TESTS.map(([t]) => t), ...CERTS].includes(initial.doc_type));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const isTest = head.kind === 'test';

  useEffect(() => {
    loadFormulations().then(setFormulas).catch(() => {});
    loadBatches().then(setBatches).catch(() => {});
  }, []);
  const products = useMemo(() => (stock ?? []).filter((p) => p.kind !== 'material' && p.active).sort((a, b) => a.name.localeCompare(b.name)), [stock]);
  const productBatches = batches.filter((b) => !head.product_id || b.product_id === head.product_id);
  const set = <K extends keyof ComplianceHead>(k: K, v: ComplianceHead[K]) => setHead((h) => ({ ...h, [k]: v }));

  const chooseType = (t: string) => {
    if (t === '__other') { setOther(true); set('doc_type', ''); return; }
    setOther(false); set('doc_type', t);
    const preset = TESTS.find(([n]) => n === t)?.[1];
    // Fill the usual result lines, unless some are already typed in.
    if (preset && !lines.some((l) => l.parameter.trim() || l.result.trim())) setLines(preset.map((p) => ({ parameter: p, specification: '', result: '', passed: '' })));
  };
  const setLine = (i: number, k: keyof LineForm, v: string) => setLines((a) => a.map((x, j) => (j === i ? { ...x, [k]: v } as LineForm : x)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const out: ComplianceLine[] = lines.filter((l) => l.parameter.trim()).map((l) => ({ parameter: l.parameter.trim(), specification: l.specification, result: l.result, passed: l.passed === '' ? null : l.passed === 'true' }));
      const id = await saveComplianceDoc(initial?.id ?? null, head, isTest ? out : []);
      notify(initial ? 'Saved' : `${head.doc_type} recorded`);
      navigate(`/compliance/${id}`, { replace: !!initial });
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  const options = isTest ? TESTS.map(([t]) => t) : CERTS;
  return (
    <form className="card sheet" onSubmit={submit}>
      <p><Link to={initial ? `/compliance/${initial.id}` : '/compliance'}>← {initial ? 'Back' : 'Lab tests & certificates'}</Link></p>
      <h1>{initial ? `Edit ${initial.doc_type}` : isTest ? 'Add a lab test' : 'Add a certificate'}</h1>
      {!initial && (
        <div className="chip-row">
          <button type="button" className={`chip${isTest ? ' on' : ''}`} onClick={() => setHead({ ...EMPTY('test'), product_id: head.product_id, batch_id: head.batch_id, formulation_id: head.formulation_id })}>Lab test</button>
          <button type="button" className={`chip${!isTest ? ' on' : ''}`} onClick={() => { setHead({ ...EMPTY('certificate'), product_id: head.product_id }); setLines([]); setOther(false); }}>Certificate</button>
        </div>
      )}
      <div className="grid2">
        <label>{isTest ? 'Test' : 'Certificate'}
          <select value={other ? '__other' : head.doc_type} onChange={(e) => chooseType(e.target.value)} required={!other}>
            <option value="">Choose…</option>
            {options.map((t) => <option key={t} value={t}>{t}</option>)}
            <option value="__other">Other…</option>
          </select>
        </label>
        {other && <label>Name it<input value={head.doc_type} onChange={(e) => set('doc_type', e.target.value)} required autoFocus /></label>}
        <label className={other ? 'span2' : ''}>Short description (optional)<input value={head.title} onChange={(e) => set('title', e.target.value)} placeholder={isTest ? 'e.g. Finished product, 3-month accelerated' : 'e.g. Ifaniwura Limited, RC 1234567'} /></label>
        <label>Product (optional)
          <select value={head.product_id ?? ''} onChange={(e) => { set('product_id', e.target.value || null); set('batch_id', null); }}>
            <option value="">{isTest ? 'Not for one product' : 'Whole company'}</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        {isTest && (
          <label>Batch (optional)
            <select value={head.batch_id ?? ''} onChange={(e) => set('batch_id', e.target.value || null)}>
              <option value="">No particular batch</option>
              {productBatches.map((b) => <option key={b.id} value={b.id}>{b.batch_no}{!head.product_id && b.products ? ` · ${b.products.name}` : ''}</option>)}
            </select>
          </label>
        )}
        {isTest && (
          <label>Formula (optional)
            <select value={head.formulation_id ?? ''} onChange={(e) => set('formulation_id', e.target.value || null)}>
              <option value="">None</option>
              {formulas.filter((f) => !head.product_id || f.product_id === head.product_id || f.id === head.formulation_id).map((f) => <option key={f.id} value={f.id}>{f.code} v{f.version} · {f.title}</option>)}
            </select>
          </label>
        )}
        <label>{isTest ? 'Laboratory' : 'Issued by'}<input value={head.issuer} onChange={(e) => set('issuer', e.target.value)} placeholder={isTest ? 'e.g. NAFDAC Central Lab, Oshodi' : 'e.g. Corporate Affairs Commission'} /></label>
        <label>Reference / certificate no.<input value={head.reference_no} onChange={(e) => set('reference_no', e.target.value)} /></label>
        {isTest && <label>Sample sent on<input type="date" value={head.sent_on ?? ''} onChange={(e) => set('sent_on', e.target.value || null)} /></label>}
        <label>{isTest ? 'Result date' : 'Date issued'}<input type="date" value={head.issued_on ?? ''} onChange={(e) => set('issued_on', e.target.value || null)} /></label>
        <label>Expires / valid until (optional)<input type="date" value={head.expires_on ?? ''} onChange={(e) => set('expires_on', e.target.value || null)} /></label>
        <label>Outcome
          <select value={head.result} onChange={(e) => set('result', e.target.value as ComplianceResult)}>
            {(Object.keys(RESULT) as ComplianceResult[]).map((r) => <option key={r} value={r}>{RESULT[r]}</option>)}
          </select>
        </label>
        <label>Cost (₦, optional)<input type="number" inputMode="decimal" min="0" step="any" value={head.cost ?? ''} onChange={(e) => set('cost', e.target.value === '' ? null : Number(e.target.value))} /></label>
      </div>

      {isTest && (
        <>
          <h3>Results</h3>
          <p className="muted small">Copy each line from the lab report: what was tested, the limit, the result. Leave a line out if the lab didn’t test it.</p>
          {lines.map((l, i) => (
            <div key={i} className="ing-row">
              <div className="row-head"><span className="ing-no">Result {i + 1}</span><div className="row-tools"><button type="button" className="link" onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button></div></div>
              <div className="row-fields">
                <label>Parameter<input value={l.parameter} onChange={(e) => setLine(i, 'parameter', e.target.value)} /></label>
                <label>Limit / specification<input value={l.specification} onChange={(e) => setLine(i, 'specification', e.target.value)} placeholder="From the report" /></label>
                <label>Result<input value={l.result} onChange={(e) => setLine(i, 'result', e.target.value)} /></label>
                <label>Pass?
                  <select value={l.passed} onChange={(e) => setLine(i, 'passed', e.target.value)}>
                    <option value="">—</option><option value="true">Pass</option><option value="false">Fail</option>
                  </select>
                </label>
              </div>
            </div>
          ))}
          <div className="actions"><button type="button" className="ghost small" onClick={() => setLines([...lines, { parameter: '', specification: '', result: '', passed: '' }])}>+ Add result line</button></div>
        </>
      )}

      <label>Notes<textarea value={head.notes} onChange={(e) => set('notes', e.target.value)} placeholder={isTest ? 'Lab comments, what to do next' : 'Renewal steps, who handles it'} /></label>
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Saving…' : initial ? 'Save' : 'Save and attach files'}</button>
        <Link className="button ghost" to={initial ? `/compliance/${initial.id}` : '/compliance'}>Cancel</Link>
      </div>
    </form>
  );
}

// ── View, with files ──
function DocView(props: PageProps & { id: string }) {
  const { id, notify } = props;
  const navigate = useNavigate();
  const [d, setD] = useState<FullComplianceDoc | null>(null);
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const reload = () => loadComplianceDoc(id).then(setD).catch((e) => setErr(friendlyError(e)));
  useEffect(() => { setD(null); setEditing(false); reload(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err && !d) return <p className="error pad">{err} <Link to="/compliance">All lab tests &amp; certificates</Link></p>;
  if (!d) return <p className="muted pad">Loading…</p>;
  if (editing) return <DocEditor {...props} initial={d} />;

  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])]; e.target.value = '';
    if (!files.length) return;
    setBusy(true); setErr('');
    try { for (const f of files) await uploadComplianceFile(d.id, f); notify(files.length > 1 ? `${files.length} files attached` : 'File attached'); await reload(); }
    catch (e2) { setErr(friendlyError(e2)); await reload(); }
    setBusy(false);
  };
  const open = async (f: FullComplianceDoc['compliance_files'][number]) => {
    const w = window.open('', '_blank');
    try { const url = await complianceFileUrl(f); if (w) w.location.href = url; else window.location.href = url; }
    catch (e2) { w?.close(); setErr(friendlyError(e2)); }
  };

  return (
    <>
      <p><Link to="/compliance">← Lab tests &amp; certificates</Link></p>
      <div className="head-row page-title">
        <div>
          <h1>{d.doc_type}</h1>
          <p className="muted">{d.title && `${d.title} · `}{d.kind === 'test' ? 'Lab test' : 'Certificate'} · <span className={`status ${RESULT_CLASS[d.result]}`}>{RESULT[d.result]}</span> <DueTag d={d} /></p>
        </div>
      </div>
      <div className="actions">
        <button className="ghost" onClick={() => setEditing(true)}>Edit</button>
        <button className="ghost danger" disabled={busy} onClick={() => {
          if (!window.confirm(`Delete this ${d.kind === 'test' ? 'lab test' : 'certificate'} and its ${d.compliance_files.length} attached file(s)? This cannot be undone.`)) return;
          setBusy(true);
          deleteComplianceDoc(d).then(() => { notify('Deleted'); navigate('/compliance'); }).catch((e) => { setErr(friendlyError(e)); setBusy(false); });
        }}>Delete</button>
      </div>

      <section className="card">
        <dl className="facts">
          <div><dt>For</dt><dd>{d.products ? <Link to={`/product/${d.product_id}`}>{d.products.name}</Link> : d.kind === 'certificate' ? 'Whole company' : '—'}</dd></div>
          {d.batch_records && <div><dt>Batch</dt><dd><Link to={`/batches/${d.batch_id}`}>{d.batch_records.batch_no}</Link></dd></div>}
          {d.formulations && <div><dt>Formula</dt><dd><Link to={`/formulas/${d.formulation_id}`}>{d.formulations.code} v{d.formulations.version}</Link></dd></div>}
          <div><dt>{d.kind === 'test' ? 'Laboratory' : 'Issued by'}</dt><dd>{d.issuer || '—'}</dd></div>
          <div><dt>Reference no.</dt><dd>{d.reference_no || '—'}</dd></div>
          {d.kind === 'test' && <div><dt>Sample sent</dt><dd>{day(d.sent_on)}</dd></div>}
          <div><dt>{d.kind === 'test' ? 'Result date' : 'Issued'}</dt><dd>{day(d.issued_on)}</dd></div>
          <div><dt>Expires</dt><dd>{day(d.expires_on)}</dd></div>
          {d.cost != null && <div><dt>Cost</dt><dd>{money(d.cost)}</dd></div>}
        </dl>
        {d.notes && <p className="clinical" style={{ marginTop: 12 }}>{d.notes}</p>}
      </section>

      {d.kind === 'test' && (
        <section className="card">
          <h2>Results</h2>
          {d.compliance_results.length === 0 ? <p className="muted">No result lines entered{d.result === 'pending' ? ' yet' : ''}.</p> : (
            <table className="stack">
              <thead><tr><th>Parameter</th><th>Limit</th><th>Result</th><th>Pass?</th></tr></thead>
              <tbody>
                {d.compliance_results.map((r, i) => (
                  <tr key={i}>
                    <td data-l="Parameter">{r.parameter}</td><td data-l="Limit">{r.specification || '—'}</td><td data-l="Result">{r.result || '—'}</td>
                    <td data-l="Pass?">{r.passed == null ? '—' : r.passed ? <span className="good">Pass</span> : <span className="error">Fail</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      <section className="card">
        <div className="head-row"><h2>Files</h2>
          <button className="ghost small" disabled={busy} onClick={() => fileRef.current?.click()}>{busy ? 'Uploading…' : 'Attach report or certificate'}</button>
          <input ref={fileRef} type="file" multiple hidden accept="application/pdf,image/*" onChange={upload} />
        </div>
        <p className="muted small">PDF or photos, up to 15 MB each. Files are private: only you can open them.</p>
        {d.compliance_files.length === 0 ? <p className="muted">No files yet. Attach the lab report or a scan of the certificate.</p> : (
          <ul className="plain-list">
            {d.compliance_files.map((f) => (
              <li key={f.id}>
                <button className="link" onClick={() => open(f)}>{f.name || 'File'}</button>
                <span className="muted small"> · {f.mime_type === 'application/pdf' ? 'PDF' : 'Photo'}{f.size_bytes ? ` · ${(f.size_bytes / 1048576).toFixed(1)} MB` : ''}</span>{' '}
                <button className="link small" disabled={busy} onClick={() => {
                  if (!window.confirm(`Remove ${f.name}? This cannot be undone.`)) return;
                  deleteComplianceFile(f).then(() => { notify('File removed'); reload(); }).catch((e) => setErr(friendlyError(e)));
                }}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {err && <p className="error">{err}</p>}
    </>
  );
}
