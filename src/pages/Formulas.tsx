import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { deleteFormulation, loadFormulation, loadFormulations, newFormulationVersion, saveFormulation, signFormulation, unsignFormulation } from '../data';
import { dateTime, friendlyError } from '../format';
import { guideFor, isInjection } from '../dosageForms';
import type { FormulaCategory, FormulaHead, FormulaIngredient, FormulaStatus, FormulaStep, Formulation, FullFormulation, PageProps, SignRole } from '../types';
import { BRAND } from '../brand';
const logo = BRAND.logo;

const COMPANY = BRAND.company;
const CATEGORY: Record<FormulaCategory, string> = { cosmetic: 'Cosmetic', herbal: 'Herbal medicine' };
const STATUS: Record<FormulaStatus, string> = { draft: 'Draft', signed: 'Signed', approved: 'Approved' };
const SIGN_ROLES: [SignRole, string, string][] = [
  ['prepared', 'Prepared by', 'Formulator'],
  ['checked', 'Checked by', 'Quality control'],
  ['witnessed', 'Witnessed by', 'Witness'],
  ['approved', 'Approved by', 'Managing Director'],
];
const ROLES = ['Active', 'Herbal extract', 'Vehicle', 'Base oil', 'Carrier oil', 'Essential oil', 'Butter', 'Wax', 'Emulsifier', 'Humectant', 'Thickener', 'Preservative', 'Stabiliser', 'Antioxidant', 'pH adjuster', 'Sweetener', 'Flavour', 'Colour', 'Fragrance', 'Solvent', 'Diluent / filler', 'Binder', 'Disintegrant', 'Lubricant', 'Glidant', 'Capsule shell', 'Other'];
const FORMS = ['Decoction', 'Mixture', 'Syrup', 'Tincture', 'Powder (sachets)', 'Tea bags', 'Capsule', 'Tablet', 'Oil', 'Cream', 'Lotion', 'Balm', 'Butter', 'Soap'];

const today = () => new Date().toLocaleDateString('en-CA');
const day = (s: string) => new Date(s + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const three = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const fmt = (n: number) => three.format(n);
const sumPct = (xs: { percent: number | string }[]) => Math.round(xs.reduce((s, x) => s + (Number(x.percent) || 0), 0) * 10000) / 10000;
const isHundred = (t: number) => Math.abs(t - 100) < 0.001;
const label = (f: Pick<Formulation, 'code' | 'version'>) => `${f.code} v${f.version}`;
// "40 kg" batch → each ingredient's amount; grams under 1 kg read better.
function amount(percent: number, size: number, unit: string) {
  const q = (percent / 100) * size;
  if (unit === 'kg' && q < 1) return `${fmt(q * 1000)} g`;
  if (unit === 'L' && q < 1) return `${fmt(q * 1000)} ml`;
  return `${fmt(q)} ${unit}`;
}

export default function Formulas(props: PageProps) {
  const { id, mode } = useParams();
  if (id === 'new') return <FormulaEditor {...props} />;
  if (id && mode === 'edit') return <LoadThen id={id}>{(f) => <FormulaEditor {...props} initial={f} />}</LoadThen>;
  if (id && mode === 'print') return <LoadThen id={id}>{(f) => <FormulaPrint f={f} />}</LoadThen>;
  if (id) return <FormulaView {...props} id={id} />;
  return <FormulaList />;
}

function LoadThen({ id, children }: { id: string; children: (f: FullFormulation) => JSX.Element }) {
  const [f, setF] = useState<FullFormulation | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { setF(null); loadFormulation(id).then(setF).catch((e) => setErr(friendlyError(e))); }, [id]);
  if (err) return <p className="error pad">{err} <Link to="/formulas">All formulas</Link></p>;
  if (!f) return <p className="muted pad">Loading formula…</p>;
  return children(f);
}

function Status({ s }: { s: FormulaStatus }) {
  return <span className={`status ${s === 'approved' ? 's-done' : s === 'signed' ? 's-ready' : 's-requested'}`}>{STATUS[s]}</span>;
}

// ── List ──
function FormulaList() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Awaited<ReturnType<typeof loadFormulations>> | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { loadFormulations().then(setRows).catch((e) => setErr(friendlyError(e))); }, []);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (rows ?? []).filter((f) => !t || [f.code, f.title, f.products?.name ?? ''].some((x) => x.toLowerCase().includes(t)));
  }, [rows, q]);

  return (
    <>
      <div className="head-row">
        <h1>Formulas</h1>
        <div className="actions"><button onClick={() => navigate('/formulas/new')}>New formula</button></div>
      </div>
      <p className="muted small">The documented formula of each product for NAFDAC: every ingredient as a percentage, the method of preparation, and who prepared, checked, witnessed and approved it. Once a version is signed it is locked; to change it, make a new version. Only you (the owner) can see formulas.</p>
      <div className="filters"><input type="search" placeholder="Search code, name or product" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search formulas" /></div>
      {err && <p className="error">{err}</p>}
      {!rows ? <p className="muted">Loading…</p> : shown.length === 0 ? (
        <p className="muted">{rows.length ? 'No formula matches.' : 'No formulas yet. Start with New formula, for example your hair oil.'}</p>
      ) : (
        <table className="stack">
          <thead><tr><th>Formula</th><th>Product</th><th>Category</th><th className="r">Total</th><th>Status</th><th>Updated</th></tr></thead>
          <tbody>
            {shown.map((f) => {
              const t = sumPct(f.formulation_ingredients);
              return (
                <tr key={f.id} className="click" onClick={() => navigate(`/formulas/${f.id}`)}>
                  <td data-l="Formula"><Link to={`/formulas/${f.id}`} onClick={(e) => e.stopPropagation()}><b>{f.title}</b></Link><div className="muted small">{label(f)}</div></td>
                  <td data-l="Product">{f.products?.name ?? '—'}</td>
                  <td data-l="Category">{CATEGORY[f.category]}</td>
                  <td data-l="Total" className={`r ${isHundred(t) ? '' : 'error'}`}>{fmt(t)}%</td>
                  <td data-l="Status"><Status s={f.status} /></td>
                  <td data-l="Updated">{dateTime(f.updated_at)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}

// ── Editor ──
type IngRow = Omit<FormulaIngredient, 'percent'> & { percent: string };
const BLANK_ING: IngRow = { name: '', scientific_name: '', part_used: '', role: '', percent: '', material_id: null, supplier: '', grade: '' };
const BLANK_STEP: FormulaStep = { instruction: '', equipment: '', temperature: '', duration: '', check_point: '' };
type HeadForm = Omit<FormulaHead, 'batch_size'> & { batch_size: string };

function FormulaEditor({ stock, initial }: PageProps & { initial?: FullFormulation }) {
  const navigate = useNavigate();
  const [head, setHead] = useState<HeadForm>(() => initial
    ? { code: initial.code, title: initial.title, product_id: initial.product_id, category: initial.category, dosage_form: initial.dosage_form, purpose: initial.purpose, description: initial.description, batch_size: initial.batch_size == null ? '' : String(initial.batch_size), batch_unit: initial.batch_unit, storage: initial.storage, shelf_life: initial.shelf_life, notes: initial.notes, packaging: initial.packaging ?? '' }
    : { code: '', title: '', product_id: null, category: 'cosmetic', dosage_form: '', purpose: '', description: '', batch_size: '', batch_unit: 'kg', storage: '', shelf_life: '', notes: '', packaging: '' });
  const [ings, setIngs] = useState<IngRow[]>(() => initial?.formulation_ingredients.length
    ? initial.formulation_ingredients.map((i) => ({ name: i.name, scientific_name: i.scientific_name, part_used: i.part_used, role: i.role, percent: String(Number(i.percent)), material_id: i.material_id, supplier: i.supplier, grade: i.grade }))
    : [{ ...BLANK_ING }, { ...BLANK_ING }]);
  const [steps, setSteps] = useState<FormulaStep[]>(() => initial?.formulation_steps.length
    ? initial.formulation_steps.map(({ instruction, equipment, temperature, duration, check_point }) => ({ instruction, equipment, temperature, duration, check_point }))
    : [{ ...BLANK_STEP }]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // Suggest the next free code for a new formula.
  useEffect(() => {
    if (initial) return;
    loadFormulations().then((rows) => {
      const n = rows.map((r) => /^FRM-(\d+)$/.exec(r.code)?.[1]).filter(Boolean).map(Number);
      setHead((h) => (h.code ? h : { ...h, code: `FRM-${String((n.length ? Math.max(...n) : 0) + 1).padStart(3, '0')}` }));
    }).catch(() => undefined);
  }, [initial]);

  const products = (stock ?? []).filter((p) => p.kind === 'product');
  const materials = (stock ?? []).filter((p) => p.kind === 'material');
  const herbal = head.category === 'herbal';
  const set = (k: keyof HeadForm) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setHead({ ...head, [k]: e.target.value });
  const setIng = (i: number, k: keyof IngRow) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setIngs(ings.map((r, j) => (j === i ? { ...r, [k]: e.target.value || (k === 'material_id' ? null : '') } : r)));
  const setStep = (i: number, k: keyof FormulaStep) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setSteps(steps.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)));
  const move = <T,>(xs: T[], i: number, d: number) => { const ys = [...xs]; const [x] = ys.splice(i, 1); ys.splice(i + d, 0, x); return ys; };
  // Picking a stock material fills in the name if it's empty.
  const pickMaterial = (i: number) => (e: ChangeEvent<HTMLSelectElement>) => {
    const m = materials.find((x) => x.id === e.target.value);
    setIngs(ings.map((r, j) => (j === i ? { ...r, material_id: m?.id ?? null, name: r.name || m?.name || '' } : r)));
  };

  const used = ings.filter((r) => r.name.trim() || r.percent !== '');
  const total = sumPct(used);
  const size = Number(head.batch_size) || 0;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!head.code.trim() || !head.title.trim()) { setErr('Give the formula a code and a name.'); return; }
    const bad = used.findIndex((r) => !r.name.trim() || !(Number(r.percent) > 0) || Number(r.percent) > 100);
    if (bad >= 0) { setErr(`Ingredient ${ings.indexOf(used[bad]) + 1}: enter its name and a percentage between 0 and 100.`); return; }
    setBusy(true); setErr('');
    try {
      const id = await saveFormulation(initial?.id ?? null,
        { ...head, batch_size: head.batch_size === '' ? null : Number(head.batch_size) },
        used.map((r) => ({ ...r, name: r.name.trim(), percent: Number(r.percent) })),
        steps.filter((s) => s.instruction.trim()));
      navigate(`/formulas/${id}`);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  return (
    <form className="card sheet formula-edit" onSubmit={save}>
      <p><Link to={initial ? `/formulas/${initial.id}` : '/formulas'}>← {initial ? 'Back to the formula' : 'All formulas'}</Link></p>
      <h1>{initial ? `Edit ${label(initial)}` : 'New formula'}</h1>

      <div className="grid2">
        <label>Code<input value={head.code} onChange={set('code')} disabled={!!initial} placeholder="FRM-001" required /></label>
        <label>Name<input value={head.title} onChange={set('title')} placeholder="e.g. Herbal Hair Growth Oil" required /></label>
        <label>Category
          <select value={head.category} onChange={set('category')}>
            <option value="cosmetic">Cosmetic</option>
            <option value="herbal">Herbal medicine</option>
          </select>
        </label>
        <label>Dosage form<input list="dosage-forms" value={head.dosage_form} onChange={set('dosage_form')} placeholder="Oil, cream, balm, soap…" /></label>
        <label>Product it makes (optional)
          <select value={head.product_id ?? ''} onChange={set('product_id')}>
            <option value="">Not linked yet</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>Standard batch size (optional)
          <span className="with-unit">
            <input type="number" inputMode="decimal" min="0" step="any" value={head.batch_size} onChange={set('batch_size')} placeholder="20" />
            <select value={head.batch_unit} onChange={set('batch_unit')} aria-label="Batch unit"><option value="kg">kg</option><option value="L">litres</option></select>
          </span>
        </label>
        <label className="span2">What it is for<input value={head.purpose} onChange={set('purpose')} placeholder={herbal ? 'Traditional use, e.g. relief of joint pains' : 'e.g. nourishes the scalp and softens hair'} /></label>
        <label className="span2">Description (appearance, colour, odour)<textarea value={head.description} onChange={set('description')} placeholder="e.g. clear golden-brown oil with a mild herbal scent" /></label>
      </div>
      <datalist id="dosage-forms">{FORMS.map((x) => <option key={x} value={x} />)}</datalist>
      <p className="privacy">{herbal
        ? 'Herbal medicine: products that claim to treat or relieve a condition. NAFDAC asks for the scientific name and part used of each plant, a toxicity report and the HMTIST.'
        : 'Cosmetic: products that clean, beautify or care for skin and hair without claiming to treat a condition. If the label claims it treats something (e.g. hair loss), choose Herbal medicine.'}</p>
      <DosageGuidePanel form={head.dosage_form} steps={steps} onUse={(g, what) => {
        if (what === 'pack') setHead((h) => ({ ...h, packaging: h.packaging || g.packaging, storage: h.storage || g.storage, shelf_life: h.shelf_life || g.shelfLife }));
        if (what === 'steps') setSteps((cur) => [...cur.filter((x) => x.instruction.trim()), ...g.steps.map((t) => ({ ...BLANK_STEP, instruction: t }))]);
      }} />

      <h2>Ingredients</h2>
      <p className="muted small">Each ingredient as a percentage of the finished product by weight (% w/w). They must add up to exactly 100% before the formula can be signed.</p>
      <datalist id="ing-roles">{ROLES.map((x) => <option key={x} value={x} />)}</datalist>
      {ings.map((r, i) => (
        <div key={i} className="ing-row">
          <div className="row-head">
            <span className="ing-no">Ingredient {i + 1}</span>
            <span className="row-tools">
              {size > 0 && Number(r.percent) > 0 && <span className="muted small">{amount(Number(r.percent), size, head.batch_unit)}</span>}
              <button type="button" className="ghost small" disabled={i === 0} onClick={() => setIngs(move(ings, i, -1))} aria-label={`Move ingredient ${i + 1} up`}>↑</button>
              <button type="button" className="ghost small" disabled={i === ings.length - 1} onClick={() => setIngs(move(ings, i, 1))} aria-label={`Move ingredient ${i + 1} down`}>↓</button>
              {ings.length > 1 && <button type="button" className="ghost small" onClick={() => setIngs(ings.filter((_, j) => j !== i))} aria-label={`Remove ingredient ${i + 1}`}>✕</button>}
            </span>
          </div>
          <div className="row-fields">
          <label>Ingredient<input value={r.name} onChange={setIng(i, 'name')} placeholder="e.g. Castor oil" /></label>
          <label>{herbal ? 'Scientific name' : 'INCI name'}<input value={r.scientific_name} onChange={setIng(i, 'scientific_name')} placeholder={herbal ? 'Ricinus communis L.' : 'Ricinus Communis Seed Oil'} /></label>
          {herbal && <label>Part used<input value={r.part_used} onChange={setIng(i, 'part_used')} placeholder="Seed, leaf, root…" /></label>}
          <label>Function<input list="ing-roles" value={r.role} onChange={setIng(i, 'role')} placeholder="Base oil" /></label>
          <label>% w/w<input type="number" inputMode="decimal" min="0" max="100" step="any" value={r.percent} onChange={setIng(i, 'percent')} /></label>
          <label>Stock material<select value={r.material_id ?? ''} onChange={pickMaterial(i)}><option value="">—</option>{materials.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
          <label>Supplier<input value={r.supplier} onChange={setIng(i, 'supplier')} /></label>
          <label>Grade<input value={r.grade} onChange={setIng(i, 'grade')} placeholder="Cold-pressed, cosmetic…" /></label>
          </div>
        </div>
      ))}
      <div className="actions">
        <button type="button" className="ghost" onClick={() => setIngs([...ings, { ...BLANK_ING }])}>+ Add ingredient</button>
        <span className={isHundred(total) ? 'ok-tag' : 'alert-tag'}>Total {fmt(total)}%{isHundred(total) ? ' ✓' : ` · ${total < 100 ? `${fmt(100 - total)}% missing` : `${fmt(total - 100)}% too much`}`}</span>
      </div>

      <h2>Method of preparation</h2>
      <p className="muted small">Each step in order, as someone else would need to follow it.</p>
      {steps.map((s, i) => (
        <div key={i} className="step-row">
          <div className="row-head">
            <span className="ing-no">Step {i + 1}</span>
            <span className="row-tools">
              <button type="button" className="ghost small" disabled={i === 0} onClick={() => setSteps(move(steps, i, -1))} aria-label={`Move step ${i + 1} up`}>↑</button>
              <button type="button" className="ghost small" disabled={i === steps.length - 1} onClick={() => setSteps(move(steps, i, 1))} aria-label={`Move step ${i + 1} down`}>↓</button>
              {steps.length > 1 && <button type="button" className="ghost small" onClick={() => setSteps(steps.filter((_, j) => j !== i))} aria-label={`Remove step ${i + 1}`}>✕</button>}
            </span>
          </div>
          <div className="row-fields">
          <label className="span-all">Instruction<textarea value={s.instruction} onChange={setStep(i, 'instruction')} placeholder="e.g. Weigh the castor and coconut oils into the stainless steel pot and warm gently, stirring." /></label>
          <label>Equipment<input value={s.equipment} onChange={setStep(i, 'equipment')} placeholder="Steel pot, scale" /></label>
          <label>Temperature<input value={s.temperature} onChange={setStep(i, 'temperature')} placeholder="40–45°C" /></label>
          <label>Time<input value={s.duration} onChange={setStep(i, 'duration')} placeholder="15 min" /></label>
          <label>Check<input value={s.check_point} onChange={setStep(i, 'check_point')} placeholder="Clear, no lumps" /></label>
          </div>
        </div>
      ))}
      <div className="actions"><button type="button" className="ghost" onClick={() => setSteps([...steps, { ...BLANK_STEP }])}>+ Add step</button></div>

      <h2>Storage, packaging and other details</h2>
      <div className="grid2">
        <label>Storage conditions<input value={head.storage} onChange={set('storage')} placeholder="Store below 30°C, away from sunlight" /></label>
        <label>Shelf life<input value={head.shelf_life} onChange={set('shelf_life')} placeholder="24 months" /></label>
        <label className="span2">Packaging (final pack)<textarea value={head.packaging} onChange={set('packaging')} placeholder="e.g. 100 ml amber PET bottle, flip-top cap, shrink band; label with batch no., manufacture and expiry dates" /></label>
        <label className="span2">Notes<textarea value={head.notes} onChange={set('notes')} placeholder="Precautions, warnings, anything else" /></label>
      </div>

      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Saving…' : 'Save draft'}</button>
        <button type="button" className="ghost" disabled={busy} onClick={() => navigate(initial ? `/formulas/${initial.id}` : '/formulas')}>Cancel</button>
      </div>
    </form>
  );
}

// ── View, sign, version ──
function FormulaView({ id, notify }: PageProps & { id: string }) {
  const navigate = useNavigate();
  const [f, setF] = useState<FullFormulation | null>(null);
  const [err, setErr] = useState('');
  const [size, setSize] = useState('');
  const [signing, setSigning] = useState<SignRole | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => loadFormulation(id).then((x) => { setF(x); setSize((s) => s || (x.batch_size == null ? '' : String(x.batch_size))); }).catch((e) => setErr(friendlyError(e)));
  useEffect(() => { setF(null); setSize(''); load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err && !f) return <p className="error pad">{err} <Link to="/formulas">All formulas</Link></p>;
  if (!f) return <p className="muted pad">Loading formula…</p>;

  const total = sumPct(f.formulation_ingredients);
  const n = Number(size) || 0;
  const herbal = f.category === 'herbal';
  const signed = (r: SignRole) => f.formulation_signoffs.find((s) => s.role === r);
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true); setErr('');
    try { await fn(); notify(msg); await load(); } catch (e) { setErr(friendlyError(e)); }
    setBusy(false);
  };
  const newVersion = async () => {
    setBusy(true); setErr('');
    try { const nid = await newFormulationVersion(f.id); notify(`Version ${f.version + 1} started as a draft`); navigate(`/formulas/${nid}/edit`); }
    catch (e) { setErr(friendlyError(e)); setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm(`Delete draft ${label(f)}? This cannot be undone.`)) return;
    setBusy(true);
    try { await deleteFormulation(f.id); notify(`${label(f)} deleted`); navigate('/formulas'); }
    catch (e) { setErr(friendlyError(e)); setBusy(false); }
  };

  return (
    <>
      <p><Link to="/formulas">← All formulas</Link></p>
      <div className="head-row">
        <div>
          <h1>{f.title}</h1>
          <p className="muted">{label(f)} · {CATEGORY[f.category]}{f.dosage_form && ` · ${f.dosage_form}`}{f.products && <> · makes <Link to={`/product/${f.product_id}`}>{f.products.name}</Link></>} · <Status s={f.status} /></p>
        </div>
        <div className="actions">
          {f.status === 'draft' && <button onClick={() => navigate(`/formulas/${f.id}/edit`)}>Edit</button>}
          <button className="ghost" onClick={() => navigate(`/formulas/${f.id}/print`)}>Print formula sheet</button>
          <button className="ghost" onClick={() => navigate(`/batches/new?formula=${f.id}`)}>Issue batch record</button>
          {f.status !== 'draft' && <button className="ghost" disabled={busy} onClick={newVersion}>Make a new version</button>}
          {f.status === 'draft' && <button className="ghost danger" disabled={busy} onClick={remove}>Delete draft</button>}
        </div>
      </div>
      {f.status !== 'draft' && <p className="privacy">This version is {f.status === 'approved' ? 'approved and final' : 'signed, so its contents are locked'}. To change the formula, make a new version; this one stays as the record.</p>}
      {err && <p className="error">{err}</p>}
      {(f.purpose || f.description) && <section className="card">
        {f.purpose && <p><b>For:</b> {f.purpose}</p>}
        {f.description && <p className="clinical"><b>Description:</b> {f.description}</p>}
      </section>}

      <section className="card">
        <div className="head-row">
          <h2>Ingredients</h2>
          <label className="inline">Batch of
            <span className="with-unit"><input type="number" inputMode="decimal" min="0" step="any" value={size} onChange={(e) => setSize(e.target.value)} aria-label="Batch size" placeholder="20" /><span>{f.batch_unit}</span></span>
          </label>
        </div>
        <table className="stack">
          <thead><tr><th>#</th><th>Ingredient</th><th>{herbal ? 'Scientific name' : 'INCI name'}</th>{herbal && <th>Part used</th>}<th>Function</th><th className="r">% w/w</th>{n > 0 && <th className="r">For {fmt(n)} {f.batch_unit}</th>}</tr></thead>
          <tbody>
            {f.formulation_ingredients.map((i, k) => (
              <tr key={k}>
                <td data-l="#" className="no-phone">{k + 1}</td>
                <td data-l="Ingredient"><b>{i.name}</b>{(i.supplier || i.grade) && <div className="muted small">{[i.grade, i.supplier].filter(Boolean).join(' · ')}</div>}</td>
                <td data-l={herbal ? 'Scientific name' : 'INCI name'}><i>{i.scientific_name}</i></td>
                {herbal && <td data-l="Part used">{i.part_used}</td>}
                <td data-l="Function">{i.role}</td>
                <td data-l="% w/w" className="r">{fmt(Number(i.percent))}</td>
                {n > 0 && <td data-l={`For ${fmt(n)} ${f.batch_unit}`} className="r">{amount(Number(i.percent), n, f.batch_unit)}</td>}
              </tr>
            ))}
            <tr className="total"><td data-l="" className="no-phone" /><td data-l="">Total</td><td />{herbal && <td />}<td /><td data-l="Total" className={`r ${isHundred(total) ? '' : 'error'}`}><b>{fmt(total)}%</b></td>{n > 0 && <td data-l="" className="r"><b>{fmt(n)} {f.batch_unit}</b></td>}</tr>
          </tbody>
        </table>
        {!isHundred(total) && <p className="error small">The ingredients add up to {fmt(total)}%, not 100%. Edit the formula before it can be signed.</p>}
      </section>

      <section className="card">
        <h2>Method of preparation</h2>
        {f.formulation_steps.length === 0 ? <p className="muted">No steps yet. Edit the formula to add them.</p> : (
          <ol className="method">
            {f.formulation_steps.map((s, k) => (
              <li key={k}>
                <span className="clinical">{s.instruction}</span>
                {(s.equipment || s.temperature || s.duration || s.check_point) && <div className="muted small">{[s.equipment && `Equipment: ${s.equipment}`, s.temperature && `Temperature: ${s.temperature}`, s.duration && `Time: ${s.duration}`, s.check_point && `Check: ${s.check_point}`].filter(Boolean).join(' · ')}</div>}
              </li>
            ))}
          </ol>
        )}
        {(f.storage || f.shelf_life || f.notes || f.packaging) && <div className="facts">
          {f.packaging && <p className="clinical"><b>Packaging:</b> {f.packaging}</p>}
          {f.storage && <p><b>Storage:</b> {f.storage}</p>}
          {f.shelf_life && <p><b>Shelf life:</b> {f.shelf_life}</p>}
          {f.notes && <p className="clinical"><b>Notes:</b> {f.notes}</p>}
        </div>}
      </section>

      <section className="card">
        <h2>Sign-offs</h2>
        <p className="muted small">Record each person as they sign the printed sheet. The first signature locks this version; the approval makes it final. Until it’s approved, a signature entered by mistake can be removed.</p>
        <table className="stack">
          <thead><tr><th>Role</th><th>Name</th><th>Designation</th><th>Date</th><th /></tr></thead>
          <tbody>
            {SIGN_ROLES.map(([r, title]) => {
              const s = signed(r);
              return (
                <tr key={r}>
                  <td data-l="Role"><b>{title}</b></td>
                  <td data-l="Name">{s?.name ?? <span className="muted">Not signed</span>}</td>
                  <td data-l="Designation">{s?.designation}</td>
                  <td data-l="Date">{s ? day(s.signed_on) : ''}</td>
                  <td>
                    {!s && f.status !== 'approved' && <button className="link" onClick={() => setSigning(r)}>Record signature</button>}
                    {s && f.status !== 'approved' && <button className="link" disabled={busy} onClick={() => { if (window.confirm(`Remove ${s.name}'s signature?`)) act(() => unsignFormulation(f.id, r), 'Signature removed'); }}>Remove</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {signing && <SignForm role={signing} onCancel={() => setSigning(null)} onSign={(name, designation, date) => act(async () => { await signFormulation(f.id, signing, name, designation, date); setSigning(null); }, `${SIGN_ROLES.find(([r]) => r === signing)![1]} ${name} recorded`)} busy={busy} />}
      </section>
    </>
  );
}

function SignForm({ role, onSign, onCancel, busy }: { role: SignRole; onSign: (name: string, designation: string, date: string) => void; onCancel: () => void; busy: boolean }) {
  const [, title, hint] = SIGN_ROLES.find(([r]) => r === role)!;
  const [name, setName] = useState('');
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
      {role !== 'witnessed' && <p className="muted small">Recording a signature locks this version: its ingredients and method can no longer be edited.</p>}
      <div className="actions">
        <button disabled={busy}>Record signature</button>
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

// ── Printable formula sheet ──
function FormulaPrint({ f }: { f: FullFormulation }) {
  const [size, setSize] = useState(f.batch_size == null ? '' : String(f.batch_size));
  const n = Number(size) || 0;
  const herbal = f.category === 'herbal';
  const total = sumPct(f.formulation_ingredients);
  useEffect(() => {
    const before = document.title;
    document.title = `${COMPANY} formula ${label(f)} ${f.title}`;
    return () => { document.title = before; };
  }, [f]);

  return (
    <>
      <div className="no-print">
        <p><Link to={`/formulas/${f.id}`}>← Back to the formula</Link></p>
        <div className="actions">
          <label className="inline">Quantities for a batch of
            <span className="with-unit"><input type="number" inputMode="decimal" min="0" step="any" value={size} onChange={(e) => setSize(e.target.value)} aria-label="Batch size" /><span>{f.batch_unit}</span></span>
          </label>
          <button onClick={() => window.print()}>Print or save as PDF</button>
        </div>
        {f.status === 'draft' && <p className="privacy">This is a draft: it prints marked DRAFT. Sign it for a clean copy.</p>}
      </div>
      <article className={`doc${f.status === 'draft' ? ' draft' : ''}`}>
        <header className="doc-head">
          <img src={logo} alt="" />
          <div>
            <div className="doc-co">{COMPANY}</div>
            <h1>Product Formula &amp; Method of Preparation</h1>
          </div>
        </header>
        <table className="doc-meta">
          <tbody>
            <tr><th>Product</th><td colSpan={3}><b>{f.title}</b></td></tr>
            <tr><th>Formula no.</th><td>{f.code}</td><th>Version</th><td>{f.version}</td></tr>
            <tr><th>Category</th><td>{CATEGORY[f.category]}</td><th>Dosage form</th><td>{f.dosage_form || '—'}</td></tr>
            <tr><th>Batch size</th><td>{n > 0 ? `${fmt(n)} ${f.batch_unit}` : '—'}</td><th>Status</th><td>{STATUS[f.status]}</td></tr>
            {f.purpose && <tr><th>Intended use</th><td colSpan={3}>{f.purpose}</td></tr>}
            {f.description && <tr><th>Description</th><td colSpan={3}>{f.description}</td></tr>}
          </tbody>
        </table>

        <h2>1. Composition</h2>
        <table className="doc-table">
          <thead><tr><th>#</th><th>Ingredient</th><th>{herbal ? 'Scientific name' : 'INCI name'}</th>{herbal && <th>Part used</th>}<th>Function</th><th className="r">% w/w</th>{n > 0 && <th className="r">Qty / batch</th>}</tr></thead>
          <tbody>
            {f.formulation_ingredients.map((i, k) => (
              <tr key={k}>
                <td>{k + 1}</td><td>{i.name}{i.grade && <div className="small">{i.grade}</div>}</td><td><i>{i.scientific_name}</i></td>{herbal && <td>{i.part_used}</td>}<td>{i.role}</td>
                <td className="r">{fmt(Number(i.percent))}</td>{n > 0 && <td className="r">{amount(Number(i.percent), n, f.batch_unit)}</td>}
              </tr>
            ))}
            <tr className="total"><td /><td><b>Total</b></td><td />{herbal && <td />}<td /><td className="r"><b>{fmt(total)}</b></td>{n > 0 && <td className="r"><b>{fmt(n)} {f.batch_unit}</b></td>}</tr>
          </tbody>
        </table>

        <h2>2. Method of preparation</h2>
        <table className="doc-table">
          <thead><tr><th>Step</th><th>Instruction</th><th>Equipment</th><th>Temp.</th><th>Time</th><th>Check</th></tr></thead>
          <tbody>
            {f.formulation_steps.map((s, k) => (
              <tr key={k}><td>{k + 1}</td><td className="clinical">{s.instruction}</td><td>{s.equipment}</td><td>{s.temperature}</td><td>{s.duration}</td><td>{s.check_point}</td></tr>
            ))}
          </tbody>
        </table>

        {(f.storage || f.shelf_life || f.notes || f.packaging) && <>
          <h2>3. Packaging, storage and shelf life</h2>
          <table className="doc-meta"><tbody>
            {f.packaging && <tr><th>Packaging</th><td className="clinical">{f.packaging}</td></tr>}
            {f.storage && <tr><th>Storage</th><td>{f.storage}</td></tr>}
            {f.shelf_life && <tr><th>Shelf life</th><td>{f.shelf_life}</td></tr>}
            {f.notes && <tr><th>Notes</th><td className="clinical">{f.notes}</td></tr>}
          </tbody></table>
        </>}

        <h2>{f.storage || f.shelf_life || f.notes || f.packaging ? '4' : '3'}. Approval</h2>
        <table className="doc-table doc-sign">
          <thead><tr><th>Role</th><th>Name</th><th>Designation</th><th>Signature</th><th>Date</th></tr></thead>
          <tbody>
            {SIGN_ROLES.map(([r, title]) => {
              const s = f.formulation_signoffs.find((x) => x.role === r);
              return <tr key={r}><th>{title}</th><td>{s?.name}</td><td>{s?.designation}</td><td /><td>{s ? day(s.signed_on) : ''}</td></tr>;
            })}
          </tbody>
        </table>
        <p className="doc-foot">{COMPANY} · {f.code} version {f.version} · printed {day(today())}</p>
      </article>
    </>
  );
}


// ── Guide from the HMB 204 handout: what this dosage form needs and how it is packed ──
function DosageGuidePanel({ form, steps, onUse }: { form: string; steps: FormulaStep[]; onUse: (g: NonNullable<ReturnType<typeof guideFor>>, what: 'pack' | 'steps') => void }) {
  if (isInjection(form)) return (
    <p className="privacy error">Injections and drips (“infusions” in the handout) must be sterile and pyrogen-free and are made only in licensed sterile facilities. They are not a herbal product to make here; an herbal “infusion” (a tea) is a decoction or tea-bag product instead.</p>
  );
  const g = guideFor(form);
  if (!g) return form.trim() ? null : <p className="muted small">Choose a dosage form (decoction, powder, capsule, syrup, oil, cream, balm…) to see what it needs and how to pack it.</p>;
  const hasSteps = steps.some((s) => s.instruction.trim());
  return (
    <details className="card guide" open>
      <summary>Guide: {g.name}</summary>
      <p className="muted small">From the HMB 204 handout. Suggestions only: your formulator sets the amounts.</p>
      <h3>What it is made of</h3>
      <ul>{g.parts.map(([role, what]) => <li key={role}><b>{role}:</b> {what}</li>)}</ul>
      <h3>Final pack</h3>
      <p>{g.packaging}</p>
      <p className="small"><b>Storage:</b> {g.storage}<br /><b>Shelf life:</b> {g.shelfLife}</p>
      <h3>Watch out for</h3>
      <ul>{g.watch.map((w) => <li key={w}>{w}</li>)}</ul>
      <div className="actions">
        <button type="button" className="ghost small" onClick={() => onUse(g, 'pack')}>Use this packaging and storage</button>
        <button type="button" className="ghost small" onClick={() => onUse(g, 'steps')}>{hasSteps ? 'Add the standard method steps' : 'Use the standard method steps'}</button>
      </div>
    </details>
  );
}
