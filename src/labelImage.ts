// Draws a product sticker onto a canvas at print resolution (300 dpi), so it
// prints sharp and can be saved as a picture for a printer. A coloured panel
// carries the logo and a plant picture (an uploaded photo or a simple drawing);
// the rest carries the label text, which shrinks to fit the sticker size.
// An optional Code 128 barcode (the product's SKU) sits above the footer.

import { barcodeModules, barcodeOk, drawBarcode } from './barcode';

export type LabelArt = 'leaf' | 'root' | 'honey' | 'drop' | 'flower' | 'photo' | 'none';
type Img = ImageBitmap | HTMLImageElement;

export interface LabelData {
  company: string;
  rc: string;      // company registration, e.g. 'RC 7189517'
  name: string;
  tagline: string;
  net: string;
  ingredients: string;
  directions: string;
  warnings: string;
  storage: string;
  nafdac: string;
  address: string;
  batchNo: string;
  made: string;    // already formatted, or '' for a blank to write in
  expiry: string;
  barcode: string; // '' for none
  art: LabelArt;
  photo: Img | null;
  logo: Img | null;
  colour: string;
  wMm: number;
  hMm: number;
}

export const DPI = 300;
const PX_PER_MM = DPI / 25.4;
const FONT = "'Plus Jakarta Sans', Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const INK = '#161616';

export async function loadImage(src: string | null | undefined): Promise<Img | null> {
  if (!src) return null;
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error(String(res.status));
    return await createImageBitmap(await res.blob());
  } catch {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }
}

const dims = (i: Img) => ('naturalWidth' in i ? { w: i.naturalWidth, h: i.naturalHeight } : { w: i.width, h: i.height });

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width <= width || !line) line = next;
      else { out.push(line); line = word; }
    }
    if (line) out.push(line);
  }
  return out;
}

// A run of text with a bold lead-in ("Directions: take 2 spoons…"), wrapped.
// Returns the words laid out as [x, y, text, bold] so it can be measured first.
function layoutRich(ctx: CanvasRenderingContext2D, lead: string, body: string, width: number, size: number, lineH: number) {
  const words: [string, boolean][] = [
    ...lead.split(' ').filter(Boolean).map((w) => [w, true] as [string, boolean]),
    ...body.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).map((w) => [w, false] as [string, boolean]),
  ];
  const out: [number, number, string, boolean][] = [];
  let x = 0, y = 0;
  const space = (b: boolean) => { ctx.font = `${b ? 700 : 400} ${size}px ${FONT}`; return ctx.measureText(' ').width; };
  for (const [w, b] of words) {
    ctx.font = `${b ? 700 : 400} ${size}px ${FONT}`;
    const ww = ctx.measureText(w).width;
    if (x > 0 && x + ww > width) { x = 0; y += lineH; }
    out.push([x, y, w, b]);
    x += ww + space(b);
  }
  return { words: out, height: words.length ? y + lineH : 0 };
}

export async function drawLabel(d: LabelData): Promise<HTMLCanvasElement> {
  if (document.fonts?.ready) await document.fonts.ready;
  const W = Math.round(d.wMm * PX_PER_MM), H = Math.round(d.hMm * PX_PER_MM);
  const mm = PX_PER_MM;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);

  // Panel: on the left of a wide sticker, on top of a tall one.
  const wide = W >= H * 1.15;
  const panel = wide ? { x: 0, y: 0, w: Math.round(W * 0.33), h: H } : { x: 0, y: 0, w: W, h: Math.round(H * 0.3) };
  const text = wide ? { x: panel.w + 2.6 * mm, y: 2.4 * mm, w: W - panel.w - 5 * mm, h: H - 4.6 * mm }
                    : { x: 2.6 * mm, y: panel.h + 2 * mm, w: W - 5.2 * mm, h: H - panel.h - 4 * mm };
  drawPanel(ctx, d, panel, mm);

  // Fixed footer: batch line, NAFDAC no., manufacturer.
  // Barcode: whole-pixel modules (sharp bars), at least 2 px (0.17 mm) wide.
  const mods = d.barcode && barcodeOk(d.barcode) ? barcodeModules(d.barcode) : 0;
  const mod = mods ? Math.min(4, Math.floor(text.w / mods)) : 0;
  const bar = mod >= 2 ? { mod, h: Math.round(Math.min(7 * mm, H * 0.16)), w: mods * mod } : null;
  const foot = (size: number) => {
    const lines: [string, string][] = [
      ['Batch No: ', d.batchNo || '__________'],
      ['MFD: ', d.made || '________'],
      ['EXP: ', d.expiry || '________'],
    ];
    return { lines, size, bar, code: d.barcode, nafdac: d.nafdac || '__________', made: [`Manufactured by ${d.company}`, d.rc, d.address].filter(Boolean).join(', ') };
  };

  // Try sizes from large to small until everything fits.
  const sections: [string, string][] = [
    ['Ingredients: ', d.ingredients],
    ['Directions: ', d.directions],
    ['Caution: ', d.warnings],
    ['Storage: ', d.storage],
  ].filter(([, v]) => v.trim()) as [string, string][];

  const maxBody = Math.min(2.7 * mm, H / 15);
  let body = maxBody;
  let plan: ReturnType<typeof planText> | null = null;
  for (; body >= 1.05 * mm; body *= 0.94) {
    plan = planText(ctx, d, sections, text, body, foot(body * 0.92));
    if (plan.fits) break;
  }
  if (!plan) plan = planText(ctx, d, sections, text, body, foot(body * 0.92));
  renderText(ctx, d, plan, text);
  return canvas;
}

function planText(ctx: CanvasRenderingContext2D, d: LabelData, sections: [string, string][], box: { x: number; y: number; w: number; h: number },
  body: number, foot: { lines: [string, string][]; size: number; bar: { mod: number; h: number; w: number } | null; code: string; nafdac: string; made: string }) {
  const nameSize = body * 2.3;
  ctx.font = `800 ${nameSize}px ${FONT}`;
  const nameLines = wrap(ctx, d.name || 'Product name', box.w).slice(0, 2);
  ctx.font = `italic 500 ${body * 1.1}px ${FONT}`;
  const tagLines = d.tagline ? wrap(ctx, d.tagline, box.w).slice(0, 2) : [];
  const coSize = body * 0.95;
  let head = coSize * 1.3 + nameLines.length * nameSize * 1.08 + tagLines.length * body * 1.35 + (d.net ? body * 1.45 : 0) + body * 0.7;

  const lineH = body * 1.28;
  const blocks = sections.map(([lead, v]) => layoutRich(ctx, lead, v, box.w, body, lineH));
  const bodyH = blocks.reduce((s, b) => s + b.height + body * 0.35, 0);

  ctx.font = `400 ${foot.size * 0.86}px ${FONT}`;
  const madeLines = wrap(ctx, foot.made, box.w).slice(0, 2);
  const footH = foot.size * 1.4 * 2 + madeLines.length * foot.size * 1.15 + body * 0.4 + (foot.bar ? foot.bar.h + foot.size * 1.5 : 0);
  head = Math.ceil(head);
  return { fits: head + bodyH + footH <= box.h, body, nameSize, nameLines, tagLines, coSize, head, lineH, blocks, foot, madeLines, footH };
}

function renderText(ctx: CanvasRenderingContext2D, d: LabelData, p: ReturnType<typeof planText>, box: { x: number; y: number; w: number; h: number }) {
  ctx.textBaseline = 'top';
  let y = box.y;
  ctx.fillStyle = d.colour;
  ctx.font = `800 ${p.coSize}px ${FONT}`;
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${p.coSize * 0.12}px`;
  ctx.fillText(d.company.toUpperCase(), box.x, y);
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
  y += p.coSize * 1.3;
  ctx.fillStyle = INK;
  ctx.font = `800 ${p.nameSize}px ${FONT}`;
  for (const l of p.nameLines) { ctx.fillText(l, box.x, y); y += p.nameSize * 1.08; }
  ctx.fillStyle = '#444';
  ctx.font = `italic 500 ${p.body * 1.1}px ${FONT}`;
  for (const l of p.tagLines) { ctx.fillText(l, box.x, y); y += p.body * 1.35; }
  if (d.net) {
    ctx.fillStyle = d.colour; ctx.font = `700 ${p.body * 1.15}px ${FONT}`;
    ctx.fillText(d.net, box.x, y); y += p.body * 1.45;
  }
  y = box.y + p.head - p.body * 0.45;
  ctx.fillStyle = d.colour; ctx.fillRect(box.x, y, box.w, Math.max(2, p.body * 0.09));
  y += p.body * 0.45;

  // Body sections, cut off at the footer if they still don't fit.
  const limit = box.y + box.h - p.footH;
  ctx.fillStyle = INK;
  outer: for (const b of p.blocks) {
    for (const [x, wy, w, bold] of b.words) {
      if (y + wy + p.lineH > limit) { ctx.font = `400 ${p.body}px ${FONT}`; ctx.fillText('…', box.x + x, y + wy - p.lineH); break outer; }
      ctx.font = `${bold ? 700 : 400} ${p.body}px ${FONT}`;
      ctx.fillStyle = bold ? d.colour : INK;
      ctx.fillText(w, box.x + x, y + wy);
    }
    y += b.height + p.body * 0.35;
  }

  // Footer, from the bottom up.
  const f = p.foot;
  let fy = box.y + box.h - p.madeLines.length * f.size * 1.15;
  ctx.fillStyle = '#555'; ctx.font = `400 ${f.size * 0.86}px ${FONT}`;
  p.madeLines.forEach((l, i) => ctx.fillText(l, box.x, fy + i * f.size * 1.15));
  fy -= f.size * 1.4;
  richLine(ctx, [['NAFDAC Reg. No: ', f.nafdac]], box.x, fy, f.size, d.colour, box.w);
  fy -= f.size * 1.4;
  richLine(ctx, f.lines, box.x, fy, f.size, d.colour, box.w);
  ctx.fillStyle = '#d9d9d9';
  ctx.fillRect(box.x, fy - f.size * 0.45, box.w, Math.max(1, f.size * 0.06));
  if (f.bar) {
    // Bars, then the code in readable text, above the batch line. White behind for the quiet zones.
    const top = fy - f.size * 0.7 - f.size * 1.1 - f.bar.h;
    ctx.fillStyle = '#fff'; ctx.fillRect(box.x, top, f.bar.w, f.bar.h + f.size * 1.1);
    drawBarcode(ctx, f.code, box.x, top, f.bar.mod, f.bar.h);
    ctx.fillStyle = INK; ctx.font = `400 ${f.size * 0.9}px ${FONT}`; ctx.textAlign = 'center';
    if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${f.size * 0.08}px`;
    ctx.fillText(f.code, box.x + f.bar.w / 2, top + f.bar.h + f.size * 0.12);
    if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
    ctx.textAlign = 'left';
  }
}

function richLine(ctx: CanvasRenderingContext2D, parts: [string, string][], x: number, y: number, size: number, colour: string, width: number) {
  // Shrink to one line if needed.
  let s = size;
  const measure = () => parts.reduce((t, [a, b]) => { ctx.font = `700 ${s}px ${FONT}`; const aw = ctx.measureText(a).width; ctx.font = `400 ${s}px ${FONT}`; return t + aw + ctx.measureText(b + '   ').width; }, 0);
  while (measure() > width && s > size * 0.6) s *= 0.95;
  for (const [a, b] of parts) {
    ctx.font = `700 ${s}px ${FONT}`; ctx.fillStyle = colour; ctx.fillText(a, x, y); x += ctx.measureText(a).width;
    ctx.font = `400 ${s}px ${FONT}`; ctx.fillStyle = INK; ctx.fillText(b, x, y); x += ctx.measureText(b + '   ').width;
  }
}

function drawPanel(ctx: CanvasRenderingContext2D, d: LabelData, r: { x: number; y: number; w: number; h: number }, mm: number) {
  ctx.save();
  ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
  ctx.fillStyle = d.colour; ctx.fillRect(r.x, r.y, r.w, r.h);

  if (d.art === 'photo' && d.photo) {
    // Cover-fit the photo, with a colour wash at the logo end so the logo reads.
    const { w, h } = dims(d.photo);
    const s = Math.max(r.w / w, r.h / h);
    ctx.drawImage(d.photo, r.x + (r.w - w * s) / 2, r.y + (r.h - h * s) / 2, w * s, h * s);
    const g = ctx.createLinearGradient(r.x, r.y, r.x, r.y + r.h * 0.45);
    g.addColorStop(0, hexA(d.colour, 0.85)); g.addColorStop(1, hexA(d.colour, 0));
    ctx.fillStyle = g; ctx.fillRect(r.x, r.y, r.w, r.h * 0.45);
  } else {
    // Soft pattern of the panel colour, then the drawing.
    const g = ctx.createRadialGradient(r.x + r.w * 0.5, r.y + r.h * 0.6, 0, r.x + r.w * 0.5, r.y + r.h * 0.6, Math.max(r.w, r.h) * 0.7);
    g.addColorStop(0, 'rgba(255,255,255,0.16)'); g.addColorStop(1, 'rgba(0,0,0,0.12)');
    ctx.fillStyle = g; ctx.fillRect(r.x, r.y, r.w, r.h);
    const wide = r.h > r.w;
    const size = wide ? Math.min(r.w * 0.78, r.h * 0.5) : Math.min(r.h * 0.78, r.w * 0.4);
    const cx = wide ? r.x + r.w / 2 : r.x + r.w * 0.72, cy = wide ? r.y + r.h * 0.6 : r.y + r.h / 2;
    if (d.art !== 'none') drawArt(ctx, d.art === 'photo' ? 'leaf' : d.art, cx, cy, size);
  }

  // Logo on a white disc.
  if (d.logo) {
    const tall = r.h > r.w;
    const disc = tall ? Math.min(r.w * 0.5, r.h * 0.24) : r.h * 0.62;
    const cx = tall ? r.x + r.w / 2 : r.x + 2 * mm + disc / 2, cy = tall ? r.y + 2.2 * mm + disc / 2 : r.y + r.h / 2;
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(cx, cy, disc / 2, 0, Math.PI * 2); ctx.fill();
    const { w, h } = dims(d.logo);
    const s = (disc * 0.78) / Math.max(w, h);
    ctx.drawImage(d.logo, cx - (w * s) / 2, cy - (h * s) / 2, w * s, h * s);
  }
  ctx.restore();
}

function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Simple line drawings in white, centred on (cx, cy), about `s` across.
function drawArt(ctx: CanvasRenderingContext2D, art: Exclude<LabelArt, 'photo' | 'none'>, cx: number, cy: number, s: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = s * 0.028; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const u = s / 2;
  const leaf = (x: number, y: number, len: number, ang: number, veins = 4) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.beginPath(); ctx.moveTo(0, 0);
    ctx.bezierCurveTo(len * 0.35, -len * 0.42, len * 0.8, -len * 0.3, len, 0);
    ctx.bezierCurveTo(len * 0.8, len * 0.3, len * 0.35, len * 0.42, 0, 0);
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(len * 0.92, 0); ctx.stroke();
    for (let i = 1; i <= veins; i++) {
      const t = (i / (veins + 1)) * len;
      ctx.beginPath(); ctx.moveTo(t, 0); ctx.lineTo(t + len * 0.12, -len * 0.16); ctx.moveTo(t, 0); ctx.lineTo(t + len * 0.12, len * 0.16); ctx.stroke();
    }
    ctx.restore();
  };
  if (art === 'leaf') {
    // A sprig: stem with five leaves.
    ctx.beginPath(); ctx.moveTo(-u * 0.1, u * 0.95); ctx.quadraticCurveTo(u * 0.05, 0, -u * 0.05, -u * 0.55); ctx.stroke();
    leaf(-u * 0.05, -u * 0.53, u * 0.45, -Math.PI / 2, 3);
    leaf(0, -u * 0.35, u * 0.62, -Math.PI / 5, 3);
    leaf(0, -u * 0.15, u * 0.62, -Math.PI + Math.PI / 5, 3);
    leaf(u * 0.02, u * 0.3, u * 0.66, -Math.PI / 9, 3);
    leaf(u * 0.0, u * 0.5, u * 0.62, Math.PI + Math.PI / 9, 3);
  } else if (art === 'root') {
    // Leaves above a soil line, roots spreading below.
    ctx.beginPath(); ctx.moveTo(-u * 0.9, -u * 0.15); ctx.lineTo(u * 0.9, -u * 0.15); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -u * 0.15); ctx.lineTo(0, -u * 0.55); ctx.stroke();
    leaf(0, -u * 0.55, u * 0.45, -Math.PI / 2 - 0.5, 2);
    leaf(0, -u * 0.55, u * 0.45, -Math.PI / 2 + 0.5, 2);
    ctx.beginPath();
    ctx.ellipse(0, u * 0.1, u * 0.16, u * 0.22, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    const root = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => { ctx.beginPath(); ctx.moveTo(0, u * 0.3); ctx.bezierCurveTo(x1, y1, x2, y2, x3, y3); ctx.stroke(); };
    root(0, u * 0.6, -u * 0.1, u * 0.8, -u * 0.05, u * 0.98);
    root(-u * 0.2, u * 0.45, -u * 0.5, u * 0.6, -u * 0.7, u * 0.85);
    root(u * 0.2, u * 0.45, u * 0.5, u * 0.55, u * 0.75, u * 0.8);
    root(-u * 0.1, u * 0.5, -u * 0.3, u * 0.75, -u * 0.35, u * 0.95);
    root(u * 0.1, u * 0.5, u * 0.3, u * 0.75, u * 0.38, u * 0.96);
  } else if (art === 'honey') {
    // Honeycomb with a drip.
    const r = u * 0.26;
    const hex = (x: number, y: number) => {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + (i * Math.PI) / 3; ctx[i ? 'lineTo' : 'moveTo'](x + r * Math.cos(a), y + r * Math.sin(a)); }
      ctx.closePath(); ctx.fill(); ctx.stroke();
    };
    const dx = r * Math.sqrt(3), dy = r * 1.5;
    for (const [i, j] of [[-1, -1], [0, -1], [1, -1], [-1.5, 0], [-0.5, 0], [0.5, 0], [1.5, 0], [-1, 1], [0, 1]] as [number, number][]) hex(i * dx, j * dy - u * 0.25);
    ctx.beginPath(); ctx.moveTo(u * 0.75, u * 0.15);
    ctx.bezierCurveTo(u * 0.95, u * 0.5, u * 0.98, u * 0.7, u * 0.75, u * 0.85);
    ctx.bezierCurveTo(u * 0.52, u * 0.7, u * 0.55, u * 0.5, u * 0.75, u * 0.15);
    ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.fill(); ctx.stroke();
  } else if (art === 'drop') {
    // An oil drop with a leaf.
    ctx.beginPath(); ctx.moveTo(0, -u * 0.95);
    ctx.bezierCurveTo(u * 0.25, -u * 0.5, u * 0.72, -u * 0.05, u * 0.72, u * 0.35);
    ctx.bezierCurveTo(u * 0.72, u * 0.75, u * 0.4, u * 0.98, 0, u * 0.98);
    ctx.bezierCurveTo(-u * 0.4, u * 0.98, -u * 0.72, u * 0.75, -u * 0.72, u * 0.35);
    ctx.bezierCurveTo(-u * 0.72, -u * 0.05, -u * 0.25, -u * 0.5, 0, -u * 0.95);
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(-u * 0.28, u * 0.42, u * 0.2, Math.PI * 0.95, Math.PI * 1.45); ctx.stroke();
    leaf(-u * 0.05, u * 0.62, u * 0.5, -Math.PI / 4, 2);
  } else if (art === 'flower') {
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(u * 0.1, u * 0.5, 0, u * 0.98); ctx.stroke();
    leaf(u * 0.04, u * 0.6, u * 0.42, -Math.PI / 5, 2);
    leaf(u * 0.02, u * 0.75, u * 0.42, Math.PI + Math.PI / 5, 2);
    for (let i = 0; i < 6; i++) {
      ctx.save(); ctx.translate(0, -u * 0.3); ctx.rotate((i * Math.PI) / 3);
      ctx.beginPath(); ctx.ellipse(0, -u * 0.3, u * 0.15, u * 0.3, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath(); ctx.arc(0, -u * 0.3, u * 0.13, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}
