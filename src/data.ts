import { supabase } from './supabase';
import type {
  AppData, Currency, Expense, FullReceipt, Location, Movement, PaymentMethod, Receipt, SaleLine, NewExpense, NewMovement, Product,
  ProductionRun, ProfitLine, Profile, RecipeLine, Transfer,
  FeedbackFields, Patient, PatientFile, RequestFields, RequestPayment, SpecialRequest, PatientFeedback, PatientFields, PatientLogEntry, PatientTreatment, PatientVisit, TreatmentFields, VisitFields,
  FormulaHead, FormulaIngredient, FormulaStep, Formulation, FullFormulation, SignRole,
} from './types';

// Every query either returns its rows or throws the database's error.
function unwrap<T>({ data, error }: { data: unknown; error: unknown }): T {
  if (error) throw error;
  return data as T;
}

export async function loadAll(): Promise<AppData> {
  const [products, locations, levels, transfers, recipes, rates] = await Promise.all([
    supabase.from('products').select('*').order('name'),
    supabase.from('locations').select('*').eq('active', true).order('created_at'),
    supabase.from('stock_levels').select('*'),
    supabase.from('transfers')
      .select('*, products(name, sku, unit), sender:profiles!transfers_sent_by_fkey(full_name)')
      .eq('status', 'in_transit').order('sent_at', { ascending: false }),
    supabase.from('product_materials').select('*'),
    supabase.from('exchange_rates').select('*'),
  ]);
  return {
    products: unwrap(products), locations: unwrap(locations), levels: unwrap(levels),
    transfers: unwrap(transfers), recipes: unwrap(recipes), rates: unwrap(rates),
  };
}

export const loadMovements = async ({ productId, locationId, limit = 200 }: { productId?: string; locationId?: string; limit?: number } = {}) => {
  let q = supabase
    .from('stock_movements')
    .select('id, kind, quantity, unit_price, unit_cost, note, created_at, product_id, location_id, receipt_id, reverses, products(name, sku, unit), locations(name, currency), profiles(full_name)')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (productId) q = q.eq('product_id', productId);
  if (locationId) q = q.eq('location_id', locationId);
  return unwrap<Movement[]>(await q);
};

export const loadClosedTransfers = async () => unwrap<Transfer[]>(await supabase
  .from('transfers')
  .select('*, products(name, sku, unit), sender:profiles!transfers_sent_by_fkey(full_name), closer:profiles!transfers_closed_by_fkey(full_name)')
  .neq('status', 'in_transit').order('closed_at', { ascending: false }).limit(50));

export const recordMovement = async (m: NewMovement) =>
  unwrap<Movement>(await supabase.from('stock_movements').insert(m).select().single());

export const sendTransfer = async ({ productId, from, to, quantity, note }: { productId: string; from: string; to: string; quantity: number; note: string }) =>
  unwrap<string>(await supabase.rpc('send_transfer', { p_product: productId, p_from: from, p_to: to, p_quantity: quantity, p_note: note }));

export const closeTransfer = async (id: string, receive: boolean) =>
  unwrap<null>(await supabase.rpc('close_transfer', { p_transfer: id, p_receive: receive }));

export type ProductFields = Omit<Product, 'id' | 'created_at'> & { id?: string };

export const saveProduct = async (p: ProductFields) => {
  const { id, ...fields } = p;
  return id
    ? unwrap<Product>(await supabase.from('products').update(fields).eq('id', id).select().single())
    : unwrap<Product>(await supabase.from('products').insert(fields).select().single());
};

export const loadTeam = async () =>
  unwrap<Profile[]>(await supabase.from('profiles').select('*').order('created_at'));

export const updateProfile = async (id: string, fields: Partial<Pick<Profile, 'full_name' | 'role' | 'location_id' | 'can_see_patients'>>) =>
  unwrap<null>(await supabase.from('profiles').update(fields).eq('id', id));

export const recordProduction = async ({ productId, locationId, quantity, labour, other, note }: {
  productId: string; locationId: string; quantity: number; labour: number; other: number; note: string;
}) => unwrap<string>(await supabase.rpc('record_production', { p_product: productId, p_location: locationId, p_quantity: quantity, p_labour: labour, p_other: other, p_note: note }));

export const setRecipe = async (productId: string, lines: RecipeLine[]) =>
  unwrap<null>(await supabase.rpc('set_recipe', { p_product: productId, p_lines: lines }));

export const loadProduction = async (productId: string) => unwrap<ProductionRun[]>(await supabase
  .from('production_runs').select('*, locations(name), profiles!production_runs_created_by_fkey(full_name)')
  .eq('product_id', productId).order('created_at', { ascending: false }).limit(20));

export const loadProfit = async (from: Date, to: Date) =>
  unwrap<ProfitLine[]>(await supabase.rpc('profit_lines', { p_from: from.toISOString(), p_to: to.toISOString() }));

// Expenses carry a date, not a time: compare against local calendar days.
const day = (d: Date) => d.toLocaleDateString('en-CA');
export const loadExpenses = async (from: Date, to: Date) => unwrap<Expense[]>(await supabase
  .from('expenses').select('*, locations(name)')
  .gte('spent_on', day(from)).lt('spent_on', day(to)).order('spent_on', { ascending: false }));

export const saveExpense = async (e: NewExpense) => unwrap<Expense>(await supabase.from('expenses').insert(e).select().single());
// Several lines in one request: all are saved, or none (no half-saved entry to retry and double).
export const saveExpenses = async (es: NewExpense[]) => unwrap<Expense[]>(await supabase.from('expenses').insert(es).select());
export const deleteExpense = async (id: string) => unwrap<null>(await supabase.from('expenses').delete().eq('id', id));

// ── Sales and receipts ──
export const recordSale = async ({ locationId, lines, customerName, customerPhone, payment, note }: {
  locationId: string; lines: SaleLine[]; customerName: string; customerPhone: string; payment: PaymentMethod; note: string;
}) => unwrap<string>(await supabase.rpc('record_sale', {
  p_location: locationId, p_lines: lines, p_customer_name: customerName, p_customer_phone: customerPhone, p_payment: payment, p_note: note,
}));

export const loadReceipt = async (id: string) => unwrap<FullReceipt>(await supabase
  .from('receipts')
  .select('*, locations(*), profiles(full_name), stock_movements(quantity, unit_price, products(name, sku, unit))')
  .eq('id', id).single());

export const loadReceipts = async (locationId?: string, limit = 30) => {
  let q = supabase.from('receipts').select('*, locations(*), profiles(full_name)')
    .order('created_at', { ascending: false }).limit(limit);
  if (locationId) q = q.eq('location_id', locationId);
  return unwrap<Receipt[]>(await q);
};

export type Letterhead = Pick<Location, 'address' | 'phone' | 'letterhead' | 'receipt_footer'>;
export const saveLetterhead = async (id: string, fields: Letterhead) =>
  unwrap<null>(await supabase.from('locations').update(fields).eq('id', id));

export const saveRate = async (currency: Currency, ngnPerUnit: number) => unwrap<null>(await supabase
  .from('exchange_rates')
  .upsert({ currency, ngn_per_unit: ngnPerUnit, updated_at: new Date().toISOString() }, { onConflict: 'currency' }));

// ── Patients ──
export const loadPatients = async () => unwrap<Patient[]>(await supabase
  .from('patients').select('*').order('full_name'));

export const loadPatient = async (id: string) => {
  const [p, v, t, f, files] = await Promise.all([
    supabase.from('patients').select('*').eq('id', id).maybeSingle(),
    supabase.from('patient_visits').select('*, profiles(full_name)').eq('patient_id', id)
      .order('visit_date', { ascending: false }).order('created_at', { ascending: false }),
    supabase.from('patient_treatments').select('*, profiles(full_name)').eq('patient_id', id)
      .order('visit_date', { ascending: false }).order('created_at', { ascending: false }),
    supabase.from('patient_feedback').select('*').eq('patient_id', id).order('submitted_on', { ascending: false }),
    supabase.from('patient_files').select('*').eq('patient_id', id).order('created_at'),
  ]);
  return { patient: unwrap<Patient | null>(p), visits: unwrap<PatientVisit[]>(v), treatments: unwrap<PatientTreatment[]>(t), feedback: unwrap<PatientFeedback[]>(f), files: unwrap<PatientFile[]>(files) };
};

// Opening a record is written to the access log.
export const logPatientView = async (id: string) =>
  unwrap<null>(await supabase.rpc('log_patient_view', { p_patient: id }));

export const savePatient = async (fields: PatientFields, id?: string) => id
  ? unwrap<Patient>(await supabase.from('patients').update(fields).eq('id', id).select().single())
  : unwrap<Patient>(await supabase.from('patients').insert(fields).select().single());

// Deleting a record also deletes its files from storage, so none are left behind.
async function removeStoredFiles(match: { patient_id?: string; visit_id?: string }) {
  let q = supabase.from('patient_files').select('path');
  if (match.patient_id) q = q.eq('patient_id', match.patient_id);
  if (match.visit_id) q = q.eq('visit_id', match.visit_id);
  const paths = unwrap<{ path: string }[]>(await q).map((f) => f.path);
  if (paths.length) unwrap(await supabase.storage.from(PATIENT_FILES).remove(paths));
}

export const deletePatient = async (id: string) => {
  await removeStoredFiles({ patient_id: id });
  return unwrap<null>(await supabase.from('patients').delete().eq('id', id));
};

export const saveVisit = async (patientId: string, fields: VisitFields, id?: string) => id
  ? unwrap<PatientVisit>(await supabase.from('patient_visits').update(fields).eq('id', id).select().single())
  : unwrap<PatientVisit>(await supabase.from('patient_visits').insert({ ...fields, patient_id: patientId }).select().single());

export const deleteVisit = async (id: string) => {
  await removeStoredFiles({ visit_id: id });
  return unwrap<null>(await supabase.from('patient_visits').delete().eq('id', id));
};

// Imported form responses: a visit whose source_ref is already stored is skipped.
export const importVisits = async (rows: (VisitFields & { patient_id: string; source_ref: string })[]) =>
  unwrap<null>(await supabase.from('patient_visits').upsert(rows, { onConflict: 'source_ref', ignoreDuplicates: true }));

export const loadPatientLog = async (limit = 100) => unwrap<PatientLogEntry[]>(await supabase
  .from('patient_access_log').select('*, profiles(full_name)').order('at', { ascending: false }).limit(limit));

export const importPatients = async (rows: PatientFields[]) =>
  rows.length ? unwrap<Patient[]>(await supabase.from('patients').insert(rows).select()) : [];

export const saveTreatment = async (patientId: string, fields: TreatmentFields, id?: string) => id
  ? unwrap<PatientTreatment>(await supabase.from('patient_treatments').update(fields).eq('id', id).select().single())
  : unwrap<PatientTreatment>(await supabase.from('patient_treatments').insert({ ...fields, patient_id: patientId }).select().single());

export const deleteTreatment = async (id: string) => unwrap<null>(await supabase.from('patient_treatments').delete().eq('id', id));

export const importTreatments = async (rows: (TreatmentFields & { patient_id: string; source_ref: string })[]) =>
  unwrap<null>(await supabase.from('patient_treatments').upsert(rows, { onConflict: 'source_ref', ignoreDuplicates: true }));

// Give imported patients the ID the follow-up form uses for them.
export const updatePatientRefs = async (id: string, fields: { patient_no?: string; feedback_link?: string }) =>
  unwrap<null>(await supabase.from('patients').update(fields).eq('id', id));

export const importFeedback = async (rows: (FeedbackFields & { patient_id: string; source_ref: string })[]) =>
  unwrap<null>(await supabase.from('patient_feedback').upsert(rows, { onConflict: 'source_ref', ignoreDuplicates: true }));

export const deleteFeedback = async (id: string) => unwrap<null>(await supabase.from('patient_feedback').delete().eq('id', id));

// Follow-up appointments from today on, soonest first.
export const loadUpcoming = async () => unwrap<PatientTreatment[]>(await supabase
  .from('patient_treatments').select('id, patient_id, next_appointment, next_step, patients(full_name, patient_no)')
  .gte('next_appointment', new Date().toLocaleDateString('en-CA')).order('next_appointment').limit(30));

// Stock bought in a period: every "Received" line, with its unit cost.
export const loadPurchases = async (from: Date, to: Date) => unwrap<Movement[]>(await supabase
  .from('stock_movements')
  .select('id, kind, quantity, unit_price, unit_cost, note, created_at, product_id, location_id, receipt_id, reverses, products(name, sku, unit), locations(name, currency), profiles(full_name)')
  .eq('kind', 'receive').gte('created_at', from.toISOString()).lt('created_at', to.toISOString()));

// ── Product photos ──
const PHOTOS = 'product-images';

// Shrink a phone photo before upload: at most 1000px on its longest side, JPEG.
async function shrink(file: File, max = 1000): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('Could not read that picture'))), 'image/jpeg', 0.85));
}

export async function uploadProductPhoto(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose a picture (JPEG, PNG or WebP).');
  const path = `${crypto.randomUUID()}.jpg`;
  unwrap(await supabase.storage.from(PHOTOS).upload(path, await shrink(file), { contentType: 'image/jpeg', cacheControl: '31536000' }));
  return supabase.storage.from(PHOTOS).getPublicUrl(path).data.publicUrl;
}

// Best effort: a photo left behind only takes a little space.
export async function removeProductPhoto(url: string | null | undefined): Promise<void> {
  const path = url?.split(`/${PHOTOS}/`)[1];
  if (path) await supabase.storage.from(PHOTOS).remove([decodeURIComponent(path)]);
}

// ── Special requests ──
export const loadRequests = async () => unwrap<SpecialRequest[]>(await supabase
  .from('special_requests').select('*, locations(name), request_payments(amount)')
  .order('created_at', { ascending: false }).limit(500));

export const loadRequest = async (id: string) => {
  const [r, p] = await Promise.all([
    supabase.from('special_requests').select('*, locations(name), profiles(full_name)').eq('id', id).maybeSingle(),
    supabase.from('request_payments').select('*, profiles(full_name)').eq('request_id', id).order('paid_on').order('created_at'),
  ]);
  return { request: unwrap<SpecialRequest | null>(r), payments: unwrap<RequestPayment[]>(p) };
};

export const saveRequest = async (fields: RequestFields, id?: string) => id
  ? unwrap<SpecialRequest>(await supabase.from('special_requests').update(fields).eq('id', id).select().single())
  : unwrap<SpecialRequest>(await supabase.from('special_requests').insert(fields).select().single());

export const setRequestStatus = async (id: string, status: SpecialRequest['status']) =>
  unwrap<null>(await supabase.from('special_requests').update({ status }).eq('id', id));

export const deleteRequest = async (id: string) => unwrap<null>(await supabase.from('special_requests').delete().eq('id', id));

export const addRequestPayment = async (p: Pick<RequestPayment, 'request_id' | 'amount' | 'paid_on' | 'method' | 'note'>) =>
  unwrap<null>(await supabase.from('request_payments').insert(p));

export const deleteRequestPayment = async (id: string) => unwrap<null>(await supabase.from('request_payments').delete().eq('id', id));

// Money received for requests in a period, for Profit.
export const loadRequestIncome = async (from: Date, to: Date) => unwrap<RequestPayment[]>(await supabase
  .from('request_payments').select('id, amount, paid_on, fx_rate, special_requests(location_id, currency)')
  .gte('paid_on', day(from)).lt('paid_on', day(to)));

// ── Patient files (private) ──
const PATIENT_FILES = 'patient-files';
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'];

export async function uploadPatientFile(patientId: string, visitId: string | null, file: File): Promise<void> {
  if (!ALLOWED.includes(file.type)) throw new Error(`${file.name}: only photos (JPEG, PNG, WebP, HEIC) and PDFs can be attached.`);
  // Large phone photos are reduced to 2000px, still sharp enough to read a lab sheet.
  const body: Blob = file.type.startsWith('image/') && file.type !== 'image/heic' && file.size > 1_500_000 ? await shrink(file, 2000) : file;
  const type = body === file ? file.type : 'image/jpeg';
  if (body.size > 10 * 1024 * 1024) throw new Error(`${file.name} is larger than 10 MB.`);
  const ext = type === 'application/pdf' ? 'pdf' : type.split('/')[1].replace('jpeg', 'jpg');
  const path = `${patientId}/${crypto.randomUUID()}.${ext}`;
  unwrap(await supabase.storage.from(PATIENT_FILES).upload(path, body, { contentType: type }));
  const { error } = await supabase.from('patient_files').insert({ patient_id: patientId, visit_id: visitId, path, name: file.name, mime_type: type, size_bytes: body.size });
  if (error) { await supabase.storage.from(PATIENT_FILES).remove([path]); throw error; }
}

// A link that works for two minutes, and the opening goes in the access log.
export async function patientFileUrl(f: PatientFile): Promise<string> {
  const [{ data, error }] = await Promise.all([
    supabase.storage.from(PATIENT_FILES).createSignedUrl(f.path, 120),
    supabase.rpc('log_file_open', { p_file: f.id }),
  ]);
  if (error || !data) throw error ?? new Error('Could not open the file');
  return data.signedUrl;
}

export async function deletePatientFile(f: PatientFile): Promise<void> {
  unwrap(await supabase.storage.from(PATIENT_FILES).remove([f.path]));
  unwrap(await supabase.from('patient_files').delete().eq('id', f.id));
}

// ── Undo (owner only): reversing entries, so the history still adds up ──
export const undoMovement = async (id: number, reason: string) =>
  unwrap<number>(await supabase.rpc('undo_movement', { p_movement: id, p_reason: reason }));
// Deletes a product or material with nothing real behind it (see delete_product), and its photo.
export async function deleteProduct(id: string): Promise<void> {
  const photo = unwrap<string | null>(await supabase.rpc('delete_product', { p_product: id }));
  if (photo) await removeProductPhoto(photo).catch(() => undefined);
}

export const undoProduction = async (id: string, reason: string) =>
  unwrap<null>(await supabase.rpc('undo_production', { p_run: id, p_reason: reason }));

// ── Formulas ──
export const loadFormulations = async () => unwrap<(Formulation & { formulation_ingredients: { percent: number }[] })[]>(await supabase
  .from('formulations').select('*, products(name, sku), formulation_ingredients(percent)')
  .order('code').order('version', { ascending: false }));

export async function loadFormulation(id: string): Promise<FullFormulation> {
  const f = unwrap<FullFormulation | null>(await supabase.from('formulations')
    .select('*, products(name, sku), formulation_ingredients(*), formulation_steps(*), formulation_signoffs(*)')
    .eq('id', id).maybeSingle());
  if (!f) throw new Error('Formula not found');
  f.formulation_ingredients.sort((a, b) => a.position - b.position);
  f.formulation_steps.sort((a, b) => a.position - b.position);
  return f;
}

export const saveFormulation = async (id: string | null, head: FormulaHead, ingredients: FormulaIngredient[], steps: FormulaStep[]) =>
  unwrap<string>(await supabase.rpc('save_formulation', { p_id: id, p_head: head, p_ingredients: ingredients, p_steps: steps }));
export const signFormulation = async (id: string, role: SignRole, name: string, designation: string, date: string) =>
  unwrap<null>(await supabase.rpc('sign_formulation', { p_id: id, p_role: role, p_name: name, p_designation: designation, p_date: date }));
export const unsignFormulation = async (id: string, role: SignRole) =>
  unwrap<null>(await supabase.rpc('unsign_formulation', { p_id: id, p_role: role }));
export const newFormulationVersion = async (id: string) =>
  unwrap<string>(await supabase.rpc('new_formulation_version', { p_id: id }));
export const deleteFormulation = async (id: string) =>
  unwrap<null>(await supabase.rpc('delete_formulation', { p_id: id }));
