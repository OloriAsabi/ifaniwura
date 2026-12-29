import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { deleteFeedback, deletePatient, deletePatientFile, deleteTreatment, deleteVisit, patientFileUrl, uploadPatientFile, loadPatient, logPatientView, savePatient, saveTreatment, saveVisit } from '../data';
import { dateTime, friendlyError } from '../format';
import { feedbackLink, waNumber, whatsappFeedback } from '../clinic';
import type { PageProps, Patient as PatientRow, PatientFeedback, PatientFields, PatientFile, PatientTreatment, PatientVisit, TreatmentFields, VisitFields } from '../types';

export const PRIVACY = 'Patient records are private health information. Open them only to care for the patient, and do not copy, photograph or share them. Every record you open or change is logged.';

const today = () => new Date().toLocaleDateString('en-CA');
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString() : '—');

export const BLANK_PATIENT: PatientFields = {
  patient_no: null, feedback_link: '', full_name: '', age: null, gender: '', phone: '', address: '', occupation: '', next_of_kin: '',
  genotype: '', blood_group: '', allergies: '', previous_surgeries: '', family_history: '', hereditary_conditions: '',
  consent: false, registered_on: today(), location_id: null,
};
const BLANK_TREATMENT: TreatmentFields = {
  visit_date: today(), visit_type: '', remedies: '', remedy_form: '', dosage: '', frequency: '', duration: '', batch_numbers: '',
  quantity_given: '', instructions: '', practitioner: '', days_since_start: null, overall_response: '', severity: null,
  took_as_directed: '', side_effects: null, side_effects_notes: '', client_feedback: '', next_step: '', next_appointment: null,
};
const VISIT_TYPES = ['First treatment', 'Follow-up', 'Review', 'Refill'];
const RESPONSES = ['Much better', 'Better', 'No change', 'Worse', 'Much worse'];
const ADHERENCE = ['Yes, fully', 'Mostly', 'Partly', 'No'];
const FREQUENCIES = ['Once daily', 'Twice daily', 'Three times daily', 'As needed'];
const FORMS = ['Decoction (boiled)', 'Infusion (tea)', 'Powder', 'Capsule', 'Tincture', 'Ointment / cream', 'Oil', 'Soap'];

const BLANK_VISIT: VisitFields = {
  visit_date: today(), weight_kg: '', symptoms: '', symptom_duration: '', diagnosis: '', medications: '', pregnant: '',
  blood_pressure: '', temperature: '', blood_sugar: '', lab_done: null, lab_tests: '', lab_results: '', lab_date: null, lab_name: '', notes: '',
};

export default function Patient({ isOwner, notify }: PageProps) {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [patient, setPatient] = useState<PatientRow | null | undefined>(undefined);
  const [visits, setVisits] = useState<PatientVisit[]>([]);
  const [treatments, setTreatments] = useState<PatientTreatment[]>([]);
  const [feedback, setFeedback] = useState<PatientFeedback[]>([]);
  const [files, setFiles] = useState<PatientFile[]>([]);
  const [params, setParams] = useSearchParams();
  const [treatmentEdit, setTreatmentEdit] = useState<PatientTreatment | null>(null);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState<'' | 'details' | 'visit' | 'treatment'>('');
  const [visitEdit, setVisitEdit] = useState<PatientVisit | null>(null);
  const logged = useRef('');

  const load = async () => {
    try { const r = await loadPatient(id); setPatient(r.patient); setVisits(r.visits); setTreatments(r.treatments); setFeedback(r.feedback); setFiles(r.files); }
    catch (e) { setErr(friendlyError(e)); setPatient(null); }
  };
  useEffect(() => {
    setPatient(undefined); load();
    // Opening a record goes in the access log, once per visit to the page.
    if (logged.current !== id) { logged.current = id; logPatientView(id).catch(() => {}); }
    // Just registered: go straight on to the health record, as on the paper form.
    if (params.get('new')) { setVisitEdit(null); setEditing('visit'); setParams({}, { replace: true }); }
  }, [id]);

  if (patient === undefined) return <p className="muted">Loading…</p>;
  if (!patient) return <><p><Link to="/patients">← All patients</Link></p><p className="error">{err || 'This patient record was not found.'}</p></>;

  const remove = async () => {
    if (!window.confirm(`Delete ${patient.full_name} and all their visits for good? This cannot be undone.`)) return;
    try { await deletePatient(patient.id); notify(`Deleted ${patient.full_name}'s record`); navigate('/patients'); }
    catch (e) { setErr(friendlyError(e)); }
  };
  const removeFeedback = async (f: PatientFeedback) => {
    if (!window.confirm(`Delete the feedback of ${day(f.submitted_on)}? This cannot be undone.`)) return;
    try { await deleteFeedback(f.id); notify('Feedback deleted'); await load(); }
    catch (e) { setErr(friendlyError(e)); }
  };
  const removeTreatment = async (t: PatientTreatment) => {
    if (!window.confirm(`Delete the treatment record of ${day(t.visit_date)}? This cannot be undone.`)) return;
    try { await deleteTreatment(t.id); notify('Treatment record deleted'); await load(); }
    catch (e) { setErr(friendlyError(e)); }
  };
  const removeVisit = async (v: PatientVisit) => {
    if (!window.confirm(`Delete the visit of ${day(v.visit_date)}? This cannot be undone.`)) return;
    try { await deleteVisit(v.id); notify('Visit deleted'); await load(); }
    catch (e) { setErr(friendlyError(e)); }
  };
  const alerts = [patient.allergies && !/^(none|no|nil|n\/a)$/i.test(patient.allergies) ? `Allergies: ${patient.allergies}` : ''].filter(Boolean);

  return (
    <>
      <p><Link to="/patients">← All patients</Link></p>
      <p className="privacy">{PRIVACY}</p>
      {err && <p className="error">{err}</p>}

      {editing === 'details' ? (
        <PatientForm id={patient.id} initial={patient} onDone={async (saved) => { setEditing(''); if (saved) { notify('Saved'); await load(); } }} />
      ) : (
        <section className="card">
          <div className="head-row">
            <h1>{patient.full_name}{patient.patient_no ? <span className="muted"> · {patient.patient_no}</span> : null}</h1>
            <div className="actions tight">
              <button className="ghost small" onClick={() => setEditing('details')}>Edit details</button>
              {isOwner && <button className="ghost small" onClick={remove}>Delete</button>}
            </div>
          </div>
          <p className="meta">{[patient.age != null ? `${patient.age} years` : '', patient.gender, patient.occupation].filter(Boolean).join(' · ')}</p>
          {alerts.map((a) => <p key={a}><span className="alert-tag">{a}</span></p>)}
          <dl className="facts">
            <Fact label="Phone">{patient.phone}</Fact>
            <Fact label="Address">{patient.address}</Fact>
            <Fact label="Next of kin">{patient.next_of_kin}</Fact>
            <Fact label="Genotype">{patient.genotype}</Fact>
            <Fact label="Blood group">{patient.blood_group}</Fact>
            <Fact label="Allergies">{patient.allergies}</Fact>
            <Fact label="Previous operations">{patient.previous_surgeries}</Fact>
            <Fact label="Family history">{patient.family_history}</Fact>
            <Fact label="Hereditary conditions">{patient.hereditary_conditions}</Fact>
            <Fact label="Registered">{day(patient.registered_on)}</Fact>
            <Fact label="Consent">{patient.consent ? 'Given' : 'Not recorded'}</Fact>
          </dl>
          <FeedbackLink patient={patient} notify={notify} />
        </section>
      )}

      <div className="head-row">
        <h2>Treatments &amp; follow-ups</h2>
        {editing !== 'treatment' && <button onClick={() => { setTreatmentEdit(null); setEditing('treatment'); }}>Record treatment</button>}
      </div>
      {editing === 'treatment' && (
        <TreatmentForm patientId={patient.id} treatment={treatmentEdit} onDone={async (msg) => { setEditing(''); setTreatmentEdit(null); if (msg) { notify(msg); await load(); } }} />
      )}
      {treatments.length === 0 ? <p className="muted">No treatment recorded yet.</p> : treatments.map((t) => (
        <article key={t.id} className="card visit">
          <div className="head-row">
            <h3>{day(t.visit_date)}{t.visit_type ? ` · ${t.visit_type}` : ''}{t.overall_response ? ` · ${t.overall_response}` : ''}</h3>
            <div className="actions tight">
              <button className="ghost small" onClick={() => { setTreatmentEdit(t); setEditing('treatment'); }}>Edit</button>
              {isOwner && <button className="ghost small" onClick={() => removeTreatment(t)}>Delete</button>}
            </div>
          </div>
          {t.side_effects && <p><span className="alert-tag">Side effects{t.side_effects_notes ? `: ${t.side_effects_notes}` : ''}</span></p>}
          <dl className="facts">
            <Fact label="Remedies given" wide>{t.remedies}</Fact>
            <Fact label="Form">{t.remedy_form}</Fact>
            <Fact label="Dosage">{t.dosage}</Fact>
            <Fact label="Frequency">{t.frequency}</Fact>
            <Fact label="Duration">{t.duration}</Fact>
            <Fact label="Batch number(s)">{t.batch_numbers}</Fact>
            <Fact label="Quantity given" wide>{t.quantity_given}</Fact>
            <Fact label="Instructions" wide>{t.instructions}</Fact>
            <Fact label="Practitioner">{t.practitioner}</Fact>
            <Fact label="Days since start">{t.days_since_start ?? ''}</Fact>
            <Fact label="Symptom severity (0–10)">{t.severity ?? ''}</Fact>
            <Fact label="Took remedy as directed">{t.took_as_directed}</Fact>
            <Fact label="Side effects">{t.side_effects == null ? '' : t.side_effects ? 'Yes' : 'No'}</Fact>
            <Fact label="Client's feedback" wide>{t.client_feedback}</Fact>
            <Fact label="Next step" wide>{t.next_step}</Fact>
            <Fact label="Next appointment">{t.next_appointment ? day(t.next_appointment) : ''}</Fact>
          </dl>
          <p className="muted small">Recorded {dateTime(t.created_at)}{t.profiles?.full_name ? ` by ${t.profiles.full_name}` : ''}{t.source_ref ? ' · from the Google Form' : ''}</p>
        </article>
      ))}

      <h2>Client feedback</h2>
      {feedback.length === 0 ? <p className="muted">No feedback from this client yet.{' Send them the feedback form with the button above.'}</p> : feedback.map((f) => (
        <article key={f.id} className="card visit">
          <div className="head-row">
            <h3>{day(f.submitted_on)}{f.satisfaction ? ` · ${f.satisfaction}` : ''}</h3>
            {isOwner && <div className="actions tight"><button className="ghost small" onClick={() => removeFeedback(f)}>Delete</button></div>}
          </div>
          {/^y/i.test(f.wants_call) && <p><span className="alert-tag">Asked for a call from the clinic</span></p>}
          {f.side_effects_notes && <p><span className="alert-tag">Side effect reported</span></p>}
          <dl className="facts">
            <Fact label="Product(s) used" wide>{f.products_used}</Fact>
            <Fact label="Started">{f.started_using}</Fact>
            <Fact label="Still using">{f.still_using}</Fact>
            <Fact label="Why they stopped" wide>{f.stopped_why}</Fact>
            <Fact label="Took it as told">{f.took_as_told}</Fact>
            <Fact label="Feels now">{f.feel_now}</Fact>
            <Fact label="Symptoms before">{f.severity_before}</Fact>
            <Fact label="Symptoms now">{f.severity_now}</Fact>
            <Fact label="What improved, what didn't" wide>{f.symptom_changes}</Fact>
            <Fact label="Noticed after using" wide>{f.noticed_effects}</Fact>
            <Fact label="Side effects" wide>{f.side_effects_notes}</Fact>
            <Fact label="Other medicine at the same time">{f.other_medicine}</Fact>
            <Fact label="Which medicines" wide>{f.other_medicines}</Fact>
            <Fact label="Ease of use">{f.ease_of_use}</Fact>
            <Fact label="Satisfaction">{f.satisfaction}</Fact>
            <Fact label="Would recommend">{f.would_recommend}</Fact>
            <Fact label="Wants a call">{f.wants_call}</Fact>
            <Fact label="Comments or questions" wide>{f.comments}</Fact>
          </dl>
        </article>
      ))}

      <div className="head-row">
        <h2>Visits</h2>
        {editing !== 'visit' && <button onClick={() => { setVisitEdit(null); setEditing('visit'); }}>Add a visit</button>}
      </div>
      {editing === 'visit' && (
        <VisitForm patientId={patient.id} visit={visitEdit} first={visits.length === 0} onDone={async (msg) => { setEditing(''); setVisitEdit(null); if (msg) { notify(msg); await load(); } }} />
      )}
      {visits.length === 0 ? <p className="muted">No visits recorded yet.</p> : visits.map((v) => (
        <article key={v.id} className="card visit">
          <div className="head-row">
            <h3>{day(v.visit_date)}{v.diagnosis ? ` · ${v.diagnosis}` : ''}</h3>
            <div className="actions tight">
              <button className="ghost small" onClick={() => { setVisitEdit(v); setEditing('visit'); }}>Edit</button>
              {isOwner && <button className="ghost small" onClick={() => removeVisit(v)}>Delete</button>}
            </div>
          </div>
          <dl className="facts">
            <Fact label="Signs and symptoms" wide>{v.symptoms}</Fact>
            <Fact label="For how long">{v.symptom_duration}</Fact>
            <Fact label="Diagnosis">{v.diagnosis}</Fact>
            <Fact label="Medications" wide>{v.medications}</Fact>
            <Fact label="Weight (kg)">{v.weight_kg}</Fact>
            <Fact label="Blood pressure">{v.blood_pressure}</Fact>
            <Fact label="Temperature">{v.temperature}</Fact>
            <Fact label="Blood sugar">{v.blood_sugar}</Fact>
            <Fact label="Pregnant or breastfeeding">{v.pregnant}</Fact>
            <Fact label="Lab test done">{v.lab_done == null ? '' : v.lab_done ? 'Yes' : 'No'}</Fact>
            <Fact label="Lab tests">{v.lab_tests}</Fact>
            <Fact label="Lab results" wide>{v.lab_results}</Fact>
            <Fact label="Lab date">{v.lab_date ? day(v.lab_date) : ''}</Fact>
            <Fact label="Laboratory">{v.lab_name}</Fact>
            <Fact label="Notes" wide>{v.notes}</Fact>
          </dl>
          <VisitFiles patientId={patient.id} visitId={v.id} files={files.filter((f) => f.visit_id === v.id)} isOwner={isOwner} notify={notify} onChange={load} />
          <p className="muted small">Recorded {dateTime(v.created_at)}{v.profiles?.full_name ? ` by ${v.profiles.full_name}` : ''}{v.source_ref ? ' · from the Google Form' : ''}</p>
        </article>
      ))}
    </>
  );
}

// Empty answers are left out, so a record shows only what was filled in.
function Fact({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  if (children == null || children === '') return null;
  return <div className={wide ? 'span2' : ''}><dt>{label}</dt><dd className="clinical">{typeof children === 'string' ? <Linked text={children} /> : children}</dd></div>;
}

// Web addresses (such as lab results uploaded through the form) open in a new tab.
function Linked({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/\S+)/g);
  return <>{parts.map((p, i) => (i % 2 ? <a key={i} href={p} target="_blank" rel="noreferrer noopener">{/drive\.google|docs\.google/.test(p) ? 'Open file' : p}</a> : p))}</>;
}

// Send the client their feedback form on WhatsApp, or copy the link.
function FeedbackLink({ patient, notify }: { patient: PatientRow; notify: (m: string) => void }) {
  const known = !!waNumber(patient.phone);
  const copy = async () => {
    try { await navigator.clipboard.writeText(feedbackLink(patient)); notify('Feedback link copied'); }
    catch { notify('Could not copy the link'); }
  };
  if (!feedbackLink(patient)) return null;
  return (
    <div className="actions">
      <a className="button" href={whatsappFeedback(patient)} target="_blank" rel="noreferrer noopener">Send feedback form on WhatsApp</a>
      <button type="button" className="ghost" onClick={copy}>Copy feedback link</button>
      {!known && <span className="muted small">No WhatsApp number saved: WhatsApp will ask who to send it to.</span>}
    </div>
  );
}

type Setter<T> = (k: keyof T) => (e: { target: { value: string } }) => void;

export function PatientForm({ id, initial, onDone }: { id?: string; initial: PatientFields; onDone: (saved?: PatientRow) => void }) {
  const [f, setF] = useState<PatientFields>({ ...BLANK_PATIENT, ...initial });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set: Setter<PatientFields> = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.full_name.trim()) { setErr('Enter the patient’s full name.'); return; }
    const age = f.age === null || String(f.age).trim() === '' ? null : Number(f.age);
    if (age !== null && !(Number.isInteger(age) && age >= 0 && age <= 130)) { setErr('Age must be a whole number of years.'); return; }
    setBusy(true); setErr('');
    const patient_no = (f.patient_no ?? '').trim().toUpperCase() || null;
    const { full_name, age: _a, gender, phone, address, occupation, next_of_kin, genotype, blood_group, allergies, previous_surgeries, family_history, hereditary_conditions, consent, registered_on, location_id } = f;
    try {
      const saved = await savePatient({
        patient_no, feedback_link: f.feedback_link ?? '', full_name: full_name.trim(), age, gender: gender.trim(), phone: phone.trim(), address: address.trim(), occupation: occupation.trim(),
        next_of_kin: next_of_kin.trim(), genotype: genotype.trim(), blood_group: blood_group.trim(), allergies: allergies.trim(),
        previous_surgeries: previous_surgeries.trim(), family_history: family_history.trim(), hereditary_conditions: hereditary_conditions.trim(),
        consent, registered_on: registered_on || today(), location_id,
      }, id);
      onDone(saved);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  return (
    <form className="card sheet" onSubmit={save}>
      <h2>{id ? 'Edit patient details' : 'Register a patient'}</h2>
      <p className="muted small">Only the full name is required. Fill in what you know; you can add the rest later.{id ? '' : ' Symptoms, vital signs, lab tests and results come next, on the first visit.'}</p>
      <label className="check"><input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} /> The patient consents to the clinic collecting and storing their health information for treatment purposes.</label>
      <div className="grid2">
        <label>Full name<input value={f.full_name} onChange={set('full_name')} required autoFocus={!id} /></label>
        <label>Patient ID<input value={f.patient_no ?? ''} onChange={set('patient_no')} placeholder="HC-0001" /></label>
        <label>Date of registration<input type="date" value={f.registered_on} onChange={set('registered_on')} /></label>
        <label>Age (years)<input type="number" inputMode="numeric" min="0" max="130" value={f.age ?? ''} onChange={(e) => setF({ ...f, age: e.target.value === '' ? null : Number(e.target.value) })} /></label>
        <label>Gender
          <select value={f.gender} onChange={set('gender')}>
            <option value="">—</option><option>Female</option><option>Male</option>
            {f.gender && !['Female', 'Male'].includes(f.gender) && <option>{f.gender}</option>}
          </select>
        </label>
        <label>Phone number<input type="tel" value={f.phone} onChange={set('phone')} /></label>
        <label>Occupation<input value={f.occupation} onChange={set('occupation')} /></label>
        <label className="span2">Home address<input value={f.address} onChange={set('address')} /></label>
        <label className="span2">Next of kin: name and phone<input value={f.next_of_kin} onChange={set('next_of_kin')} /></label>
        <label>Genotype<input list="genotypes" value={f.genotype} onChange={set('genotype')} placeholder="AA, AS, SS…" /></label>
        <label>Blood group<input list="blood-groups" value={f.blood_group} onChange={set('blood_group')} placeholder="O+, A+…" /></label>
        <label className="span2">Allergies<textarea value={f.allergies} onChange={set('allergies')} placeholder="None known" /></label>
        <label className="span2">Previous operations / surgeries<textarea value={f.previous_surgeries} onChange={set('previous_surgeries')} /></label>
        <label>Family history<textarea value={f.family_history} onChange={set('family_history')} /></label>
        <label>Hereditary conditions<textarea value={f.hereditary_conditions} onChange={set('hereditary_conditions')} /></label>
      </div>
      <datalist id="genotypes">{['AA', 'AS', 'AC', 'SS', 'SC', 'Unknown'].map((g) => <option key={g} value={g} />)}</datalist>
      <datalist id="blood-groups">{['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'Unknown'].map((g) => <option key={g} value={g} />)}</datalist>
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Saving…' : id ? 'Save' : 'Register patient'}</button>
        <button type="button" className="ghost" onClick={() => onDone()}>Cancel</button>
      </div>
    </form>
  );
}

function VisitForm({ patientId, visit, first, onDone }: { patientId: string; visit: PatientVisit | null; first?: boolean; onDone: (msg?: string) => void }) {
  const [attach, setAttach] = useState<File[]>([]);
  const [f, setF] = useState<VisitFields>(() => {
    if (!visit) return { ...BLANK_VISIT, visit_date: today() };
    const { id: _i, patient_id: _p, created_at: _c, profiles: _pr, source_ref: _s, ...fields } = visit;
    return { ...BLANK_VISIT, ...fields };
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set: Setter<VisitFields> = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    const clean = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])) as VisitFields;
    try {
      const saved = await saveVisit(patientId, { ...clean, visit_date: clean.visit_date || today(), lab_date: clean.lab_date || null }, visit?.id);
      for (const file of attach) await uploadPatientFile(patientId, saved.id, file);
      onDone(`${visit ? 'Visit updated' : 'Visit added'}${attach.length ? ` with ${attach.length} file${attach.length > 1 ? 's' : ''}` : ''}`);
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  return (
    <form className="card sheet" onSubmit={save}>
      <h2>{visit ? 'Edit visit' : first ? 'Health record (first visit)' : 'New visit'}</h2>
      <p className="muted small">Every field here is optional.</p>
      <div className="grid2">
        <label>Date<input type="date" value={f.visit_date} onChange={set('visit_date')} /></label>
        <label>Weight (kg)<input inputMode="decimal" value={f.weight_kg} onChange={set('weight_kg')} /></label>
        <label className="span2">Signs and symptoms (presenting complaint)<textarea value={f.symptoms} onChange={set('symptoms')} autoFocus={!visit} /></label>
        <label>Duration of symptoms<input value={f.symptom_duration} onChange={set('symptom_duration')} placeholder="3 days, 2 weeks…" /></label>
        <label>Diagnosis<input value={f.diagnosis} onChange={set('diagnosis')} /></label>
        <label className="span2">Current medications (including hospital drugs)<textarea value={f.medications} onChange={set('medications')} /></label>
        <label>Blood pressure (mmHg)<input value={f.blood_pressure} onChange={set('blood_pressure')} placeholder="120/80" /></label>
        <label>Temperature (°C)<input value={f.temperature} onChange={set('temperature')} placeholder="36.8" /></label>
        <label>Blood sugar (mg/dL or mmol/L)<input value={f.blood_sugar} onChange={set('blood_sugar')} /></label>
        <label>Pregnant or breastfeeding?
          <select value={f.pregnant} onChange={set('pregnant')}>
            <option value="">—</option>
            {['No', 'Pregnant', 'Breastfeeding', 'Not applicable'].map((o) => <option key={o}>{o}</option>)}
            {f.pregnant && !['No', 'Pregnant', 'Breastfeeding', 'Not applicable'].includes(f.pregnant) && <option>{f.pregnant}</option>}
          </select>
        </label>
        <label>Has a lab test been done?
          <select value={f.lab_done == null ? '' : f.lab_done ? 'yes' : 'no'} onChange={(e) => setF({ ...f, lab_done: e.target.value === '' ? null : e.target.value === 'yes' })}>
            <option value="">—</option><option value="yes">Yes</option><option value="no">No</option>
          </select>
        </label>
        {f.lab_done && <>
          <label>Lab test(s) done<input value={f.lab_tests} onChange={set('lab_tests')} /></label>
          <label>Date of lab test<input type="date" value={f.lab_date ?? ''} onChange={set('lab_date')} /></label>
          <label>Laboratory name<input value={f.lab_name} onChange={set('lab_name')} /></label>
          <label className="span2">Lab test results<textarea value={f.lab_results} onChange={set('lab_results')} /></label>
        </>}
        <label className="span2">Additional notes<textarea value={f.notes} onChange={set('notes')} /></label>
        <div className="span2">
          <label className="file">Attach lab results or images
            <input type="file" multiple accept="image/*,application/pdf" onChange={(e) => { const picked = [...(e.target.files ?? [])]; e.target.value = ''; setAttach([...attach, ...picked]); }} />
          </label>
          {attach.length > 0 && (
            <ul className="chips files-picked">{attach.map((a, i) => (
              <li key={i}>{a.name} <button type="button" className="link" aria-label={`Remove ${a.name}`} onClick={() => setAttach(attach.filter((_, j) => j !== i))}>✕</button></li>
            ))}</ul>
          )}
          <p className="muted small">Photos or PDFs, up to 10 MB each. Kept private: only you and staff allowed to see patients can open them.</p>
        </div>
      </div>
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Saving…' : visit ? 'Save' : 'Add visit'}</button>
        <button type="button" className="ghost" onClick={() => onDone()}>Cancel</button>
      </div>
    </form>
  );
}

function TreatmentForm({ patientId, treatment, onDone }: { patientId: string; treatment: PatientTreatment | null; onDone: (msg?: string) => void }) {
  const [f, setF] = useState<TreatmentFields>(() => {
    if (!treatment) return { ...BLANK_TREATMENT, visit_date: today() };
    const { id: _i, patient_id: _p, created_at: _c, profiles: _pr, patients: _pt, source_ref: _s, ...fields } = treatment;
    return { ...BLANK_TREATMENT, ...fields };
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set: Setter<TreatmentFields> = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setNum = (k: 'days_since_start' | 'severity') => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value === '' ? null : Number(e.target.value) });
  const forms = f.remedy_form.split(',').map((x) => x.trim()).filter(Boolean);
  const toggleForm = (name: string) => setF({ ...f, remedy_form: (forms.includes(name) ? forms.filter((x) => x !== name) : [...forms, name]).join(', ') });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (f.severity != null && !(Number.isInteger(f.severity) && f.severity >= 0 && f.severity <= 10)) { setErr('Severity is a whole number from 0 (none) to 10 (worst).'); return; }
    setBusy(true); setErr('');
    const clean = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])) as TreatmentFields;
    try {
      await saveTreatment(patientId, { ...clean, visit_date: clean.visit_date || today(), next_appointment: clean.next_appointment || null }, treatment?.id);
      onDone(treatment ? 'Treatment record updated' : 'Treatment recorded');
    } catch (e2) { setErr(friendlyError(e2)); setBusy(false); }
  };

  const choice = (k: keyof TreatmentFields, options: string[]) => (
    <select value={String(f[k] ?? '')} onChange={set(k)}>
      <option value="">—</option>
      {options.map((o) => <option key={o}>{o}</option>)}
      {f[k] && !options.includes(String(f[k])) && <option>{String(f[k])}</option>}
    </select>
  );

  return (
    <form className="card sheet" onSubmit={save}>
      <h2>{treatment ? 'Edit treatment record' : 'Record treatment or follow-up'}</h2>
      <h3>Treatment given</h3>
      <div className="grid2">
        <label>Date of visit<input type="date" value={f.visit_date} onChange={set('visit_date')} /></label>
        <label>Type of visit{choice('visit_type', VISIT_TYPES)}</label>
        <label className="span2">Herbal remedy / product name(s) given<textarea value={f.remedies} onChange={set('remedies')} autoFocus={!treatment} /></label>
        <fieldset className="span2 checks"><legend>Form of remedy</legend>
          {[...FORMS, ...forms.filter((x) => !FORMS.includes(x))].map((o) => (
            <label key={o} className="check"><input type="checkbox" checked={forms.includes(o)} onChange={() => toggleForm(o)} /> {o}</label>
          ))}
        </fieldset>
        <label>Dosage<input value={f.dosage} onChange={set('dosage')} placeholder="2 capsules, 1 cup…" /></label>
        <label>Frequency{choice('frequency', FREQUENCIES)}</label>
        <label>Duration of treatment<input value={f.duration} onChange={set('duration')} placeholder="2 weeks, 1 month…" /></label>
        <label>Batch number(s)<input value={f.batch_numbers} onChange={set('batch_numbers')} /></label>
        <label className="span2">Quantity given<input value={f.quantity_given} onChange={set('quantity_given')} /></label>
        <label className="span2">Instructions given to the client<textarea value={f.instructions} onChange={set('instructions')} /></label>
        <label>Practitioner name<input value={f.practitioner} onChange={set('practitioner')} /></label>
      </div>
      <h3>Follow-up</h3>
      <div className="grid2">
        <label>Days since treatment started<input type="number" min="0" inputMode="numeric" value={f.days_since_start ?? ''} onChange={setNum('days_since_start')} /></label>
        <label>Overall response{choice('overall_response', RESPONSES)}</label>
        <label>Symptom severity now (0 none – 10 worst)<input type="number" min="0" max="10" inputMode="numeric" value={f.severity ?? ''} onChange={setNum('severity')} /></label>
        <label>Did the client take the remedy as directed?{choice('took_as_directed', ADHERENCE)}</label>
        <label>Any side effects?
          <select value={f.side_effects == null ? '' : f.side_effects ? 'yes' : 'no'} onChange={(e) => setF({ ...f, side_effects: e.target.value === '' ? null : e.target.value === 'yes' })}>
            <option value="">—</option><option value="no">No</option><option value="yes">Yes</option>
          </select>
        </label>
        {f.side_effects && <label className="span2">Describe side effects<textarea value={f.side_effects_notes} onChange={set('side_effects_notes')} /></label>}
        <label className="span2">Client's comments / feedback<textarea value={f.client_feedback} onChange={set('client_feedback')} /></label>
        <label className="span2">Next step<input value={f.next_step} onChange={set('next_step')} placeholder="Continue, change remedy, refer…" /></label>
        <label>Next appointment date<input type="date" value={f.next_appointment ?? ''} onChange={set('next_appointment')} /></label>
      </div>
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button disabled={busy}>{busy ? 'Saving…' : treatment ? 'Save' : 'Save treatment'}</button>
        <button type="button" className="ghost" onClick={() => onDone()}>Cancel</button>
      </div>
    </form>
  );
}

// A visit's lab results and images: open through a short-lived private link.
function VisitFiles({ patientId, visitId, files, isOwner, notify, onChange }: {
  patientId: string; visitId: string; files: PatientFile[]; isOwner: boolean; notify: (m: string) => void; onChange: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const open = async (f: PatientFile) => {
    // Open the tab now (a tab opened after waiting is blocked), then point it at the file.
    const tab = window.open('', '_blank');
    try { const url = await patientFileUrl(f); if (tab) tab.location.href = url; else window.location.href = url; }
    catch (e) { tab?.close(); notify(friendlyError(e)); }
  };
  const add = async (list: File[]) => {
    setBusy(true);
    try { for (const file of list) await uploadPatientFile(patientId, visitId, file); notify(`Attached ${list.length} file${list.length > 1 ? 's' : ''}`); await onChange(); }
    catch (e) { notify(friendlyError(e)); }
    setBusy(false);
  };
  const remove = async (f: PatientFile) => {
    if (!window.confirm(`Delete ${f.name || 'this file'} for good?`)) return;
    try { await deletePatientFile(f); notify('File deleted'); await onChange(); } catch (e) { notify(friendlyError(e)); }
  };
  return (
    <div className="visit-files">
      <h4>Lab results &amp; images</h4>
      {files.length > 0 && (
        <ul className="file-list">
          {files.map((f) => (
            <li key={f.id}>
              <button type="button" className="link" onClick={() => open(f)}>{f.mime_type === 'application/pdf' ? '📄' : '🖼'} {f.name || 'File'}</button>
              {isOwner && <button type="button" className="ghost small" onClick={() => remove(f)}>Delete</button>}
            </li>
          ))}
        </ul>
      )}
      <label className="file small">{busy ? 'Uploading…' : 'Attach file'}
        <input type="file" multiple accept="image/*,application/pdf" disabled={busy} onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; if (list.length) add(list); }} />
      </label>
    </div>
  );
}
