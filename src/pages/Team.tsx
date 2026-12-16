import { useEffect, useState } from 'react';
import { loadTeam, updateProfile } from '../data';
import { dateTime, friendlyError } from '../format';
import type { PageProps, Profile } from '../types';

export default function Team({ profile, locations, notify }: PageProps) {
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
        <p className="muted small">Staff record stock received, sales, returns, damage and transfers at their own store only. Owners work at every store, manage products and people, set opening stock and correct counts. Nobody can edit or delete a recorded entry; mistakes are fixed with a count correction, so the history always adds up.</p>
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
                  <span className="meta">{p.role === 'owner' ? 'Owner · all stores' : 'Staff'} · joined {dateTime(p.created_at)}</span>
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
    </>
  );
}
