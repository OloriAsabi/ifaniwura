import { supabase } from './supabase';

const unwrap = ({ data, error }) => { if (error) throw error; return data; };

export async function loadAll() {
  const [products, locations, levels, transfers] = await Promise.all([
    supabase.from('products').select('*').order('name'),
    supabase.from('locations').select('*').eq('active', true).order('created_at'),
    supabase.from('stock_levels').select('*'),
    supabase.from('transfers')
      .select('*, products(name, sku, unit), sender:profiles!transfers_sent_by_fkey(full_name)')
      .eq('status', 'in_transit').order('sent_at', { ascending: false }),
  ].map((p) => p.then(unwrap)));
  return { products, locations, levels, transfers };
}

export const loadMovements = async ({ productId, locationId, limit = 200 } = {}) => {
  let q = supabase
    .from('stock_movements')
    .select('id, kind, quantity, unit_price, note, created_at, product_id, location_id, products(name, sku, unit), locations(name, currency), profiles(full_name)')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (productId) q = q.eq('product_id', productId);
  if (locationId) q = q.eq('location_id', locationId);
  return unwrap(await q);
};

export const loadClosedTransfers = async () => unwrap(await supabase
  .from('transfers')
  .select('*, products(name, sku, unit), sender:profiles!transfers_sent_by_fkey(full_name), closer:profiles!transfers_closed_by_fkey(full_name)')
  .neq('status', 'in_transit').order('closed_at', { ascending: false }).limit(50));

export const recordMovement = async (m) =>
  unwrap(await supabase.from('stock_movements').insert(m).select().single());

export const sendTransfer = async ({ productId, from, to, quantity, note }) =>
  unwrap(await supabase.rpc('send_transfer', { p_product: productId, p_from: from, p_to: to, p_quantity: quantity, p_note: note }));

export const closeTransfer = async (id, receive) =>
  unwrap(await supabase.rpc('close_transfer', { p_transfer: id, p_receive: receive }));

export const saveProduct = async (p) => {
  const { id, ...fields } = p;
  return id
    ? unwrap(await supabase.from('products').update(fields).eq('id', id).select().single())
    : unwrap(await supabase.from('products').insert(fields).select().single());
};

export const loadTeam = async () =>
  unwrap(await supabase.from('profiles').select('*').order('created_at'));

export const updateProfile = async (id, fields) =>
  unwrap(await supabase.from('profiles').update(fields).eq('id', id));
