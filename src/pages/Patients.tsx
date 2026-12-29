import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { csvHeadings, parseCsv } from '../csv';
import { detectForm, matchPatient, nextPatientNo, parseFeedback, parseFollowUps, parseResponses, personKey, digits, type Parsed, type ParsedFeedback, type ParsedTreatment } from '../patientImport';
import { importFeedback, importPatients, importTreatments, importVisits, loadPatientLog, loadPatients, loadUpcoming, updatePatientRefs } from '../data';
import { dateTime, friendlyError, num } from '../format';
import type { PageProps, Patient, PatientFields, PatientLogEntry, PatientTreatment } from '../types';
import { PatientForm, BLANK_PATIENT, PRIVACY } from './Patient';
import { REGISTRATION_FORM, registrationMessage } from '../clinic';


export default function Patients({ isOwner, notify, storeId }: PageProps) {
  const navigate = useNavigate();
  const [patients, setPatients] = useState<Patient[] | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [mode, setMode] = useState<'' | 'new' | 'import' | 'log'>('');

  const load = () => loadPatients().then(setPatients).catch((e) => setErr(friendlyError(e)));
  useEffect(() => { load(); }, []);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const d = digits(q);
    return (patients ?? []).filter((p) => !t || p.full_name.toLowerCase().includes(t) || (p.patient_no ?? '').toLowerCase().includes(t)
      || (d.length >= 3 && digits(p.phone).includes(d)));
  }, [patients, q]);

  return (
    <>
      <div className="head-row">
        <h1>Patients</h1>
        <div className="actions">
          <button onClick={() => setMode(mode === 'new' ? '' : 'new')}>Register a patient</button>
          <button className="ghost" onClick={() => setMode(mode === 'import' ? '' : 'import')}>Import from Google Forms</button>
          {isOwner && <button className="ghost" onClick={() => setMode(mode === 'log' ? '' : 'log')}>Access log</button>}
        </div>
      </div>
      <p className="privacy">{PRIVACY}</p>
      {REGISTRATION_FORM && <details className="card form-link">
        <summary>Patient filling in the form themselves?</summary>
        <p className="small">Staff can register patients here directly. If a patient prefers to fill in the Google Form on their own phone, send them the link, then import the responses under <b>Import from Google Forms</b>.</p>
        <div className="actions">
          <a className="button ghost" href={`https://wa.me/?text=${encodeURIComponent(registrationMessage())}`} target="_blank" rel="noreferrer noopener">Send registration form on WhatsApp</a>
          <button type="button" className="ghost" onClick={async () => { try { await navigator.clipboard.writeText(REGISTRATION_FORM); notify('Registration form link copied'); } catch { notify('Could not copy the link'); } }}>Copy form link</button>
        </div>
      </details>}

      {mode === 'new' && (
        <PatientForm initial={{ ...BLANK_PATIENT, patient_no: nextPatientNo(patients ?? []), location_id: storeId || null }} onDone={(saved) => {
          setMode('');
          if (saved) { notify(`Registered ${saved.full_name}. Now the health record.`); navigate(`/patients/${saved.id}?new=1`); }
        }} />
      )}
      {mode === 'import' && <Import existing={patients ?? []} storeId={storeId} onDone={async (msg) => { setMode(''); notify(msg); await load(); }} />}
      {mode === 'log' && <AccessLog />}

      {err && <p className="error">{err}</p>}
      <Upcoming />
      <label>Find a patient<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, patient ID or phone number" /></label>
      {!patients ? <p className="muted">Loading…</p>
        : shown.length === 0 ? <p className="muted pad">{patients.length ? 'No patient matches that search.' : 'No patients yet. Register one, or import the responses from your Google Form.'}</p>
        : (
          <ul className="list">
            {shown.map((p) => (
              <li key={p.id}>
                <Link className="row" to={`/patients/${p.id}`}>
                  <span className="row-main">
                    <span className="name">{p.patient_no ? <span className="muted">{p.patient_no} · </span> : null}{p.full_name}</span>
                    <span className="meta">{[p.age != null ? `${p.age} yrs` : '', p.gender, p.phone].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="meta">Registered {new Date(p.registered_on).toLocaleDateString()}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      {patients && patients.length > 0 && <p className="muted small">{num(patients.length)} patients</p>}
    </>
  );
}

type Loaded =
  | { kind: 'registration'; parsed: Parsed[] }
  | { kind: 'followup'; parsed: ParsedTreatment[] }
  | { kind: 'feedback'; parsed: ParsedFeedback[] };

function Import({ existing, storeId, onDone }: { existing: Patient[]; storeId: string; onDone: (msg: string) => Promise<void> }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const known = useMemo(() => new Map(existing.map((p) => [personKey(p.full_name, p.phone), p.id])), [existing]);

  const read = async (file: File) => {
    setErr(''); setLoaded(null);
    const text = await file.text();
    const rows = parseCsv(text);
    const kind = detectForm(csvHeadings(text));
    if (kind === 'registration') {
      const r = parseResponses(rows, storeId);
      setLoaded({ kind, parsed: r.parsed }); setProblems(r.problems);
    } else {
      const r = kind === 'followup' ? parseFollowUps(rows) : parseFeedback(rows);
      const unmatched = r.parsed.map((t) => matchPatient(t, existing).problem).filter((x): x is string => !!x);
      setLoaded(kind === 'followup' ? { kind, parsed: r.parsed as ParsedTreatment[] } : { kind, parsed: r.parsed as ParsedFeedback[] });
      setProblems([...r.problems, ...unmatched]);
    }
  };

  // A registration belongs to an existing patient with the same patient ID,
  // else the same name and phone.
  const existingFor = (p: Parsed) => (p.patient.patient_no && existing.find((e) => (e.patient_no ?? '').toUpperCase() === p.patient.patient_no))
    || existing.find((e) => e.id === known.get(p.key));

  const runRegistration = async (parsed: Parsed[]) => {
    const ids = new Map<string, string>(); // person key → patient id
    const firsts = new Map<string, PatientFields>();
    for (const p of parsed) {
      const e = existingFor(p);
      if (e) {
        ids.set(p.key, e.id);
        // Fill in an ID or feedback link the record doesn't have yet.
        const refs: { patient_no?: string; feedback_link?: string } = {};
        if (!e.patient_no && p.patient.patient_no) refs.patient_no = p.patient.patient_no;
        if (!e.feedback_link && p.patient.feedback_link) refs.feedback_link = p.patient.feedback_link;
        if (Object.keys(refs).length) await updatePatientRefs(e.id, refs);
      } else if (!firsts.has(p.key)) firsts.set(p.key, p.patient);
    }
    const created = await importPatients([...firsts.values()]);
    for (const c of created) ids.set(personKey(c.full_name, c.phone), c.id);
    await importVisits(parsed.map((p) => ({ ...p.visit, patient_id: ids.get(p.key)!, source_ref: p.ref })));
    return `Imported ${num(parsed.length)} registrations: ${num(created.length)} new patients. Responses imported before were skipped.`;
  };

  const runMatched = async <T extends { patientNo: string; name: string; phone: string; ref: string }>(parsed: T[], save: (rows: (T & { patient_id: string })[]) => Promise<unknown>, what: string) => {
    const rows: (T & { patient_id: string })[] = [];
    const ids = new Map<string, string>(); // patient id → patient ID to save
    for (const t of parsed) {
      const m = matchPatient(t, existing);
      if (!m.patient) continue;
      if (m.setNo) ids.set(m.patient.id, t.patientNo);
      rows.push({ ...t, patient_id: m.patient.id });
    }
    for (const [id, no] of ids) await updatePatientRefs(id, { patient_no: no });
    if (rows.length) await save(rows);
    const skipped = parsed.length - rows.length;
    return `Imported ${num(rows.length)} ${what}${skipped ? `; ${num(skipped)} skipped (see the reasons before importing)` : ''}. Records imported before were skipped.`;
  };

  const run = async () => {
    if (!loaded) return;
    setBusy(true); setErr('');
    try {
      await onDone(loaded.kind === 'registration' ? await runRegistration(loaded.parsed)
        : loaded.kind === 'followup' ? await runMatched(loaded.parsed, (rows) => importTreatments(rows.map((r) => ({ ...r.treatment, patient_id: r.patient_id, source_ref: r.ref }))), 'treatment and follow-up records')
        : await runMatched(loaded.parsed, (rows) => importFeedback(rows.map((r) => ({ ...r.feedback, patient_id: r.patient_id, source_ref: r.ref }))), 'client feedback responses'));
    } catch (e) { setErr(friendlyError(e)); setBusy(false); }
  };

  const people = loaded?.kind === 'registration' ? new Set(loaded.parsed.map((p) => p.key)) : new Set<string>();
  const newPeople = loaded?.kind === 'registration'
    ? new Set(loaded.parsed.filter((p) => !existingFor(p)).map((p) => p.key)).size : 0;
  const matched = loaded && loaded.kind !== 'registration'
    ? (loaded.parsed as { patientNo: string; name: string; phone: string }[]).filter((t) => matchPatient(t, existing).patient).length : 0;

  return (
    <div className="card">
      <h2>Import from Google Forms</h2>
      <p>Works with the <b>Patient Registration &amp; Health Record</b>, <b>Treatment &amp; Follow-up Record</b> and <b>Client Feedback</b> forms, and with the tabs of the combined <b>Herbal Clinic Records</b> sheet. Import registrations first, so the others can find their patient.</p>
      <ol className="small">
        <li>Open the form, then <b>Responses → View in Sheets</b>.</li>
        <li>In the sheet, open the tab you want, then <b>File → Download → Comma-separated values (.csv)</b>. Each tab downloads separately.</li>
        <li>Choose that file below. You can import the whole sheet again later: responses already imported are skipped.</li>
      </ol>
      <p className="muted small">Delete the downloaded file from your phone or computer afterwards.</p>
      <label className="file">Choose CSV file<input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); }} /></label>
      {problems.length > 0 && <ul className="error">{problems.slice(0, 10).map((p) => <li key={p}>{p}</li>)}{problems.length > 10 && <li>…and {problems.length - 10} more</li>}</ul>}
      {loaded?.kind === 'registration' && (
        <p><b>Registration form:</b> {num(loaded.parsed.length)} responses from {num(people.size)} people: {num(newPeople)} new patients, {num(people.size - newPeople)} already registered.</p>
      )}
      {loaded && loaded.kind !== 'registration' && (
        <p><b>{loaded.kind === 'followup' ? 'Treatment & follow-up form' : 'Client feedback form'}:</b> {num(loaded.parsed.length)} responses, {num(matched)} matched to a registered patient.</p>
      )}
      {loaded && loaded.parsed.length === 0 && problems.length === 0 && <p className="muted">This file has no responses yet.</p>}
      {loaded && <>
        {err && <p className="error">{err}</p>}
        <button onClick={run} disabled={busy || !loaded.parsed.length || (loaded.kind !== 'registration' && !matched)}>
          {busy ? 'Importing…' : `Import ${num(loaded.kind !== 'registration' ? matched : loaded.parsed.length)} records`}
        </button>
      </>}
    </div>
  );
}

function Upcoming() {
  const [rows, setRows] = useState<PatientTreatment[] | null>(null);
  useEffect(() => { loadUpcoming().then(setRows).catch(() => setRows([])); }, []);
  if (!rows?.length) return null;
  const today = new Date().toLocaleDateString('en-CA');
  return (
    <div className="card">
      <h2>Upcoming follow-ups</h2>
      <ul className="list">
        {rows.map((t) => (
          <li key={t.id}>
            <Link className="row" to={`/patients/${t.patient_id}`}>
              <span className="row-main">
                <span className="name">{t.patients?.patient_no ? `${t.patients.patient_no} · ` : ''}{t.patients?.full_name}</span>
                {t.next_step && <span className="meta">{t.next_step}</span>}
              </span>
              <span className={t.next_appointment === today ? 'alert-tag' : 'meta'}>{t.next_appointment === today ? 'Today' : new Date(t.next_appointment!).toLocaleDateString()}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AccessLog() {
  const [log, setLog] = useState<PatientLogEntry[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { loadPatientLog(200).then(setLog).catch((e) => setErr(friendlyError(e))); }, []);
  return (
    <div className="card">
      <h2>Access log</h2>
      <p className="muted small">Who opened, added or changed a patient record. Nobody can edit this list.</p>
      {err && <p className="error">{err}</p>}
      {!log ? <p className="muted">Loading…</p> : log.length === 0 ? <p className="muted">Nothing yet.</p> : (
        <div className="scroll">
          <table className="stack">
            <thead><tr><th>When</th><th>Who</th><th>Did</th><th>Patient</th></tr></thead>
            <tbody>
              {log.map((l) => (
                <tr key={l.id}>
                  <td data-l="When">{dateTime(l.at)}</td>
                  <td data-l="Who">{l.profiles?.full_name || '—'}</td>
                  <td data-l="Did">{l.action}</td>
                  <td data-l="Patient">{l.patient_id ? <Link to={`/patients/${l.patient_id}`}>{l.patient_name}</Link> : l.patient_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
