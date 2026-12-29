import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { configured, supabase } from './supabase';
import { complianceAlertCount, loadAll } from './data';
import { friendlyError } from './format';
import Login, { SetPassword } from './pages/Login';
import Stock from './pages/Stock';
import Product from './pages/Product';
import Activity from './pages/Activity';
import Transfers from './pages/Transfers';
import Products from './pages/Products';
import Team from './pages/Team';
import Profit from './pages/Profit';
import Formulas from './pages/Formulas';
import Batches from './pages/Batches';
import Label from './pages/Label';
import Compliance from './pages/Compliance';
import Sell from './pages/Sell';
import Receipt from './pages/Receipt';
import Patients from './pages/Patients';
import Requests from './pages/Requests';
import Patient from './pages/Patient';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import ErrorBoundary from './ErrorBoundary';
import { BRAND } from './brand';
const mark = BRAND.mark;
import type { AppData, PageProps, Profile, RecipeLine, StockItem } from './types';

// An invite or password-reset email lands here with `type=invite|recovery` in
// the hash; supabase-js reads the token from it, and the person must then
// choose a password. Captured before anything rewrites the hash.
const arrivedToSetPassword = /type=(invite|recovery)/.test(location.hash);

const STORE_KEY = 'ifaniwura.store';
const remembered = () => { try { return localStorage.getItem(STORE_KEY) ?? ''; } catch { return ''; } };

// Light by default; the switch in the header remembers a choice of dark.
const THEME_KEY = 'ifaniwura.theme';
type Theme = 'light' | 'dark';
const savedTheme = (): Theme => { try { return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; } };

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [data, setData] = useState<AppData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [profileError, setProfileError] = useState('');
  const [toast, setToast] = useState('');
  const [mustSetPassword, setMustSetPassword] = useState(arrivedToSetPassword);
  const [storeId, setStoreIdState] = useState(remembered);

  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [theme, setTheme] = useState<Theme>(savedTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* private mode */ }
  }, [theme]);

  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data: d }) => setSession(d.session));
    const { data: d } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'PASSWORD_RECOVERY') setMustSetPassword(true);
    });
    return () => d.subscription.unsubscribe();
  }, []);

  const [profileTry, setProfileTry] = useState(0);
  useEffect(() => {
    if (!session) { setProfile(null); setProfileError(''); return; }
    supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle()
      .then(({ data: p, error }) => {
        // A database error is not the same as "not on the team": say what went wrong.
        if (error) { setProfileError(error.message); return; }
        setProfileError('');
        setProfile((p as Profile | null) ?? { id: session.user.id, role: 'none', full_name: '', location_id: null });
      });
  }, [session, profileTry]);

  const refresh = useCallback(async () => {
    try { setData(await loadAll()); setLoadError(''); }
    catch (e) { setLoadError(friendlyError(e)); }
  }, []);

  useEffect(() => {
    if (!profile || profile.role === 'none') return;
    refresh();
    // Another store may have sold something: refresh when the tab comes back.
    const onFocus = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [profile, refresh]);

  const isOwner = profile?.role === 'owner';
  // Health records: the owner, and staff the owner has allowed under Team.
  const canSeePatients = isOwner || !!profile?.can_see_patients;
  // Lab tests and certificates expired, expiring or waiting: shown on the tab.
  const [complianceDue, setComplianceDue] = useState(0);
  useEffect(() => {
    if (!isOwner) return;
    complianceAlertCount().then(setComplianceDue).catch(() => setComplianceDue(0));
  }, [isOwner, pathname]);
  // Staff always work in their own store; the owner picks one, or all.
  const known = (id: string) => !data || data.locations.some((l) => l.id === id);
  const effectiveStore = isOwner ? (known(storeId) ? storeId : '') : profile?.location_id ?? '';
  const setStoreId = (id: string) => { setStoreIdState(id); try { localStorage.setItem(STORE_KEY, id); } catch { /* private mode */ } };

  // Products with their count at each store and at the store being viewed.
  const stock = useMemo((): StockItem[] | null => {
    if (!data) return null;
    const per: Record<string, Record<string, number>> = {};
    for (const l of data.levels) (per[l.product_id] ??= {})[l.location_id] = Number(l.on_hand);
    const recipeOf: Record<string, RecipeLine[]> = {};
    for (const r of data.recipes) (recipeOf[r.product_id] ??= []).push({ material_id: r.material_id, quantity: Number(r.quantity) });
    return data.products.map((p) => {
      const perStore = per[p.id] ?? {};
      const recipe = recipeOf[p.id] ?? [];
      const total = Object.values(perStore).reduce((s, n) => s + n, 0);
      const on_hand = effectiveStore ? perStore[effectiveStore] ?? 0 : total;
      return { ...p, reorder_level: Number(p.reorder_level), perStore, total, on_hand, recipe, stock_value: on_hand * Number(p.cost_price) };
    });
  }, [data, effectiveStore]);

  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const notify = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 3500);
  }, []);

  // On a phone the tab bar scrolls sideways: keep the current tab in view.
  useEffect(() => {
    document.querySelector('.tabs a.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [pathname, profile]);

  if (!configured) return <Setup />;
  if (session === undefined) return <div className="center muted">Loading…</div>;
  if (!session) return <Login />;
  if (mustSetPassword) return <SetPassword onDone={() => { setMustSetPassword(false); navigate('/stock'); }} />;
  if (profileError) {
    const offline = /Failed to fetch|NetworkError|Load failed/i.test(profileError);
    return (
      <div className="center card narrow">
        <h1>{offline ? 'No connection' : 'Can\'t load your account'}</h1>
        {offline
          ? <p>The app couldn't reach the database. Check your internet (mobile data or Wi-Fi), then try again.</p>
          : <>
              <p>The database refused the request: <code>{profileError}</code></p>
              <p className="muted">If it says "permission denied", run the latest <code>supabase/schema.sql</code> in the Supabase SQL Editor, then reload.</p>
            </>}
        <div className="actions" style={{ justifyContent: 'center' }}>
          <button onClick={() => { setProfileError(''); setProfileTry((n) => n + 1); }}>Try again</button>
          <button className="ghost" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </div>
    );
  }
  if (!profile) return <div className="center muted">Loading your account…</div>;
  if (profile.role === 'none') return <NoAccess email={session.user.email ?? ''} />;
  if (!isOwner && !profile.location_id) return <NoAccess email={session.user.email ?? ''} noStore />;

  const locations = data?.locations ?? [];
  const store = locations.find((l) => l.id === effectiveStore) ?? null;
  const inTransit = data?.transfers ?? [];
  const toReceive = inTransit.filter((t) => isOwner || t.to_location_id === profile.location_id).length;
  const rates: PageProps['rates'] = Object.fromEntries((data?.rates ?? []).map((r) => [r.currency, Number(r.ngn_per_unit)]));
  const ctx: PageProps = { stock, rates, locations, store, storeId: effectiveStore, transfers: inTransit, refresh, notify, profile, isOwner };

  const tabs: [string, string][] = [
    ['stock', 'Stock'],
    ['sell', 'Sell'],
    ['transfers', toReceive ? `Transfers (${toReceive})` : 'Transfers'],
    ['requests', 'Requests'],
    ['batches', 'Batches'],
    ['activity', 'Activity'],
    ...(canSeePatients ? [['patients', 'Patients']] as [string, string][] : []),
    ...(isOwner ? [['profit', 'Profit'], ['products', 'Products'], ['formulas', 'Formulas'], ['compliance', complianceDue ? `Lab & certs (${complianceDue})` : 'Lab & certs'], ['team', 'Team']] as [string, string][] : []),
  ];
  const section = pathname.split('/')[1] || 'stock';
  const active = section === 'product' ? 'stock' : section === 'receipt' ? 'sell' : section;
  const ownerOnly = (el: JSX.Element) => (isOwner ? el : <Navigate to="/stock" replace />);
  const clinicOnly = (el: JSX.Element) => (canSeePatients ? el : <Navigate to="/stock" replace />);

  return (
    <>
      <header className="bar no-print">
        <div className="wrap bar-in">
          <Link className="brand" to="/stock"><img src={mark} alt="" width="40" height="34" />{BRAND.short} <span>Inventory</span></Link>
          {isOwner ? (
            <select className="store-pick" value={effectiveStore} onChange={(e) => setStoreId(e.target.value)} aria-label="Store">
              <option value="">All stores</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          ) : <span className="store-tag">{store?.name ?? ''}</span>}
          <button className="ghost small icon" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Use light theme' : 'Use dark theme'} title={theme === 'dark' ? 'Light theme' : 'Dark theme'}>{theme === 'dark' ? '☀' : '☾'}</button>
          <button className="ghost small signout" onClick={() => supabase.auth.signOut()}>Sign out</button>
          <nav className="tabs">
            {tabs.map(([k, l]) => <Link key={k} to={`/${k}`} className={active === k ? 'on' : ''} aria-current={active === k ? 'page' : undefined}>{l}</Link>)}
          </nav>
        </div>
      </header>
      {BRAND.demo && (
        <div className="demo-bar no-print">
          Demo with made-up sample data. Want this for your herbal business? <a href={BRAND.contactUrl} target="_blank" rel="noreferrer noopener">Contact us</a>
        </div>
      )}
      <main className="wrap">
        {loadError && <p className="error">{loadError} <button className="link" onClick={refresh}>Try again</button></p>}
        <ErrorBoundary resetKey={pathname}>
          <Routes>
            <Route path="/stock" element={<Stock {...ctx} />} />
            <Route path="/product/:id" element={<Product {...ctx} />} />
            <Route path="/product/:id/label" element={<Label {...ctx} />} />
            <Route path="/sell/:productId?" element={<Sell {...ctx} />} />
            <Route path="/receipt/:id" element={<Receipt />} />
            <Route path="/transfers" element={<Transfers {...ctx} />} />
            <Route path="/activity" element={<Activity {...ctx} />} />
            <Route path="/requests/:id?" element={<Requests {...ctx} />} />
            <Route path="/profit" element={ownerOnly(<Profit {...ctx} />)} />
            <Route path="/products/:id?" element={ownerOnly(<Products {...ctx} />)} />
            <Route path="/team" element={ownerOnly(<Team {...ctx} />)} />
            <Route path="/formulas/:id?/:mode?" element={ownerOnly(<Formulas {...ctx} />)} />
            <Route path="/compliance/:id?" element={ownerOnly(<Compliance {...ctx} />)} />
            <Route path="/batches/:id?/:mode?" element={<Batches {...ctx} />} />
            <Route path="/patients" element={clinicOnly(<Patients {...ctx} />)} />
            <Route path="/patients/:id" element={clinicOnly(<Patient {...ctx} />)} />
            <Route path="*" element={<Navigate to="/stock" replace />} />
          </Routes>
        </ErrorBoundary>
      </main>
      {toast && <div className="toast no-print" role="status">{toast}</div>}
    </>
  );
}

function Setup() {
  return (
    <div className="center card narrow">
      <h1>Almost there</h1>
      <p>This app has no database settings yet. Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in Netlify under Site configuration → Environment variables (or in a local <code>.env</code> file), then redeploy.</p>
    </div>
  );
}

function NoAccess({ email, noStore = false }: { email: string; noStore?: boolean }) {
  return (
    <div className="center card narrow">
      <h1>{noStore ? 'No store yet' : 'No access yet'}</h1>
      <p>{noStore
        ? `You are signed in as ${email}. Ask the owner to assign you to a store under Team, then reload this page.`
        : `You are signed in as ${email}, but this account has not been added to the team. Ask the owner to invite you.`}</p>
      <button onClick={() => supabase.auth.signOut()}>Sign out</button>
    </div>
  );
}
