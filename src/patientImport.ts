import type { CsvRow } from './csv';
import type { PatientFields, VisitFields } from './types';

export const digits = (s: string) => s.replace(/\D/g, '');
// Two entries are the same person when name and phone match.
export const personKey = (name: string, phone: string) => `${name.trim().toLowerCase().replace(/\s+/g, ' ')}|${digits(phone)}`;

// ── Import the Google Form's responses (Responses → View in Sheets → File → Download → CSV) ──
export type Parsed = { patient: PatientFields; visit: VisitFields; ref: string; key: string };

// Column headings are matched loosely, so small wording changes in the form still import.
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
function reader(row: CsvRow) {
  const keys = Object.keys(row).map((k) => [norm(k), k] as const);
  return (...prefixes: string[]) => {
    for (const p of prefixes) { const hit = keys.find(([n]) => n.startsWith(p)); if (hit) return row[hit[1]].trim(); }
    return '';
  };
}
const isoDate = (s: string) => { const m = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null; };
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

