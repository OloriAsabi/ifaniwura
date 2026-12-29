// Code 128 (subset B) barcodes, drawn from exact bar widths so they scan.
// Used on product labels (from the product's SKU) and as a download.

const PAT = `212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222
123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121
111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331
231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421
141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212
124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131
311141 411131 211412 211214 211232`.split(/\s+/);
const STOP = '2331112';
export const QUIET = 10; // blank modules each side

/** Can this text be a Code 128-B barcode? (printable ASCII only) */
export const barcodeOk = (text: string) => text.length > 0 && text.length <= 40 && /^[\x20-\x7e]+$/.test(text);

/** Bar widths in modules, alternating bar, space, bar… (no quiet zone). */
export function code128(text: string): number[] {
  if (!barcodeOk(text)) throw new Error('A barcode can only hold letters, numbers and simple symbols (no accents).');
  const vals = [104, ...[...text].map((c) => c.charCodeAt(0) - 32)];
  const check = vals.reduce((s, v, i) => s + (i === 0 ? v : v * i), 0) % 103;
  return [...vals, check].flatMap((v) => [...PAT[v]].map(Number)).concat([...STOP].map(Number));
}

/** Total width in modules, quiet zones included. */
export const barcodeModules = (text: string) => 11 * (text.length + 3) + 2 + 2 * QUIET;

/** Draw bars at (x, y), each module `mod` whole pixels wide, `h` tall, black on the current background. */
export function drawBarcode(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, mod: number, h: number) {
  let cx = Math.round(x) + QUIET * mod;
  ctx.fillStyle = '#000';
  code128(text).forEach((w, i) => {
    if (i % 2 === 0) ctx.fillRect(cx, Math.round(y), w * mod, Math.round(h));
    cx += w * mod;
  });
}

/** A standalone SVG: bars plus the readable text under them. modMm = module width in mm. */
export function barcodeSvg(text: string, modMm = 0.25): string {
  const W = barcodeModules(text), BAR = 50, H = BAR + 18;
  let x = QUIET, rects = '';
  code128(text).forEach((w, i) => { if (i % 2 === 0) rects += `<rect x="${x}" y="4" width="${w}" height="${BAR}"/>`; x += w; });
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${(W * modMm).toFixed(3)}mm" height="${(H * modMm).toFixed(3)}mm" viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges">
<title>Code 128: ${esc}</title><rect width="${W}" height="${H}" fill="#fff"/><g fill="#000">${rects}</g>
<text x="${W / 2}" y="${BAR + 15}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="11" letter-spacing="1">${esc}</text></svg>`;
}
