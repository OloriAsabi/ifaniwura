import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { parseCsv } from '../csv';
import { parseResponses, personKey, digits, type Parsed } from '../patientImport';
import { importPatients, importVisits, loadPatientLog, loadPatients } from '../data';
import { dateTime, friendlyError, num } from '../format';
import type { PageProps, Patient, PatientFields, PatientLogEntry } from '../types';
import { PatientForm, BLANK_PATIENT, PRIVACY } from './Patient';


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
    return (patients ?? []).filter((p) => !t || p.full_name.toLowerCase().includes(t) || (d.length >= 3 && digits(p.phone).includes(d)));
  }, [patients, q]);

  return (
    <>
      <div className="head-row">
        <h1>Patients</h1>
        <div className="actions">
          <button onClick={() => setMode(mode === 'new' ? '' : 'new')}>Register a patient</button>
          <button className="ghost" onClick={() => setMode(mode === 'import' ? '' : 'import')}>Import from Google Form</button>
          {isOwner && <button className="ghost" onClick={() => setMode(mode === 'log' ? '' : 'log')}>Access log</button>}
        </div>
      </div>
      <p className="privacy">{PRIVACY}</p>

      {mode === 'new' && (
        <PatientForm initial={{ ...BLANK_PATIENT, location_id: storeId || null }} onDone={(saved) => {
          setMode('');
          if (saved) { notify(`Registered ${saved.full_name}`); navigate(`/patients/${saved.id}`); }
        }} />
      )}
      {mode === 'import' && <Import existing={patients ?? []} storeId={storeId} onDone={async (msg) => { setMode(''); notify(msg); await load(); }} />}
      {mode === 'log' && <AccessLog />}

      {err && <p className="error">{err}</p>}
      <label>Find a patient<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or phone number" /></label>
      {!patients ? <p className="muted">Loading…</p>
        : shown.length === 0 ? <p className="muted pad">{patients.length ? 'No patient matches that search.' : 'No patients yet. Register one, or import the responses from your Google Form.'}</p>
        : (
          <ul className="list">
            {shown.map((p) => (
              <li key={p.id}>
                <Link className="row" to={`/patients/${p.id}`}>
                  <span className="row-main">
                    <span className="name">{p.full_name}</span>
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

function Import({ existing, storeId, onDone }: { existing: Patient[]; storeId: string; onDone: (msg: string) => Promise<void> }) {
  const [parsed, setParsed] = useState<Parsed[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const known = useMemo(() => new Map(existing.map((p) => [personKey(p.full_name, p.phone), p.id])), [existing]);

  const read = async (file: File) => {
    setErr(''); setParsed(null);
    const r = parseResponses(parseCsv(await file.text()), storeId);
    setParsed(r.parsed); setProblems(r.problems);
  };

  const people = parsed ? new Set(parsed.map((p) => p.key)) : new Set<string>();
  const newPeople = [...people].filter((k) => !known.has(k)).length;

  const run = async () => {
    if (!parsed) return;
    setBusy(true); setErr('');
    try {
      const ids = new Map(known);
      // One new patient per person, using their earliest response for the details.
      const firsts = new Map<string, PatientFields>();
      for (const p of parsed) if (!ids.has(p.key) && !firsts.has(p.key)) firsts.set(p.key, p.patient);
      const created = await importPatients([...firsts.values()]);
      for (const c of created) ids.set(personKey(c.full_name, c.phone), c.id);
      await importVisits(parsed.map((p) => ({ ...p.visit, patient_id: ids.get(p.key)!, source_ref: p.ref })));
      await onDone(`Imported ${num(parsed.length)} responses: ${num(created.length)} new patients. Responses imported before were skipped.`);
    } catch (e) { setErr(friendlyError(e)); setBusy(false); }
  };

  return (
    <div className="card">
      <h2>Import from the Google Form</h2>
      <ol className="small">
        <li>Open the form, then <b>Responses → View in Sheets</b>.</li>
        <li>In the sheet: <b>File → Download → Comma-separated values (.csv)</b>.</li>
        <li>Choose that file below. You can import the whole sheet again later: responses already imported are skipped.</li>
      </ol>
      <p className="muted small">Each response becomes a visit. Responses with the same name and phone number go to the same patient. Delete the downloaded file from your phone or computer afterwards.</p>
      <label className="file">Choose CSV file<input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); }} /></label>
      {problems.length > 0 && <ul className="error">{problems.slice(0, 10).map((p) => <li key={p}>{p}</li>)}</ul>}
      {parsed && (
        <>
          <p><b>{num(parsed.length)}</b> responses from <b>{num(people.size)}</b> people: {num(newPeople)} new patients, {num(people.size - newPeople)} already registered.</p>
          {err && <p className="error">{err}</p>}
          <button onClick={run} disabled={busy || !parsed.length}>{busy ? 'Importing…' : `Import ${num(parsed.length)} responses`}</button>
        </>
      )}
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
