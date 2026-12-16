import { supabase } from './supabase';
import type {
  AppData, Currency, Expense, FullReceipt, Location, Movement, PaymentMethod, Receipt, SaleLine, NewExpense, NewMovement, Product,
  ProductionRun, ProfitLine, Profile, RecipeLine, Transfer,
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
    .select('id, kind, quantity, unit_price, unit_cost, note, created_at, product_id, location_id, receipt_id, products(name, sku, unit), locations(name, currency), profiles(full_name)')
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

export const updateProfile = async (id: string, fields: Partial<Pick<Profile, 'full_name' | 'role' | 'location_id'>>) =>
  unwrap<null>(await supabase.from('profiles').update(fields).eq('id', id));

export const recordProduction = async ({ productId, locationId, quantity, labour, other, note }: {
  productId: string; locationId: string; quantity: number; labour: number; other: number; note: string;
}) => unwrap<string>(await supabase.rpc('record_production', { p_product: productId, p_location: locationId, p_quantity: quantity, p_labour: labour, p_other: other, p_note: note }));

export const setRecipe = async (productId: string, lines: RecipeLine[]) =>
  unwrap<null>(await supabase.rpc('set_recipe', { p_product: productId, p_lines: lines }));

export const loadProduction = async (productId: string) => unwrap<ProductionRun[]>(await supabase
  .from('production_runs').select('*, locations(name), profiles(full_name)')
  .eq('product_id', productId).order('created_at', { ascending: false }).limit(20));

export const loadProfit = async (from: Date, to: Date) =>
  unwrap<ProfitLine[]>(await supabase.rpc('profit_lines', { p_from: from.toISOString(), p_to: to.toISOString() }));

// Expenses carry a date, not a time: compare against local calendar days.
const day = (d: Date) => d.toLocaleDateString('en-CA');
export const loadExpenses = async (from: Date, to: Date) => unwrap<Expense[]>(await supabase
  .from('expenses').select('*, locations(name)')
  .gte('spent_on', day(from)).lt('spent_on', day(to)).order('spent_on', { ascending: false }));

export const saveExpense = async (e: NewExpense) => unwrap<Expense>(await supabase.from('expenses').insert(e).select().single());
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
