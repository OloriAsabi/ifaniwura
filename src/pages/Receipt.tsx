import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { loadReceipt } from '../data';
import { dateTime, friendlyError, money, num, paymentLabel, receiptNo, whatsappLink } from '../format';
import type { FullReceipt } from '../types';
import { BRAND } from '../brand';
const logo = BRAND.logo;
import { receiptImage } from '../receiptImage';

const COMPANY = BRAND.company;

// Plain text of a receipt, for WhatsApp.
function asText(r: FullReceipt, no: string) {
  const store = r.locations;
  const lines = r.stock_movements.map((m) => {
    const q = -m.quantity;
    return `${num(q)} × ${m.products?.name ?? 'Item'} @ ${money(m.unit_price, r.currency)} = ${money(q * m.unit_price, r.currency)}`;
  });
  return [
    `*${COMPANY.toUpperCase()}*`,
    [store?.name, store?.address].filter(Boolean).join(' · '),
    `Receipt ${no} · ${dateTime(r.created_at)}`,
    '',
    ...lines,
    '',
    `*Total: ${money(r.total, r.currency)}*`,
    `Paid by ${paymentLabel(r.payment_method).toLowerCase()}`,
    '',
    store?.receipt_footer || 'Thank you for your purchase.',
  ].join('\n');
}

export default function Receipt() {
  const { id = '' } = useParams();
  const [r, setR] = useState<FullReceipt | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    setR(null); setErr('');
    loadReceipt(id).then(setR).catch((e) => setErr(friendlyError(e)));
  }, [id]);

  const no = r ? receiptNo(r.number, r.locations?.name) : '';

  // "Save as PDF" names the file after the page title.
  useEffect(() => {
    if (!no) return;
    const before = document.title;
    document.title = `${COMPANY} receipt ${no}`;
    return () => { document.title = before; };
  }, [no]);

  // The picture is made as soon as the receipt loads, so tapping Share opens
  // the phone's share menu at once (phones refuse it after a long wait).
  const [file, setFile] = useState<File | null>(null);
  const [shareMsg, setShareMsg] = useState('');
  useEffect(() => {
    setFile(null);
    if (!r) return;
    let live = true;
    receiptImage(r, no, COMPANY, logo)
      .then((b) => { if (live) setFile(new File([b], `${COMPANY} receipt ${no}.png`, { type: 'image/png' })); })
      .catch(() => {});
    return () => { live = false; };
  }, [r, no]);

  const shareImage = async () => {
    if (!file) return;
    setShareMsg('');
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: `Receipt ${no}` });
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setShareMsg('Could not open sharing. Try again, or use Save picture.');
      }
      return;
    }
    saveImage();
    setShareMsg('This device can’t share pictures from the browser, so the picture was saved. Attach it in WhatsApp.');
  };
  const saveImage = () => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url; a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  const canShareFiles = typeof navigator !== 'undefined' && !!navigator.canShare && !!file && navigator.canShare({ files: [file] });

  if (err) return <p className="error pad">{err} <Link to="/sell">Back to Sell</Link></p>;
  if (!r) return <p className="muted pad">Loading receipt…</p>;

  const store = r.locations;
  const items = r.stock_movements;

  return (
    <>
      <div className="no-print">
        <p><Link to="/sell">← Sell</Link></p>
        <div className="actions">
          <button onClick={shareImage} disabled={!file}>{file ? (canShareFiles ? 'Share receipt picture' : 'Save receipt picture') : 'Preparing picture…'}</button>
          {canShareFiles && <button className="ghost" onClick={saveImage}>Save picture</button>}
          <button className="ghost" onClick={() => print()}>Print or save as PDF</button>
          <a className="button ghost" href={whatsappLink(r.customer_phone, asText(r, no), r.currency)} target="_blank" rel="noreferrer">
            {r.customer_phone ? `Text to ${r.customer_name || r.customer_phone} on WhatsApp` : 'Send as text on WhatsApp'}
          </a>
          <Link className="button ghost" to="/sell">New sale</Link>
        </div>
        <p className="muted small">
          {canShareFiles
            ? `Share receipt picture opens your phone’s share menu: choose WhatsApp, then ${r.customer_name || 'the customer'}.`
            : 'On a computer the picture is saved to Downloads; attach it in WhatsApp. On a phone, Share opens WhatsApp directly.'}
        </p>
        {shareMsg && <p className="error">{shareMsg}</p>}
      </div>

      <article className="receipt" aria-label={`Receipt ${no}`}>
        <header className="letterhead">
          <img src={logo} alt={COMPANY} width="120" height="134" />
          <div>
            {store?.address && <p>{store.address}</p>}
            {store?.phone && <p>Tel: {store.phone}</p>}
            {store?.letterhead && <p>{store.letterhead}</p>}
          </div>
        </header>

        <h1>Receipt</h1>
        <dl className="receipt-facts">
          <div><dt>Receipt no.</dt><dd>{no}</dd></div>
          <div><dt>Date</dt><dd>{dateTime(r.created_at)}</dd></div>
          <div><dt>Store</dt><dd>{store?.name ?? '—'}</dd></div>
          <div><dt>Served by</dt><dd>{r.profiles?.full_name || '—'}</dd></div>
          {r.customer_name && <div><dt>Customer</dt><dd>{r.customer_name}</dd></div>}
          {r.customer_phone && <div><dt>Phone</dt><dd>{r.customer_phone}</dd></div>}
        </dl>

        <table className="receipt-items">
          <thead><tr><th>Item</th><th className="r">Qty</th><th className="r">Price</th><th className="r">Amount</th></tr></thead>
          <tbody>
            {items.map((m, i) => (
              <tr key={i}>
                <td>{m.products?.name ?? 'Item'}{m.products?.sku ? <small> · {m.products.sku}</small> : null}</td>
                <td className="r">{num(-m.quantity)}</td>
                <td className="r">{money(m.unit_price, r.currency)}</td>
                <td className="r">{money(-m.quantity * m.unit_price, r.currency)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={3}>Total</td><td className="r">{money(r.total, r.currency)}</td></tr>
          </tfoot>
        </table>
        <p className="receipt-paid">Paid by {paymentLabel(r.payment_method).toLowerCase()}</p>
        {r.note && <p className="receipt-note">{r.note}</p>}
        <footer>{store?.receipt_footer || 'Thank you for your purchase.'}</footer>
      </article>
    </>
  );
}
