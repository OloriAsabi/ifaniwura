// Product sticker designer: the owner sets what the label says and its look;
// anyone on the team picks a batch and prints a sheet of stickers or saves
// one as a picture for a printer.
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { loadLabel, loadLabelSources, removeProductPhoto, saveLabel, uploadProductPhoto } from '../data';
import { friendlyError } from '../format';
import { drawLabel, loadImage, type LabelArt } from '../labelImage';
import { barcodeOk, barcodeSvg } from '../barcode';
import type { PageProps, ProductLabel } from '../types';
import { BRAND } from '../brand';
const logo = BRAND.logo;

const COMPANY = BRAND.company;
const RC = BRAND.rc; // company registration number, printed with the manufacturer's name
const ARTS: [LabelArt, string][] = [
  ['leaf', 'Leaves'], ['root', 'Roots'], ['honey', 'Honeycomb'], ['drop', 'Oil drop'], ['flower', 'Flower'], ['photo', 'My photo'], ['none', 'Logo only'],
];
const SIZES: [string, string][] = [
  ['90x50', '90 × 50 mm (bottle wrap)'], ['100x70', '100 × 70 mm (large jar)'], ['70x45', '70 × 45 mm (small bottle)'],
  ['60x40', '60 × 40 mm (sachet, small jar)'], ['50x70', '50 × 70 mm (tall, upright)'],
];
const COLOURS: [string, string][] = [['#12512b', 'Forest green'], ['#6b3a1e', 'Earth brown'], ['#b7791f', 'Honey gold'], ['#7a1f3d', 'Wine'], ['#1f3a6b', 'Indigo'], ['#2b2b2b', 'Charcoal']];

// "24 months" / "2 years" → months
const shelfMonths = (s: string) => { const m = s.match(/(\d+(?:\.\d+)?)\s*(y|m)/i); return m ? Math.round(Number(m[1]) * (/^y/i.test(m[2]) ? 12 : 1)) : 0; };
const ddmmyyyy = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');

export default function Label({ stock, locations, isOwner, notify }: PageProps) {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const product = stock?.find((p) => p.id === id);
  const [label, setLabel] = useState<ProductLabel | null>(null);
  const [saved, setSaved] = useState('');
  const [sources, setSources] = useState<Awaited<ReturnType<typeof loadLabelSources>> | null>(null);
  const [batchId, setBatchId] = useState(params.get('batch') ?? '');
  const [batchNo, setBatchNo] = useState('');
  const [made, setMade] = useState('');
  const [expiry, setExpiry] = useState('');
  const [copies, setCopies] = useState('12');
  const [showBar, setShowBar] = useState(true);
  const [preview, setPreview] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Load the saved label, or start one from what the formula knows.
  useEffect(() => {
    if (!id) return;
    Promise.all([loadLabel(id), loadLabelSources(id)]).then(([l, src]) => {
      setSources(src);
      const ingr = src.formula ? [...src.formula.formulation_ingredients].sort((a, b) => b.percent - a.percent)
        .map((i) => (i.scientific_name ? `${i.name} (${i.scientific_name})` : i.name)).join(', ') : '';
      const start: ProductLabel = l ?? {
        product_id: id, display_name: '', tagline: '', net_content: '', directions: '', warnings: 'Keep out of reach of children.',
        storage: src.formula?.storage || 'Store in a cool, dry place below 30°C, away from direct sunlight.',
        nafdac_no: '', address: locations[0]?.address ?? '', ingredients: ingr, art: 'leaf', image_url: null, colour: '#12512b', size: '90x50',
      };
      setLabel(start);
      setSaved(l ? JSON.stringify(l) : '');
    }).catch((e) => setErr(friendlyError(e)));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Batch picked: fill its number and dates.
  useEffect(() => {
    const b = sources?.batches.find((x) => x.id === batchId);
    if (!b) return;
    setBatchNo(b.batch_no); setMade(b.manufactured_on); setExpiry(b.expiry_on ?? '');
  }, [batchId, sources]);
  // Typed manufacture date with no expiry: suggest one from the shelf life.
  useEffect(() => {
    const m = shelfMonths(sources?.formula?.shelf_life ?? '');
    if (made && !expiry && m) { const d = new Date(made + 'T00:00:00'); d.setMonth(d.getMonth() + m); d.setDate(d.getDate() - 1); setExpiry(d.toLocaleDateString('en-CA')); }
  }, [made]); // eslint-disable-line react-hooks/exhaustive-deps

  const [wMm, hMm] = (label?.size ?? '90x50').split('x').map(Number);
  const sku = (product?.sku ?? '').trim();
  const skuOk = barcodeOk(sku);
  const drawKey = JSON.stringify([label, batchNo, made, expiry, product?.name, product?.image_url, showBar, sku]);

  // Redraw the preview (lightly debounced while typing).
  const [logoImg, setLogoImg] = useState<Awaited<ReturnType<typeof loadImage>>>(null);
  const [photo, setPhoto] = useState<Awaited<ReturnType<typeof loadImage>>>(null);
  useEffect(() => { loadImage(logo).then(setLogoImg); }, []);
  const photoUrl = label?.image_url || product?.image_url || '';
  useEffect(() => { loadImage(photoUrl).then(setPhoto); }, [photoUrl]);

  const build = () => drawLabel({
    company: COMPANY, rc: RC, name: label!.display_name || product!.name, tagline: label!.tagline, net: label!.net_content,
    ingredients: label!.ingredients, directions: label!.directions, warnings: label!.warnings, storage: label!.storage,
    nafdac: label!.nafdac_no, address: label!.address, batchNo, made: ddmmyyyy(made), expiry: ddmmyyyy(expiry), barcode: showBar && skuOk ? sku : '',
    art: label!.art, photo, logo: logoImg, colour: label!.colour, wMm, hMm,
  });
  useEffect(() => {
    if (!label || !product) return;
    const t = setTimeout(() => { build().then((c) => setPreview(c.toDataURL('image/png'))).catch((e) => setErr(friendlyError(e))); }, 250);
    return () => clearTimeout(t);
  }, [drawKey, logoImg, photo]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof ProductLabel>(k: K, v: ProductLabel[K]) => setLabel((l) => (l ? { ...l, [k]: v } : l));
  const dirty = !!label && JSON.stringify(label) !== saved;
  const n = Math.max(1, Math.min(200, Math.round(Number(copies) || 1)));
  // How many fit on an A4 sheet (186 × 273 mm printable, 2 mm gaps).
  const perSheet = useMemo(() => Math.max(1, Math.floor(188 / (wMm + 2)) * Math.floor(275 / (hMm + 2))), [wMm, hMm]);

  const save = async () => {
    if (!label) return;
    setBusy(true); setErr('');
    try { await saveLabel(label); setSaved(JSON.stringify(label)); notify('Label saved'); } catch (e) { setErr(friendlyError(e)); }
    setBusy(false);
  };
  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f || !label) return;
    setBusy(true); setErr('');
    try {
      const url = await uploadProductPhoto(f);
      const old = label.image_url;
      const next = { ...label, image_url: url, art: 'photo' as const };
      setLabel(next); await saveLabel(next); setSaved(JSON.stringify(next));
      if (old) removeProductPhoto(old);
      notify('Plant photo added');
    } catch (e2) { setErr(friendlyError(e2)); }
    setBusy(false);
  };
  const savePicture = async () => {
    const c = await build();
    c.toBlob((b) => {
      if (!b) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = `${(label?.display_name || product!.name).replace(/[^\w-]+/g, '-')}${batchNo ? `-${batchNo}` : ''}-label.png`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, 'image/png');
  };

  const download = (blob: Blob, name: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const fileBase = () => (label?.display_name || product!.name).replace(/[^\w-]+/g, '-');
  // All the label wording as plain text, to paste into Canva, Word or a message to a designer.
  const labelText = () => {
    const l = label!;
    return [
      COMPANY.toUpperCase(), l.display_name || product!.name, l.tagline || null, l.net_content || null, '',
      l.ingredients && `INGREDIENTS: ${l.ingredients}`, l.directions && `DIRECTIONS / HOW TO USE: ${l.directions}`,
      l.warnings && `CAUTION: ${l.warnings}`, l.storage && `STORAGE: ${l.storage}`, '',
      `Batch No: ${batchNo || '________'}   MFD: ${ddmmyyyy(made) || '________'}   EXP: ${ddmmyyyy(expiry) || '________'}`,
      `NAFDAC Reg. No: ${l.nafdac_no || '________'}`, sku && `Barcode / SKU: ${sku}`,
      `Manufactured by ${[COMPANY, RC, l.address].filter(Boolean).join(', ')}`,
    ].filter((x): x is string => typeof x === 'string').join('\n').replace(/\n{3,}/g, '\n\n');
  };
  const copyText = async () => {
    try { await navigator.clipboard.writeText(labelText()); notify('Label wording copied'); }
    catch { download(new Blob([labelText()], { type: 'text/plain' }), `${fileBase()}-label-text.txt`); }
  };

  if (!stock) return <p className="muted pad">Loading…</p>;
  if (!product) return <p className="error pad">Product not found. <Link to="/stock">All stock</Link></p>;
  if (!label) return <p className="muted pad">{err || 'Loading label…'}</p>;

  return (
    <>
      <div className="no-print">
        <p><Link to={`/product/${product.id}`}>← {product.name}</Link></p>
        <h1>Label for {product.name}</h1>
        {!sources?.formula && <p className="privacy">This product has no formula linked to it, so ingredients aren’t filled in for you. Type them below, or link a formula to this product (Formulas → Edit → Product it makes).</p>}
        {err && <p className="error">{err}</p>}

        <div className="label-layout">
          <section className="card label-preview">
            <h2>Preview</h2>
            {preview ? <img src={preview} alt="Label preview" style={{ aspectRatio: `${wMm} / ${hMm}` }} /> : <p className="muted">Drawing…</p>}
            <p className="muted small">Actual size {wMm} × {hMm} mm, drawn at 300 dpi for sharp printing.</p>

            <h3>Batch on this print</h3>
            <div className="grid2">
              {sources && sources.batches.length > 0 && (
                <label className="span2">From a batch record
                  <select value={batchId} onChange={(e) => setBatchId(e.target.value)}>
                    <option value="">Type them in instead</option>
                    {sources.batches.map((b) => <option key={b.id} value={b.id}>{b.batch_no} · made {ddmmyyyy(b.manufactured_on)}{b.status !== 'released' ? ` (${b.status})` : ''}</option>)}
                  </select>
                </label>
              )}
              <label>Batch no.<input value={batchNo} onChange={(e) => { setBatchNo(e.target.value.toUpperCase()); setBatchId(''); }} placeholder="Leave blank to write in" /></label>
              <label>Manufactured<input type="date" value={made} onChange={(e) => { setMade(e.target.value); setBatchId(''); }} /></label>
              <label>Expiry<input type="date" value={expiry} onChange={(e) => { setExpiry(e.target.value); setBatchId(''); }} /></label>
            </div>
            {sources?.batches.find((b) => b.id === batchId && b.status !== 'released') && <p className="privacy">This batch isn’t released yet. Label stock only after release.</p>}

            <div className="actions">
              <label className="inline">Copies<input type="number" min="1" max="200" value={copies} onChange={(e) => setCopies(e.target.value)} style={{ width: '5.5em' }} /></label>
              <button onClick={() => window.print()} disabled={!preview}>Print stickers</button>
              <button className="ghost" onClick={savePicture} disabled={!preview}>Save picture</button>
            </div>
            <p className="muted small">{perSheet} fit on one A4 sheet. Print at 100% scale (turn off “Fit to page”) on A4 sticker paper, or send the picture to your printer.</p>

            <h3>Barcode</h3>
            {skuOk ? (
              <>
                <label className="check"><input type="checkbox" checked={showBar} onChange={(e) => setShowBar(e.target.checked)} /> Show barcode on the sticker</label>
                <p className="muted small">The barcode holds this product’s SKU, <b>{sku}</b> (Code 128). To change it, change the SKU in Edit product. Scan a test print with a phone before a big print run.</p>
                <div className="actions">
                  <button className="ghost" onClick={() => download(new Blob([barcodeSvg(sku)], { type: 'image/svg+xml' }), `${sku.replace(/[^\w-]+/g, '-')}-barcode.svg`)}>Download barcode (SVG)</button>
                </div>
              </>
            ) : (
              <p className="muted small">{sku ? `The SKU “${sku}” has letters a barcode can’t hold (accents or special symbols).` : 'This product has no SKU.'} Set one in Edit product, for example IFW-ATO-001-100ML, and the barcode appears here.</p>
            )}

            <h3>Product description</h3>
            <p className="muted small">All the label wording as plain text, to paste into Canva, Word, your website or a message to a designer or NAFDAC consultant.</p>
            <div className="actions">
              <button className="ghost" onClick={copyText}>Copy label wording</button>
              <button className="ghost" onClick={() => download(new Blob([labelText()], { type: 'text/plain' }), `${fileBase()}-label-text.txt`)}>Download as text</button>
            </div>
          </section>

          <section className="card">
            <div className="head-row"><h2>What the label says</h2>{!isOwner && <span className="muted small">Only the owner can change this</span>}</div>
            <fieldset disabled={!isOwner} className="plain">
              <div className="grid2">
                <label className="span2">Name on the label<input value={label.display_name} onChange={(e) => set('display_name', e.target.value)} placeholder={product.name} /></label>
                <label>Tagline<input value={label.tagline} onChange={(e) => set('tagline', e.target.value)} placeholder="100% natural herbal remedy" /></label>
                <label>Net content<input value={label.net_content} onChange={(e) => set('net_content', e.target.value)} placeholder="Net: 340 ml" /></label>
              </div>
              <label>Ingredients
                <textarea value={label.ingredients} onChange={(e) => set('ingredients', e.target.value)} placeholder="Largest amount first" />
              </label>
              {sources?.formula && <button type="button" className="link small" onClick={() => set('ingredients', [...sources.formula!.formulation_ingredients].sort((a, b) => b.percent - a.percent).map((i) => (i.scientific_name ? `${i.name} (${i.scientific_name})` : i.name)).join(', '))}>Fill from the formula (largest amount first)</button>}
              <label>Directions / dosage<textarea value={label.directions} onChange={(e) => set('directions', e.target.value)} placeholder="Adults: 2 tablespoons twice daily after meals. Shake well before use." /></label>
              <label>Caution<textarea value={label.warnings} onChange={(e) => set('warnings', e.target.value)} placeholder="Not for pregnant women. Keep out of reach of children." /></label>
              <label>Storage<input value={label.storage} onChange={(e) => set('storage', e.target.value)} /></label>
              <div className="grid2">
                <label>NAFDAC Reg. No.<input value={label.nafdac_no} onChange={(e) => set('nafdac_no', e.target.value)} placeholder="Blank until registered" /></label>
                <label>Address<input value={label.address} onChange={(e) => set('address', e.target.value)} /></label>
              </div>

              <h3>Look</h3>
              <label>Picture</label>
              <div className="chip-row">
                {ARTS.map(([a, name]) => (
                  <button type="button" key={a} className={`chip${label.art === a ? ' on' : ''}`} onClick={() => (a === 'photo' && !photoUrl ? fileRef.current?.click() : set('art', a))}>{name}</button>
                ))}
              </div>
              {isOwner && (
                <p className="small">
                  <button type="button" className="link" onClick={() => fileRef.current?.click()} disabled={busy}>{label.image_url ? 'Change plant photo' : 'Upload a plant photo'}</button>
                  {!label.image_url && product.image_url && <span className="muted"> (otherwise the product photo is used)</span>}
                  <input ref={fileRef} type="file" accept="image/*" hidden onChange={upload} />
                </p>
              )}
              <div className="grid2">
                <label>Sticker size
                  <select value={label.size} onChange={(e) => set('size', e.target.value)}>
                    {SIZES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                  </select>
                </label>
                <label>Colour
                  <span className="colour-pick">
                    {COLOURS.map(([c, name]) => <button type="button" key={c} title={name} aria-label={name} className={label.colour === c ? 'on' : ''} style={{ background: c }} onClick={() => set('colour', c)} />)}
                    <input type="color" value={label.colour} onChange={(e) => set('colour', e.target.value)} aria-label="Other colour" />
                  </span>
                </label>
              </div>
            </fieldset>
            {isOwner && <div className="actions"><button onClick={save} disabled={busy || !dirty}>{dirty ? 'Save label' : 'Saved'}</button></div>}
            <p className="muted small">NAFDAC labels usually need: product name, ingredients, directions, net content, batch no., manufacture and expiry dates, storage, manufacturer’s name and address, and the NAFDAC number once registered. Check the final wording with your consultant.</p>
          </section>
        </div>
      </div>

      {preview && (
        <div className="label-sheet print-only" style={{ ['--lw' as string]: `${wMm}mm`, ['--lh' as string]: `${hMm}mm` }}>
          {Array.from({ length: n }, (_, i) => <img key={i} src={preview} alt="" />)}
        </div>
      )}
    </>
  );
}
