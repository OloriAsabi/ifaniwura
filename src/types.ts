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
}

export interface Profile {
  id: string;
  full_name: string;
  // 'none': signed in, but no profile row is visible (not on the team).
  role: Role | 'none';
  location_id: string | null;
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
  locations: { name: string } | null;
  profiles: Named | null;
}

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
