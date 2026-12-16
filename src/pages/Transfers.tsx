import { useEffect, useState } from 'react';
import { closeTransfer, loadClosedTransfers } from '../data';
import { dateTime, friendlyError, num } from '../format';
import type { PageProps, Transfer } from '../types';

export default function Transfers({ transfers, locations, profile, isOwner, refresh, notify }: PageProps) {
  const [closed, setClosed] = useState<Transfer[] | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const name = (id: string) => locations.find((l) => l.id === id)?.name ?? '—';

  const loadClosed = () => loadClosedTransfers().then(setClosed).catch((e) => setErr(friendlyError(e)));
  useEffect(() => { loadClosed(); }, []);

  const act = async (t: Transfer, receive: boolean) => {
    if (busy) return;
    setBusy(t.id); setErr('');
    try {
      await closeTransfer(t.id, receive);
      notify(receive
        ? `${num(t.quantity)} ${t.products?.unit ?? ''} of ${t.products?.name} added to ${name(t.to_location_id)}`
        : `Transfer cancelled; stock is back at ${name(t.from_location_id)}`);
      await Promise.all([refresh(), loadClosed()]);
    } catch (e) { setErr(friendlyError(e)); }
    setBusy('');
  };

  const canReceive = (t: Transfer) => isOwner || t.to_location_id === profile.location_id;

  return (
    <>
      <h1 className="page-title">Transfers</h1>
      <p className="muted">Stock sent between stores. It leaves the sending store at once and is added to the receiving store when someone there taps “Arrived”.</p>
      {err && <p className="error">{err}</p>}

      <h2>In transit</h2>
      {transfers.length === 0 ? <p className="muted">Nothing on the way.</p> : (
        <ul className="list">
          {transfers.map((t) => (
            <li key={t.id} className="row static">
              <span className="row-main">
                <span className="name">{num(t.quantity)} {t.products?.unit} · {t.products?.name}</span>
                <span className="meta">{name(t.from_location_id)} → {name(t.to_location_id)} · sent {dateTime(t.sent_at)} by {t.sender?.full_name || '—'}{t.note ? ` · ${t.note}` : ''}</span>
              </span>
              <span className="actions tight">
                {canReceive(t) && <button className="small" disabled={!!busy} onClick={() => act(t, true)}>{busy === t.id ? '…' : 'Arrived'}</button>}
                {isOwner && <button className="ghost small" disabled={!!busy} onClick={() => act(t, false)}>Cancel</button>}
              </span>
            </li>
          ))}
        </ul>
      )}

      <h2>Recently completed</h2>
      {!closed ? <p className="muted">Loading…</p> : closed.length === 0 ? <p className="muted">None yet.</p> : (
        <div className="scroll">
          <table className="stack">
            <thead><tr><th>Product</th><th className="r">Qty</th><th>Route</th><th>Sent</th><th>Result</th></tr></thead>
            <tbody>
              {closed.map((t) => (
                <tr key={t.id}>
                  <td data-l="Product">{t.products?.name}</td>
                  <td data-l="Qty" className="r">{num(t.quantity)}</td>
                  <td data-l="Route">{name(t.from_location_id)} → {name(t.to_location_id)}</td>
                  <td data-l="Sent">{dateTime(t.sent_at)} · {t.sender?.full_name || '—'}</td>
                  <td data-l="Result">{t.status === 'received' ? 'Arrived' : 'Cancelled'} {dateTime(t.closed_at)} · {t.closer?.full_name || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
