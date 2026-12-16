import { useEffect, useState, type FormEvent } from 'react';
import { loadTeam, saveLetterhead, updateProfile, type Letterhead } from '../data';
import { dateTime, friendlyError } from '../format';
import type { Location, PageProps, Profile } from '../types';

export default function Team({ profile, locations, notify, refresh }: PageProps) {
  const [team, setTeam] = useState<Profile[] | null>(null);
  const [err, setErr] = useState('');

  const load = () => loadTeam().then(setTeam).catch((e) => setErr(friendlyError(e)));
  useEffect(() => { load(); }, []);

  const change = async (p: Profile, fields: Parameters<typeof updateProfile>[1], msg: string) => {
    setErr('');
    try { await updateProfile(p.id, fields); notify(msg); load(); }
    catch (e) { setErr(friendlyError(e)); }
  };

  return (
    <>
      <h1 className="page-title">Team</h1>
      <div className="card">
        <h2>Adding staff</h2>
        <ol>
          <li>In Supabase, open <b>Authentication → Users → Invite user</b> and enter their email.</li>
          <li>They open the email, set a password and their name.</li>
          <li>They appear below: choose their store. Until then they can’t record anything.</li>
        </ol>
        <p className="muted small">Staff record stock received, sales, returns, damage and transfers at their own store only. Owners work at every store, manage products and people, set opening stock and correct counts. Patient records are open only to owners and staff you mark “Patients: allowed”. Nobody can edit or delete a recorded entry; mistakes are fixed with a count correction, so the history always adds up.</p>
      </div>
      {err && <p className="error">{err}</p>}
      {!team ? <p className="muted">Loading…</p> : (
        <ul className="list">
          {team.map((p) => {
            const me = p.id === profile.id;
            const who = p.full_name || 'This person';
            return (
              <li key={p.id} className="row static wrap-row">
                <span className="row-main">
                  <span className="name">{p.full_name || 'No name yet'}{me ? ' (you)' : ''}</span>
                  <span className="meta">{p.role === 'owner' ? 'Owner · all stores' : 'Staff'}{p.role === 'staff' && p.can_see_patients ? ' · sees patients' : ''} · joined {dateTime(p.created_at)}</span>
                </span>
                <span className="actions tight">
                  {p.role === 'staff' && (
                    <select
                      value={p.location_id ?? ''}
                      aria-label={`Store for ${who}`}
                      className={p.location_id ? '' : 'needs'}
                      onChange={(e) => change(p, { location_id: e.target.value || null }, `${who} now works at ${locations.find((l) => l.id === e.target.value)?.name ?? 'no store'}`)}>
                      <option value="">No store (can’t record)</option>
                      {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                  )}
                  {p.role === 'staff' && (
                    <button className={p.can_see_patients ? 'small' : 'ghost small'} aria-pressed={!!p.can_see_patients}
                      title="Patient records are health information: allow only staff who care for patients."
                      onClick={() => change(p, { can_see_patients: !p.can_see_patients }, p.can_see_patients ? `${who} can no longer see patients` : `${who} can now see patient records`)}>
                      {p.can_see_patients ? 'Patients: allowed' : 'Patients: no access'}
                    </button>
                  )}
                  {!me && (
                    <button className="ghost small" onClick={() => change(p, { role: p.role === 'owner' ? 'staff' : 'owner' }, `${who} is now ${p.role === 'owner' ? 'staff' : 'an owner'}`)}>
                      {p.role === 'owner' ? 'Make staff' : 'Make owner'}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <h2>Receipt letterhead</h2>
      <p className="muted small">Printed under the Ifaniwura logo on each store's receipts.</p>
      {locations.map((l) => <LetterheadForm key={l.id} store={l} onSaved={async (msg) => { notify(msg); await refresh(); }} />)}
    </>
  );
}

function LetterheadForm({ store, onSaved }: { store: Location; onSaved: (msg: string) => Promise<void> }) {
  const initial: Letterhead = { address: store.address ?? '', phone: store.phone ?? '', letterhead: store.letterhead ?? '', receipt_footer: store.receipt_footer ?? '' };
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const changed = (Object.keys(f) as (keyof Letterhead)[]).some((k) => f[k].trim() !== initial[k]);
  const set = (k: keyof Letterhead) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      await saveLetterhead(store.id, { address: f.address.trim(), phone: f.phone.trim(), letterhead: f.letterhead.trim(), receipt_footer: f.receipt_footer.trim() });
      await onSaved(`Saved the ${store.name} letterhead`);
    } catch (e2) { setErr(friendlyError(e2)); }
    setBusy(false);
  };

  return (
    <form className="card" onSubmit={save}>
      <h3>{store.name}</h3>
      <div className="grid2">
        <label>Address<input value={f.address} onChange={set('address')} placeholder="Shop address" /></label>
        <label>Phone<input type="tel" value={f.phone} onChange={set('phone')} /></label>
        <label>Email, website or RC number<input value={f.letterhead} onChange={set('letterhead')} placeholder="hello@… · ifaniwura.com · RC 1234567" /></label>
        <label>Closing line<input value={f.receipt_footer} onChange={set('receipt_footer')} placeholder="Thank you for your purchase." /></label>
      </div>
      {err && <p className="error">{err}</p>}
      <button className="small" disabled={busy || !changed}>{busy ? 'Saving…' : 'Save'}</button>
    </form>
  );
}
