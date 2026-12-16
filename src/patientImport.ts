import type { CsvRow } from './csv';
import type { Patient, PatientFields, TreatmentFields, VisitFields } from './types';

export const digits = (s: string) => s.replace(/\D/g, '');
// Two entries are the same person when name and phone match.
export const personKey = (name: string, phone: string) => `${name.trim().toLowerCase().replace(/\s+/g, ' ')}|${digits(phone)}`;

// ── Import the Google Form's responses (Responses → View in Sheets → File → Download → CSV) ──
export type Parsed = { patient: PatientFields; visit: VisitFields; ref: string; key: string };

// Column headings are matched loosely, so small wording changes in the form still import.
export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
export function reader(row: CsvRow) {
  const keys = Object.keys(row).map((k) => [norm(k), k] as const);
  return (...prefixes: string[]) => {
    for (const p of prefixes) { const hit = keys.find(([n]) => n.startsWith(p)); if (hit) return row[hit[1]].trim(); }
    return '';
  };
}
export const isoDate = (s: string) => { const m = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null; };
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
      patient_no: null,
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
    parsed.push({ patient, visit, ref: `form:${stamp}`, key: personKey(patient.full_name, patient.phone) });
  });
  return { parsed, problems };
}


// ── The "Treatment & Follow-up Record" form ──
export type ParsedTreatment = { treatment: TreatmentFields; ref: string; patientNo: string; name: string; row: number };

// Which form a CSV came from: the follow-up form names the patient as "ID – Name".
export const isFollowUpCsv = (rows: CsvRow[]) => rows.length > 0 && Object.keys(rows[0]).some((k) => norm(k).startsWith('patientid'));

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
      ref: `followup:${stamp}`, patientNo, name, row: i + 2,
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
export function matchPatient(t: Pick<ParsedTreatment, 'patientNo' | 'name'>, patients: Patient[]): { patient?: Patient; setNo?: boolean; problem?: string } {
  const nameKey = t.name.toLowerCase();
  if (t.patientNo) {
    const byNo = patients.find((p) => (p.patient_no ?? '').toUpperCase() === t.patientNo);
    if (byNo) {
      return byNo.full_name.trim().toLowerCase().replace(/\s+/g, ' ') === nameKey ? { patient: byNo }
        : { problem: `${t.patientNo} belongs to ${byNo.full_name}, but the form says ${t.name}.` };
    }
  }
  const byName = patients.filter((p) => p.full_name.trim().toLowerCase().replace(/\s+/g, ' ') === nameKey);
  if (byName.length === 1) {
    const p = byName[0];
    if (t.patientNo && p.patient_no && p.patient_no.toUpperCase() !== t.patientNo) return { problem: `${t.name} is ${p.patient_no} here, but ${t.patientNo} on the form.` };
    return { patient: p, setNo: !!t.patientNo && !p.patient_no };
  }
  if (byName.length > 1) return { problem: `More than one patient is called ${t.name}: give each a patient ID first.` };
  return { problem: `No registered patient ${t.patientNo ? `${t.patientNo} – ` : ''}${t.name}. Register them (or import the registration form) first.` };
}

// The next free ID, such as HC-0007, from the highest one in use.
export function nextPatientNo(patients: Patient[], prefix = 'HC'): string {
  const max = patients.reduce((n, p) => {
    const m = (p.patient_no ?? '').match(/^[A-Za-z]+-(\d+)$/);
    return m ? Math.max(n, Number(m[1])) : n;
  }, 0);
  return `${prefix}-${String(max + 1).padStart(4, '0')}`;
}
