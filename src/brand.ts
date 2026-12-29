// Who the app belongs to. Defaults are Ifaniwura's; another business (or the
// Ewé demo) sets these at build time in its own .env / Netlify settings.
import ownLogo from './logo.png';
import ownMark from './logo-mark.png';

const env = import.meta.env;
const pick = (v: string | undefined, fallback: string) => (v === undefined ? fallback : v.trim());

export const BRAND = {
  /** Full company name, on receipts, labels, formulas and batch records. */
  company: pick(env.VITE_COMPANY_NAME, 'Ifaniwura Limited'),
  /** Short name, in the header and WhatsApp messages. */
  short: pick(env.VITE_SHORT_NAME, 'Ifaniwura'),
  /** Company registration, printed with the manufacturer on labels. '' for none. */
  rc: pick(env.VITE_COMPANY_RC, 'RC 7189517'),
  clinic: pick(env.VITE_CLINIC_NAME, 'Ifaniwura Herbal Clinic'),
  /** Logo and header mark: a URL (e.g. /brand/logo.png in public/), or the bundled ones. */
  logo: pick(env.VITE_LOGO_URL, '') || ownLogo,
  mark: pick(env.VITE_MARK_URL, '') || ownMark,
  /** Google Forms for patients. '' hides the buttons that send them. */
  feedbackForm: pick(env.VITE_FEEDBACK_FORM, 'https://docs.google.com/forms/d/e/1FAIpQLSe4khHXVRJpvR5niKbpFkaaMsJ_fp3MykBza3Z5cD0CQ3liCQ/viewform'),
  registrationForm: pick(env.VITE_REGISTRATION_FORM, 'https://docs.google.com/forms/d/e/1FAIpQLSfe7BZQMoC7n3dM13hpD_RfoMASiDSbdA2JshzYRUrJqmi9Sg/viewform'),
  /** Demo copy: shows a banner, sample sign-in details and a link back to Ewé. */
  demo: env.VITE_DEMO === 'true',
  demoEmail: pick(env.VITE_DEMO_EMAIL, ''),
  demoPassword: pick(env.VITE_DEMO_PASSWORD, ''),
  contactUrl: pick(env.VITE_CONTACT_URL, 'https://www.ewe.com.ng'),
};
