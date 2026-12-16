import type { Currency, Location, MovementKind, PaymentMethod, Product, StockItem } from './types';

const formatter = (cur: Currency, digits: number) =>
  new Intl.NumberFormat(cur === 'GBP' ? 'en-GB' : 'en-NG', { style: 'currency', currency: cur, maximumFractionDigits: digits });
const fmts: Partial<Record<Currency, Intl.NumberFormat>> = {};
const wholeFmts: Partial<Record<Currency, Intl.NumberFormat>> = {};
const count = new Intl.NumberFormat('en-NG', { maximumFractionDigits: 3 });
const when = new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' });

type Numeric = number | string | null | undefined;

export const money = (n: Numeric, cur: Currency = 'NGN') => (fmts[cur] ??= formatter(cur, 2)).format(Number(n) || 0);
// Whole naira/pounds, for headline figures where kobo only add width.
export const moneyWhole = (n: Numeric, cur: Currency = 'NGN') => (wholeFmts[cur] ??= formatter(cur, 0)).format(Math.round(Number(n) || 0));
export const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—');
export const symbol = (cur: Currency = 'NGN') => (cur === 'GBP' ? '£' : cur === 'USD' ? '$' : cur === 'EUR' ? '€' : '₦');
export const num = (n: Numeric) => count.format(Number(n) || 0);
export const dateTime = (s: string | null | undefined) => (s ? when.format(new Date(s)) : '—');

interface KindInfo {
  label: string;
  /** The button that opens its form; system kinds have none. */
  verb?: string;
  /** +1 adds stock, −1 removes it, 0 the person chooses (adjust). */
  sign: 1 | -1 | 0;
  /** Whether non-owners may record it. */
  staff?: boolean;
  /** Written only by the database's own functions. */
  system?: boolean;
}

export const KINDS: Record<MovementKind, KindInfo> = {
  receive: { label: 'Received', verb: 'Receive stock', sign: 1, staff: true },
  sale: { label: 'Sold', verb: 'Record sale', sign: -1, staff: true },
  return: { label: 'Returned', verb: 'Customer return', sign: 1, staff: true },
  damage: { label: 'Damaged / lost', verb: 'Damaged or lost', sign: -1, staff: true },
  adjust: { label: 'Count adjustment', verb: 'Adjust count', sign: 0, staff: false },
  opening: { label: 'Opening stock', verb: 'Opening stock', sign: 1, staff: false },
  transfer_out: { label: 'Sent to another store', sign: -1, system: true },
  transfer_in: { label: 'Arrived from transfer', sign: 1, system: true },
  produce: { label: 'Made', sign: 1, system: true },
  consume: { label: 'Used in production', sign: -1, system: true },
};

export const kindEntries = Object.entries(KINDS) as [MovementKind, KindInfo][];

// Materials are bought, used, lost or corrected; never sold to a customer.
// Sales are not here: they go through the Sell screen so each one gets a receipt.
export const kindsFor = (item: Pick<Product, 'kind'>, isOwner: boolean) => kindEntries.filter(([k, v]) =>
  !v.system && k !== 'sale' && (v.staff || isOwner) && !(item.kind === 'material' && k === 'return'));

// Products are counted in whole items; materials (metres, litres) may be part-used.
export const wholeOnly = (item: Pick<Product, 'kind'>) => item.kind !== 'material';
export const qty = (n: Numeric, item: Pick<Product, 'unit'>) => `${num(n)} ${item.unit}`;

// Sale price for a store: the UK sells at the £ price, everyone else at ₦.
export const priceFor = (p: Product, cur: Currency) => (cur === 'GBP' ? p.sell_price_gbp : p.sell_price);

// Low means at or below the reorder level at a store that carries the item
// (has ever had a movement there). A store that never stocked it is not "low".
export const lowStores = (p: StockItem, locations: Location[]) =>
  !p.active ? [] : locations.filter((l) => l.id in p.perStore && p.perStore[l.id] <= p.reorder_level);

// ── Receipts ──
// LAG-00012: the store's first three letters and its own running number.
export const receiptNo = (number: number, storeName = '') =>
  `${(storeName.replace(/[^a-z]/gi, '').slice(0, 3) || 'RCT').toUpperCase()}-${String(number).padStart(5, '0')}`;

export const PAYMENTS: [PaymentMethod, string][] = [
  ['cash', 'Cash'], ['transfer', 'Bank transfer'], ['card', 'Card / POS'], ['other', 'Other'],
];
export const paymentLabel = (p: PaymentMethod) => PAYMENTS.find(([k]) => k === p)?.[1] ?? p;

// A wa.me link: a local number (0803…, 07…) gets the store's country code.
export function whatsappLink(phone: string, text: string, cur: Currency): string {
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = (cur === 'GBP' ? '44' : '234') + digits.slice(1);
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function friendlyError(err: unknown): string {
  const msg = (err as { message?: string } | null)?.message || String(err || 'Something went wrong');
  if (/Not enough stock|own store|only products are sold|whole numbers|Enter a price|at least one item|receiving store|Only the owner|already|Only a finished|archived|cannot be negative|recipe|Remove .* from recipes/i.test(msg)) return msg;
  if (/duplicate key.*sku/i.test(msg)) return 'Another product already uses that SKU.';
  if (/row-level security/i.test(msg)) return 'Your account is not allowed to do that here. Ask the owner.';
  if (/Invalid login credentials/i.test(msg)) return 'Wrong email or password.';
  if (/Failed to fetch|NetworkError/i.test(msg)) return 'No connection. Check your internet and try again.';
  return msg;
}
