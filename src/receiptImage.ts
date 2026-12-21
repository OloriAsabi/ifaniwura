// Draws a receipt as a PNG, so it can be shared as a picture (WhatsApp links
// carry text only). Drawn straight onto a canvas: no extra library, and it
// looks the same on every phone.
import { dateTime, money, num, paymentLabel } from './format';
import type { FullReceipt } from './types';

const W = 720;          // logical width; drawn at 2× for a sharp image
const PAD = 44;
const INK = '#111111';
const SOFT = '#555555';
const GREEN = '#12512b';
const FONT = "'Plus Jakarta Sans', Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

async function loadImage(src: string): Promise<ImageBitmap | HTMLImageElement | null> {
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error(String(res.status));
    return await createImageBitmap(await res.blob());
  } catch {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }
}

// Split text into lines that fit a width.
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width <= width || !line) line = next;
      else { out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

export async function receiptImage(r: FullReceipt, no: string, company: string, logoSrc: string): Promise<Blob> {
  await document.fonts?.ready;
  const logo = await loadImage(logoSrc);
  const store = r.locations;
  const items = r.stock_movements;

  // Two passes: measure the height, then draw.
  const draw = (ctx: CanvasRenderingContext2D, paint: boolean) => {
    let y = PAD;
    const text = (s: string, x: number, size: number, opts: { weight?: number; color?: string; align?: CanvasTextAlign; maxW?: number; lh?: number } = {}) => {
      ctx.font = `${opts.weight ?? 400} ${size}px ${FONT}`;
      ctx.fillStyle = opts.color ?? INK;
      ctx.textAlign = opts.align ?? 'left';
      const lines = opts.maxW ? wrap(ctx, s, opts.maxW) : [s];
      const lh = opts.lh ?? Math.round(size * 1.4);
      lines.forEach((l, i) => { if (paint) ctx.fillText(l, x, y + size + i * lh); });
      return lines.length * lh;
    };
    const rule = (thick: number, color: string, dashed = false) => {
      if (paint) {
        ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = thick; if (dashed) ctx.setLineDash([6, 5]);
        ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(W - PAD, y); ctx.stroke(); ctx.restore();
      }
    };

    // Letterhead
    if (logo) {
      const lw = 130, lh = (logo.height / logo.width) * lw;
      if (paint) ctx.drawImage(logo, (W - lw) / 2, y, lw, lh);
      y += lh + 10;
    } else {
      y += text(company, W / 2, 26, { weight: 800, color: GREEN, align: 'center' }) + 6;
    }
    for (const l of [store?.address, store?.phone ? `Tel: ${store.phone}` : '', store?.letterhead].filter(Boolean) as string[]) {
      y += text(l, W / 2, 17, { color: SOFT, align: 'center', maxW: W - 2 * PAD });
    }
    y += 14; rule(4, GREEN); y += 22;

    y += text('RECEIPT', W / 2, 19, { weight: 800, color: GREEN, align: 'center' }) + 16;

    // Facts, two columns
    const facts: [string, string][] = [
      ['Receipt no.', no], ['Date', dateTime(r.created_at)],
      ['Store', store?.name ?? '—'], ['Served by', r.profiles?.full_name || '—'],
    ];
    if (r.customer_name) facts.push(['Customer', r.customer_name]);
    if (r.customer_phone) facts.push(['Phone', r.customer_phone]);
    const colW = (W - 2 * PAD - 24) / 2;
    for (let i = 0; i < facts.length; i += 2) {
      let rowH = 0;
      [facts[i], facts[i + 1]].forEach((f, k) => {
        if (!f) return;
        const x = PAD + k * (colW + 24);
        const y0 = y;
        y += text(f[0], x, 15, { color: SOFT });
        y += text(f[1], x, 18, { weight: 700, maxW: colW });
        rowH = Math.max(rowH, y - y0); y = y0;
      });
      y += rowH + 10;
    }
    y += 6;

    // Items
    const cQty = W - PAD - 330, cPrice = W - PAD - 170, cAmt = W - PAD;
    const nameW = cQty - PAD - 60;
    text('ITEM', PAD, 14, { weight: 700, color: SOFT });
    text('QTY', cQty, 14, { weight: 700, color: SOFT, align: 'right' });
    text('PRICE', cPrice, 14, { weight: 700, color: SOFT, align: 'right' });
    y += text('AMOUNT', cAmt, 14, { weight: 700, color: SOFT, align: 'right' }) + 6;
    rule(1, '#dddddd'); y += 10;
    for (const m of items) {
      const q = -m.quantity;
      const y0 = y;
      text(num(q), cQty, 18, { align: 'right' });
      text(money(m.unit_price, r.currency), cPrice, 18, { align: 'right' });
      text(money(q * m.unit_price, r.currency), cAmt, 18, { align: 'right' });
      y += text(m.products?.name ?? 'Item', PAD, 18, { weight: 600, maxW: nameW });
      y = Math.max(y, y0 + 25) + 10;
      rule(1, '#e6e6e6'); y += 10;
    }
    rule(2.5, INK); y += 12;
    text('Total', PAD, 22, { weight: 800 });
    y += text(money(r.total, r.currency), cAmt, 22, { weight: 800, align: 'right' }) + 12;

    y += text(`Paid by ${paymentLabel(r.payment_method).toLowerCase()}`, PAD, 16, { color: SOFT });
    if (r.note) y += text(r.note, PAD, 16, { color: SOFT, maxW: W - 2 * PAD });
    y += 18; rule(1, '#bbbbbb', true); y += 16;
    y += text(store?.receipt_footer || 'Thank you for your purchase.', W / 2, 17, { color: '#333333', align: 'center', maxW: W - 2 * PAD });
    return y + PAD;
  };

  const probe = document.createElement('canvas').getContext('2d')!;
  const H = Math.ceil(draw(probe, false));
  const canvas = document.createElement('canvas');
  canvas.width = W * 2; canvas.height = H * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
  draw(ctx, true);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not make the image'))), 'image/png'));
}
