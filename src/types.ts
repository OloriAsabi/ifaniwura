// Rows as the database returns them. Postgres `numeric` arrives as a JSON
// number from Supabase; the app still wraps reads in Number() where a value
// might have come from a form.

export type Currency = 'NGN' | 'GBP' | 'USD' | 'EUR';
export type Role = 'owner' | 'staff';
export type ItemKind = 'product' | 'material';
export type MovementKind =
  | 'opening' | 'receive' | 'sale' | 'return' | 'damage' | 'adjust'
  | 'transfer_out' | 'transfer_in' | 'produce' | 'consume';

export interface Location {
  id: string;
  name: string;
  currency: Currency;
  active: boolean;
  created_at: string;
  /** Printed under the company name on this store's receipts. */
  address: string;
  phone: string;
  /** A second letterhead line: email, website, RC number. */
  letterhead: string;
  /** Closing line, e.g. "Thank you for shopping with us". */
  receipt_footer: string;
}

export interface Profile {
  id: string;
  full_name: string;
  // 'none': signed in, but no profile row is visible (not on the team).
  role: Role | 'none';
  location_id: string | null;
  can_see_patients?: boolean;
  created_at?: string;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  kind: ItemKind;
  cost_price: number;
  sell_price: number;
  sell_price_gbp: number;
  reorder_level: number;
  active: boolean;
  image_url?: string | null;
  created_at: string;
}

export interface RecipeLine { material_id: string; quantity: number }
export interface RecipeRow extends RecipeLine { product_id: string }

/** A product with its counts, as every screen sees it. */
export interface StockItem extends Product {
  perStore: Record<string, number>;
  total: number;
  /** At the store being viewed, or every store. */
  on_hand: number;
  recipe: RecipeLine[];
  stock_value: number;
}

export interface StockLevel { product_id: string; location_id: string; on_hand: number }

interface Named { full_name: string }
interface ProductRef { name: string; sku: string; unit: string }

export interface Transfer {
  id: string;
  product_id: string;
  from_location_id: string;
  to_location_id: string;
  quantity: number;
  status: 'in_transit' | 'received' | 'cancelled';
  note: string;
  sent_by: string;
  sent_at: string;
  closed_by: string | null;
  closed_at: string | null;
  products: ProductRef | null;
  sender: Named | null;
  closer?: Named | null;
}

export interface Movement {
  id: number;
  kind: MovementKind;
  quantity: number;
  unit_price: number | null;
  unit_cost: number | null;
  note: string;
  created_at: string;
  product_id: string;
  location_id: string;
  receipt_id: string | null;
  /** Set on an undo line: the id of the line it reverses. */
  reverses?: number | null;
  products: ProductRef | null;
  locations: { name: string; currency: Currency } | null;
  profiles: Named | null;
}

export interface NewMovement {
  product_id: string;
  location_id: string;
  kind: MovementKind;
  quantity: number;
  unit_price: number | null;
  note: string;
}

export interface ProductionRun {
  id: string;
  product_id: string;
  location_id: string;
  quantity: number;
  materials_cost: number;
  labour_cost: number;
  other_cost: number;
  unit_cost: number;
  note: string;
  created_at: string;
  undone_at?: string | null;
  undo_reason?: string;
  locations: { name: string } | null;
  profiles: Named | null;
}

export type PaymentMethod = 'cash' | 'transfer' | 'card' | 'other';

export interface Receipt {
  id: string;
  location_id: string;
  number: number;
  customer_name: string;
  customer_phone: string;
  payment_method: PaymentMethod;
  total: number;
  currency: Currency;
  note: string;
  created_at: string;
  locations: Location | null;
  profiles: Named | null;
}

export interface ReceiptLine { quantity: number; unit_price: number; products: ProductRef | null }

export interface FullReceipt extends Receipt { stock_movements: ReceiptLine[] }

export interface SaleLine { product_id: string; quantity: number; unit_price: number }

export interface ExchangeRate { currency: Currency; ngn_per_unit: number }

export interface Expense {
  id: string;
  spent_on: string;
  category: string;
  amount: number;
  currency: Currency;
  fx_rate: number | null;
  location_id: string | null;
  note: string;
  locations: { name: string } | null;
}

export type NewExpense = Pick<Expense, 'spent_on' | 'category' | 'amount' | 'currency' | 'location_id' | 'note'>;

export interface ProfitLine {
  product_id: string;
  location_id: string;
  kind: 'sale' | 'return' | 'damage' | 'adjust';
  units: number;
  revenue: number;
  cost: number;
  unpriced: number;
  no_rate: number;
}

export interface AppData {
  products: Product[];
  locations: Location[];
  levels: StockLevel[];
  transfers: Transfer[];
  recipes: RecipeRow[];
  rates: ExchangeRate[];
}

/** What App hands every page. */
export interface PageProps {
  stock: StockItem[] | null;
  rates: Partial<Record<Currency, number>>;
  locations: Location[];
  store: Location | null;
  storeId: string;
  transfers: Transfer[];
  refresh: () => Promise<void>;
  notify: (msg: string) => void;
  profile: Profile;
  isOwner: boolean;
}

// ── Patients (health records; owner and allowed staff only) ──
export interface Patient {
  id: string;
  patient_no: string | null;
  feedback_link: string;
  full_name: string;
  age: number | null;
  gender: string;
  phone: string;
  address: string;
  occupation: string;
  next_of_kin: string;
  genotype: string;
  blood_group: string;
  allergies: string;
  previous_surgeries: string;
  family_history: string;
  hereditary_conditions: string;
  consent: boolean;
  registered_on: string;
  location_id: string | null;
  created_at: string;
  updated_at: string;
}
export type PatientFields = Omit<Patient, 'id' | 'created_at' | 'updated_at'>;

export interface PatientVisit {
  id: string;
  patient_id: string;
  visit_date: string;
  weight_kg: string;
  symptoms: string;
  symptom_duration: string;
  diagnosis: string;
  medications: string;
  pregnant: string;
  blood_pressure: string;
  temperature: string;
  blood_sugar: string;
  lab_done: boolean | null;
  lab_tests: string;
  lab_results: string;
  lab_date: string | null;
  lab_name: string;
  notes: string;
  source_ref?: string | null;
  created_at: string;
  profiles?: { full_name: string } | null;
}
export type VisitFields = Omit<PatientVisit, 'id' | 'patient_id' | 'created_at' | 'profiles' | 'source_ref'>;

export interface PatientLogEntry {
  id: number;
  patient_id: string | null;
  patient_name: string;
  action: string;
  at: string;
  profiles?: { full_name: string } | null;
}

export interface PatientTreatment {
  id: string;
  patient_id: string;
  visit_date: string;
  visit_type: string;
  remedies: string;
  remedy_form: string;
  dosage: string;
  frequency: string;
  duration: string;
  batch_numbers: string;
  quantity_given: string;
  instructions: string;
  practitioner: string;
  days_since_start: number | null;
  overall_response: string;
  severity: number | null;
  took_as_directed: string;
  side_effects: boolean | null;
  side_effects_notes: string;
  client_feedback: string;
  next_step: string;
  next_appointment: string | null;
  source_ref?: string | null;
  created_at: string;
  profiles?: { full_name: string } | null;
  patients?: { full_name: string; patient_no: string | null } | null;
}
export type TreatmentFields = Omit<PatientTreatment, 'id' | 'patient_id' | 'created_at' | 'profiles' | 'patients' | 'source_ref'>;

export interface PatientFeedback {
  id: string;
  patient_id: string;
  submitted_on: string;
  products_used: string;
  started_using: string;
  still_using: string;
  stopped_why: string;
  took_as_told: string;
  feel_now: string;
  severity_before: string;
  severity_now: string;
  symptom_changes: string;
  noticed_effects: string;
  side_effects_notes: string;
  other_medicine: string;
  other_medicines: string;
  ease_of_use: string;
  satisfaction: string;
  would_recommend: string;
  wants_call: string;
  comments: string;
  source_ref?: string | null;
  created_at: string;
}
export type FeedbackFields = Omit<PatientFeedback, 'id' | 'patient_id' | 'created_at' | 'source_ref'>;

// ── Special requests: custom orders and spiritual services ──
export type RequestKind = 'order' | 'service';
export type RequestStatus = 'requested' | 'in_progress' | 'ready' | 'done' | 'cancelled';
export interface RequestPayment {
  id: string;
  request_id: string;
  amount: number;
  paid_on: string;
  method: PaymentMethod;
  fx_rate: number | null;
  note: string;
  created_at: string;
  profiles?: { full_name: string } | null;
  special_requests?: { location_id: string; currency: Currency } | null;
}
export interface SpecialRequest {
  id: string;
  ref: number;
  kind: RequestKind;
  title: string;
  details: string;
  client_name: string;
  client_phone: string;
  location_id: string;
  due_at: string | null;
  price: number;
  currency: Currency;
  status: RequestStatus;
  notes: string;
  created_at: string;
  updated_at: string;
  locations?: { name: string } | null;
  profiles?: { full_name: string } | null;
  request_payments?: Pick<RequestPayment, 'amount'>[];
}
export type RequestFields = Pick<SpecialRequest, 'kind' | 'title' | 'details' | 'client_name' | 'client_phone' | 'location_id' | 'due_at' | 'price' | 'currency' | 'status' | 'notes'>;

export interface PatientFile {
  id: string;
  patient_id: string;
  visit_id: string | null;
  path: string;
  name: string;
  mime_type: string;
  size_bytes: number | null;
  created_at: string;
}

// ── Formulas (regulatory documentation) ──
export type FormulaCategory = 'cosmetic' | 'herbal';
export type FormulaStatus = 'draft' | 'signed' | 'approved';
export type SignRole = 'prepared' | 'checked' | 'witnessed' | 'approved';

export interface FormulaHead {
  code: string;
  title: string;
  product_id: string | null;
  category: FormulaCategory;
  dosage_form: string;
  purpose: string;
  description: string;
  batch_size: number | null;
  batch_unit: string;
  storage: string;
  shelf_life: string;
  notes: string;
  /** The final pack: container, closure, label, carton. */
  packaging: string;
}

export interface Formulation extends FormulaHead {
  id: string;
  version: number;
  status: FormulaStatus;
  based_on: string | null;
  created_at: string;
  updated_at: string;
  products?: { name: string; sku: string } | null;
}

export interface FormulaIngredient {
  name: string;
  scientific_name: string;
  part_used: string;
  role: string;
  /** Percent of the whole, w/w. */
  percent: number;
  material_id: string | null;
  supplier: string;
  grade: string;
}

export interface FormulaStep {
  instruction: string;
  equipment: string;
  temperature: string;
  duration: string;
  check_point: string;
}

export interface FormulaSignoff {
  role: SignRole;
  name: string;
  designation: string;
  signed_on: string;
}

export interface FullFormulation extends Formulation {
  formulation_ingredients: (FormulaIngredient & { position: number })[];
  formulation_steps: (FormulaStep & { position: number })[];
  formulation_signoffs: FormulaSignoff[];
}

// ── Batch manufacturing records ──
export type BatchStatus = 'open' | 'completed' | 'released' | 'rejected';
export type BatchSignRole = 'manufactured' | 'checked' | 'released';

export interface BatchRecord {
  id: string;
  batch_no: string;
  formulation_id: string | null;
  formula_label: string;
  formula_status: string;
  title: string;
  dosage_form: string;
  product_id: string | null;
  location_id: string;
  batch_size: number;
  batch_unit: string;
  manufactured_on: string;
  expiry_on: string | null;
  packaging: string;
  storage: string;
  units_made: number | null;
  units_rejected: number;
  samples_retained: number;
  notes: string;
  status: BatchStatus;
  reject_reason: string;
  production_id: string | null;
  created_at: string;
  updated_at: string;
  products?: { name: string; sku: string; unit: string } | null;
  locations?: { name: string } | null;
}
export interface BatchLine {
  id: string; position: number; name: string; role: string; percent: number; theoretical: number; unit: string;
  actual: number | null; lot_no: string; weighed_by: string; checked_by: string;
}
export interface BatchStep {
  id: string; position: number; instruction: string; equipment: string; temperature: string; duration: string; check_point: string;
  done: boolean; actual_note: string; done_by: string; done_at: string | null;
}
export interface BatchCheck { id?: string; test: string; specification: string; result: string; passed: boolean | null; tested_by: string }
export interface BatchSignoff { role: BatchSignRole; name: string; designation: string; signed_on: string }
export interface FullBatch extends BatchRecord {
  batch_record_lines: BatchLine[];
  batch_record_steps: BatchStep[];
  batch_record_checks: BatchCheck[];
  batch_record_signoffs: BatchSignoff[];
}

// ── Product labels (stickers) ──
export interface ProductLabel {
  product_id: string;
  display_name: string;
  tagline: string;
  net_content: string;
  directions: string;
  warnings: string;
  storage: string;
  nafdac_no: string;
  address: string;
  ingredients: string;
  art: 'leaf' | 'root' | 'honey' | 'drop' | 'flower' | 'photo' | 'none';
  image_url: string | null;
  colour: string;
  size: string;
}

// ── Lab tests and certificates (owner only) ──
export type ComplianceKind = 'test' | 'certificate';
export type ComplianceResult = 'pending' | 'pass' | 'fail' | 'na';
export interface ComplianceHead {
  kind: ComplianceKind;
  doc_type: string;
  title: string;
  product_id: string | null;
  formulation_id: string | null;
  batch_id: string | null;
  issuer: string;
  reference_no: string;
  sent_on: string | null;
  issued_on: string | null;
  expires_on: string | null;
  result: ComplianceResult;
  cost: number | null;
  notes: string;
}
export interface ComplianceDoc extends ComplianceHead {
  id: string;
  created_at: string;
  updated_at: string;
  products?: { name: string } | null;
  formulations?: { code: string; version: number; title: string } | null;
  batch_records?: { batch_no: string } | null;
  compliance_files?: { id: string }[];
}
export interface ComplianceLine { parameter: string; specification: string; result: string; passed: boolean | null }
export interface ComplianceFile { id: string; doc_id: string; path: string; name: string; mime_type: string; size_bytes: number | null; created_at: string }
export interface FullComplianceDoc extends ComplianceDoc {
  compliance_results: (ComplianceLine & { position: number })[];
  compliance_files: ComplianceFile[];
}
