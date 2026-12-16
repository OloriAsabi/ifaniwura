import type { Patient } from './types';

// The "Client Feedback on Herbal Treatment" Google Form, and the questions a
// link fills in for the client (taken from the links the clinic's sheet makes).
const FEEDBACK_FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSe4khHXVRJpvR5niKbpFkaaMsJ_fp3MykBza3Z5cD0CQ3liCQ/viewform';
const ENTRY = { patientNo: 'entry.2023392605', name: 'entry.1871821206', phone: 'entry.766098485' };

// The client's own link: their ID, name and phone already filled in.
// A link saved from the sheet is used as it is.
export function feedbackLink(p: Pick<Patient, 'feedback_link' | 'patient_no' | 'full_name' | 'phone'>): string {
  if (p.feedback_link) return p.feedback_link;
  const q = new URLSearchParams({ usp: 'pp_url' });
  if (p.patient_no) q.set(ENTRY.patientNo, p.patient_no);
  q.set(ENTRY.name, p.full_name);
  if (p.phone) q.set(ENTRY.phone, p.phone);
  return `${FEEDBACK_FORM}?${q}`;
}

// A number wa.me understands: Nigerian 0803…, 803… (sheets drop the 0) or +234…; UK +44….
export function waNumber(raw: string): string {
  const d = raw.replace(/\D/g, '');
  if (/^(234|44)\d{9,10}$/.test(d)) return d;
  if (/^0[789]\d{9}$/.test(d)) return `234${d.slice(1)}`;
  if (/^[789]\d{9}$/.test(d)) return `234${d}`;
  return '';
}

export function feedbackMessage(p: Pick<Patient, 'feedback_link' | 'patient_no' | 'full_name' | 'phone'>): string {
  const first = p.full_name.trim().split(/\s+/)[0] ?? '';
  return `Hello ${first}, thank you for choosing Ifaniwura Herbal Clinic. Please tell us how your treatment is going. It takes about 3 minutes: ${feedbackLink(p)}`;
}

// Opens WhatsApp with the message ready: in the client's chat when their
// number is known, otherwise WhatsApp asks who to send it to.
export const whatsappFeedback = (p: Pick<Patient, 'feedback_link' | 'patient_no' | 'full_name' | 'phone'>) =>
  `https://wa.me/${waNumber(p.phone)}?text=${encodeURIComponent(feedbackMessage(p))}`;

// The "Patient Registration & Health Record" Google Form, for patients who fill
// it in themselves (staff can register patients in the app instead).
export const REGISTRATION_FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSfe7BZQMoC7n3dM13hpD_RfoMASiDSbdA2JshzYRUrJqmi9Sg/viewform';
export const registrationMessage = () =>
  `Hello, welcome to Ifaniwura Herbal Clinic. Please fill in this registration form before your visit: ${REGISTRATION_FORM}`;
