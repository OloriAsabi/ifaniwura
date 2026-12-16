import type { CsvRow } from './csv';
import type { FeedbackFields, Patient, PatientFields, TreatmentFields, VisitFields } from './types';

export const digits = (s: string) => s.replace(/\D/g, '');
// Two entries are the same person when name and phone match.
export const personKey = (name: string, phone: string) => `${name.trim().toLowerCase().replace(/\s+/g, ' ')}|${digits(phone)}`;

// ── Import the Google Form's responses (Responses → View in Sheets → File → Download → CSV) ──
export type Parsed = { patient: PatientFields; visit: VisitFields; ref: string; key: string };

// Column headings are matched loosely, so small wording changes in the form still import.
export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
export function reader(row: CsvRow) {
  const keys = Object.keys(row).map((k) => [norm(k), k] as const);
  // The first column that matches a prefix and has an answer.
  return (...prefixes: string[]) => {
    for (const p of prefixes) for (const [n, k] of keys) if (n.startsWith(p) && row[k].trim()) return row[k].trim();
    return '';
  };
}

// Dates come year first (2026-11-18, 2026/11/18) or, from a sheet set to
// Nigeria or the UK, day first (18/11/2026).
export const isoDate = (s: string) => {
  const pad = (n: string) => n.padStart(2, '0');
  let m = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m && Number(m[2]) <= 12 && Number(m[1]) <= 31) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return null;
};

// The same response gets the same key whichever way the sheet writes its timestamp
// ("2026/12/16 9:12:34 am CET" or "16/12/2026 09:12:34"), so it is never imported twice.
export function stampKey(stamp: string): string {
  const day = isoDate(stamp);
  const t = stamp.match(/(\d{1,2}):(\d{2}):(\d{2})\s*(am|pm)?/i);
  if (!day || !t) return stamp.trim();
  let h = Number(t[1]) % (t[4] ? 12 : 24);
  if (t[4]?.toLowerCase() === 'pm') h += 12;
  return `${day} ${String(h).padStart(2, '0')}:${t[2]}:${t[3]}`;
}

// Which form a CSV came from, by its questions.
export type FormKind = 'registration' | 'followup' | 'feedback';
export function detectForm(headings: string[]): FormKind {
  const keys = headings.map(norm);
  const has = (p: string) => keys.some((k) => k.startsWith(p));
  if (has('overallhowsatisfied') || has('yourpatientid') || has('wouldyourecommend')) return 'feedback';
  if (has('typeofvisit') || has('herbalremedy') || has('overallresponse')) return 'followup';
  return 'registration';
}

const today = () => new Date().toLocaleDateString('en-CA');

export function parseResponses(rows: CsvRow[], storeId: string): { parsed: Parsed[]; problems: string[] } {
  const parsed: Parsed[] = [], problems: string[] = [];
  rows.forEach((row, i) => {
    const get = reader(row);
    const name = get('fullname', 'name');
    const stamp = get('timestamp');
    if (!name) { problems.push(`Row ${i + 2}: no full name, skipped.`); return; }
    if (!stamp) { problems.push(`Row ${i + 2}: no timestamp, skipped.`); return; }
    const ageN = parseInt(digits(get('age')), 10);
    const registered = isoDate(get('dateofregistration')) ?? isoDate(stamp) ?? today();
    const labDone = get('hasalabtest');
    const patient: PatientFields = {
      patient_no: get('autopatientid', 'patientid').replace(/\s+/g, '').toUpperCase() || null,
      feedback_link: get('clientfeedbacklink', 'feedbacklink'),
      full_name: name.replace(/\s+/g, ' '),
      age: Number.isFinite(ageN) && ageN <= 130 ? ageN : null,
      gender: get('gender'),
      phone: get('phonenumber', 'phone'),
      address: get('homeaddress', 'address'),
      occupation: get('occupation'),
      next_of_kin: get('nextofkin'),
      genotype: get('genotype'),
      blood_group: get('bloodgroup'),
      allergies: get('allergies'),
      previous_surgeries: get('previousoperations', 'previoussurger'),
      family_history: get('familyhistory'),
      hereditary_conditions: get('hereditary'),
      consent: get('patientconsent', 'consent') !== '',
      registered_on: registered,
      location_id: storeId || null,
    };
    const visit: VisitFields = {
      visit_date: registered,
      weight_kg: get('weight'),
      symptoms: get('signsandsymptoms', 'symptoms'),
      symptom_duration: get('durationofsymptoms'),
      diagnosis: get('diagnosis'),
      medications: get('currentmedications', 'medications'),
      pregnant: get('pregnant'),
      blood_pressure: get('bloodpressure'),
      temperature: get('temperature'),
      blood_sugar: get('bloodsugar'),
      lab_done: /^y/i.test(labDone) ? true : /^n/i.test(labDone) ? false : null,
      lab_tests: get('labtestsdone', 'labtestdone'),
      lab_results: get('labtestresults', 'labresults'),
      lab_date: isoDate(get('dateoflabtest')),
      lab_name: get('laboratoryname', 'labname'),
      notes: get('additionalnotes', 'notes'),
    };
    parsed.push({ patient, visit, ref: `form:${stampKey(stamp)}`, key: personKey(patient.full_name, patient.phone) });
  });
  return { parsed, problems };
}


// ── The "Treatment & Follow-up Record" form ──
export type ParsedTreatment = { treatment: TreatmentFields; ref: string; patientNo: string; name: string; phone: string; row: number };

export function parseFollowUps(rows: CsvRow[]): { parsed: ParsedTreatment[]; problems: string[] } {
  const parsed: ParsedTreatment[] = [], problems: string[] = [];
  rows.forEach((row, i) => {
    const get = reader(row);
    const stamp = get('timestamp');
    const who = get('patientid', 'patient');
    const m = who.match(/^\s*([A-Za-z]+\s*-\s*\d+)\s*[–—-]\s*(.+)$/);
    const patientNo = m ? m[1].replace(/\s+/g, '').toUpperCase() : '';
    const name = (m ? m[2] : who).trim().replace(/\s+/g, ' ');
    if (!stamp) { problems.push(`Row ${i + 2}: no timestamp, skipped.`); return; }
    if (!name) { problems.push(`Row ${i + 2}: no patient, skipped.`); return; }
    const int = (s: string) => { const n = parseInt(digits(s), 10); return Number.isFinite(n) ? n : null; };
    const sev = int(get('symptomseverity', 'severity'));
    const side = get('anysideeffects');
    const visit = isoDate(get('dateofvisit')) ?? isoDate(stamp) ?? new Date().toLocaleDateString('en-CA');
    parsed.push({
      ref: `followup:${stampKey(stamp)}`, patientNo, name, phone: '', row: i + 2,
      treatment: {
        visit_date: visit,
        visit_type: get('typeofvisit'),
        remedies: get('herbalremedy', 'remedy'),
        // Checkbox answers come joined with ";".
        remedy_form: get('formofremedy').split(';').map((x) => x.trim()).filter(Boolean).join(', '),
        dosage: get('dosage'),
        frequency: get('frequency'),
        duration: get('durationoftreatment'),
        batch_numbers: get('batchnumber'),
        quantity_given: get('quantitygiven'),
        instructions: get('instructions'),
        practitioner: get('practitioner'),
        days_since_start: int(get('dayssince')),
        overall_response: get('overallresponse'),
        severity: sev !== null && sev <= 10 ? sev : null,
        took_as_directed: get('didtheclienttake', 'tookas'),
        side_effects: /^y/i.test(side) ? true : /^n/i.test(side) ? false : null,
        side_effects_notes: get('describesideeffects'),
        client_feedback: get('clientscomments', 'clientcomments', 'feedback'),
        next_step: get('nextstep'),
        next_appointment: isoDate(get('nextappointment')),
      },
    });
  });
  return { parsed, problems };
}

// Find the patient a follow-up is about: by patient ID, else by a name that
// matches exactly one patient who has no ID yet (the ID is then saved on them).
export function matchPatient(t: { patientNo: string; name: string; phone: string }, patients: Patient[]): { patient?: Patient; setNo?: boolean; problem?: string } {
  const clean = (x: string) => x.trim().toLowerCase().replace(/\s+/g, ' ');
  const nameKey = clean(t.name);
  const phone = digits(t.phone).slice(-8);
  const samePhone = (p: Patient) => phone.length >= 7 && digits(p.phone).slice(-8) === phone;
  const label = `${t.patientNo ? `${t.patientNo} – ` : ''}${t.name || t.phone}`;
  if (t.patientNo) {
    const byNo = patients.find((p) => (p.patient_no ?? '').toUpperCase() === t.patientNo);
    if (byNo) {
      return clean(byNo.full_name) === nameKey || samePhone(byNo) ? { patient: byNo }
        : { problem: `${t.patientNo} belongs to ${byNo.full_name}, but the form says ${t.name}.` };
    }
  }
  let found = patients.filter((p) => nameKey && clean(p.full_name) === nameKey);
  if (found.length !== 1 && phone) found = patients.filter(samePhone);
  if (found.length === 1) {
    const p = found[0];
    if (t.patientNo && p.patient_no && p.patient_no.toUpperCase() !== t.patientNo) return { problem: `${t.name} is ${p.patient_no} here, but ${t.patientNo} on the form.` };
    return { patient: p, setNo: !!t.patientNo && !p.patient_no };
  }
  if (found.length > 1) return { problem: `More than one patient matches ${label}: give each a patient ID first.` };
  return { problem: `No registered patient ${label}. Register them (or import the registration form) first.` };
}

// The next free ID, such as HC-0007, from the highest one in use.
export function nextPatientNo(patients: Patient[], prefix = 'HC'): string {
  const max = patients.reduce((n, p) => {
    const m = (p.patient_no ?? '').match(/^[A-Za-z]+-(\d+)$/);
    return m ? Math.max(n, Number(m[1])) : n;
  }, 0);
  return `${prefix}-${String(max + 1).padStart(4, '0')}`;
}

// ── The "Client Feedback on Herbal Treatment" form (filled in by the client) ──
export type ParsedFeedback = { feedback: FeedbackFields; ref: string; patientNo: string; name: string; phone: string };

export function parseFeedback(rows: CsvRow[]): { parsed: ParsedFeedback[]; problems: string[] } {
  const parsed: ParsedFeedback[] = [], problems: string[] = [];
  rows.forEach((row, i) => {
    const get = reader(row);
    const stamp = get('timestamp');
    const patientNo = get('yourpatientid', 'patientid').replace(/\s+/g, '').toUpperCase();
    const name = get('yourfullname', 'fullname').replace(/\s+/g, ' ');
    const phone = get('yourphone', 'phone');
    if (!stamp) { problems.push(`Row ${i + 2}: no timestamp, skipped.`); return; }
    if (!patientNo && !name && !phone) { problems.push(`Row ${i + 2}: no patient ID, name or phone, skipped.`); return; }
    parsed.push({
      ref: `feedback:${stampKey(stamp)}`, patientNo, name, phone,
      feedback: {
        submitted_on: isoDate(stamp) ?? new Date().toLocaleDateString('en-CA'),
        products_used: get('nameoftheherbal', 'product'),
        started_using: get('whendidyoustart'),
        still_using: get('areyoustill'),
        stopped_why: get('ifyoustopped'),
        took_as_told: get('didyoutakeit'),
        feel_now: get('howdoyoufeel'),
        severity_before: get('howbadwereyour'),
        severity_now: get('howbadareyour'),
        symptom_changes: get('whichsymptoms'),
        noticed_effects: get('didyounotice'),
        side_effects_notes: get('ifyouhadany'),
        other_medicine: get('didyoutakeany'),
        other_medicines: get('ifyeswhich'),
        ease_of_use: get('howeasy'),
        satisfaction: get('overallhowsatisfied', 'howsatisfied'),
        would_recommend: get('wouldyourecommend'),
        wants_call: get('wouldyoulike'),
        comments: get('anyothercomments', 'comments'),
      },
    });
  });
  return { parsed, problems };
}
