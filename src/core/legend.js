// Legend swatch extraction: find square-ish color chips inside a legend rect.
import { deltaE, medianColor } from './color.js';

const PAPER_DELTA = 8;     // pixel counts as "ink" when this far from paper
const MERGE_DELTA = 3;     // swatches closer than this are one color
const MIN_SIDE = 6;
const MIN_RATIO = 0.6, MAX_RATIO = 1.6;
const FLAT_DELTA = 6, FLAT_FRACTION = 0.85;
const CORNER_MIN = 5;      // of 9 pixels in each 3x3 corner block
const EDGE_COVER = 0.7;    // each bbox edge must be this covered by ink (tolerates blurred corners)

// Dominant color of the rect: median of the most common coarse (5-bit) bin.
function paperColor(data, width, rect) {
  const bins = new Map();
  for (let j = rect.y; j < rect.y + rect.h; j++) {
    for (let i = rect.x; i < rect.x + rect.w; i++) {
      const p = (j * width + i) * 4;
      const key = (data[p] >> 3) << 10 | (data[p + 1] >> 3) << 5 | (data[p + 2] >> 3);
      bins.set(key, (bins.get(key) || 0) + 1);
    }
  }
  let best = -1, bestN = 0;
  for (const [k, n] of bins) if (n > bestN) { best = k; bestN = n; }
  const px = [[], [], []];
  for (let j = rect.y; j < rect.y + rect.h; j++) {
    for (let i = rect.x; i < rect.x + rect.w; i++) {
      const p = (j * width + i) * 4;
      const key = (data[p] >> 3) << 10 | (data[p + 1] >> 3) << 5 | (data[p + 2] >> 3);
      if (key === best) for (let c = 0; c < 3; c++) px[c].push(data[p + c]);
    }
  }
  return px.map((a) => { a.sort((x, y) => x - y); return a[Math.floor((a.length - 1) / 2)]; });
}

export function extractLegendSwatches(img, rect) {
  const { data, width, height } = img;
  const x0 = Math.max(0, Math.round(rect.x)), y0 = Math.max(0, Math.round(rect.y));
  const x1 = Math.min(width, Math.round(rect.x + rect.w)), y1 = Math.min(height, Math.round(rect.y + rect.h));
  const w = x1 - x0, h = y1 - y0;
  if (w < MIN_SIDE || h < MIN_SIDE) return [];
  const r = { x: x0, y: y0, w, h };
  const paper = paperColor(data, width, r);

  // ink mask (cache deltaE per distinct color for speed)
  const mask = new Uint8Array(w * h);
  const cache = new Map();
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const p = ((y0 + j) * width + x0 + i) * 4;
      const key = data[p] << 16 | data[p + 1] << 8 | data[p + 2];
      let ink = cache.get(key);
      if (ink === undefined) {
        ink = deltaE([data[p], data[p + 1], data[p + 2]], paper) > PAPER_DELTA ? 1 : 0;
        cache.set(key, ink);
      }
      mask[j * w + i] = ink;
    }
  }

  // 4-connected components
  const seen = new Uint8Array(w * h);
  const found = [];
  const stack = [];
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || seen[s]) continue;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const q = stack.pop();
      const qx = q % w, qy = (q - qx) / w;
      if (qx < minX) minX = qx; if (qx > maxX) maxX = qx;
      if (qy < minY) minY = qy; if (qy > maxY) maxY = qy;
      if (qx > 0 && mask[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; stack.push(q - 1); }
      if (qx < w - 1 && mask[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; stack.push(q + 1); }
      if (qy > 0 && mask[q - w] && !seen[q - w]) { seen[q - w] = 1; stack.push(q - w); }
      if (qy < h - 1 && mask[q + w] && !seen[q + w]) { seen[q + w] = 1; stack.push(q + w); }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (bw < MIN_SIDE || bh < MIN_SIDE) continue;
    const ratio = bw / bh;
    if (ratio < MIN_RATIO || ratio > MAX_RATIO) continue;
    // Solid chip or outline ring: each bbox edge (or the line just inside it, since
    // resampled chips have a faint fractional edge row) must be nearly fully ink.
    // This rejects glyphs (curved/partial edges) that happen to be squarish.
    const rowCover = (j) => { let n = 0; for (let i = minX; i <= maxX; i++) n += mask[j * w + i]; return n / bw; };
    const colCover = (i) => { let n = 0; for (let j = minY; j <= maxY; j++) n += mask[j * w + i]; return n / bh; };
    if (Math.max(rowCover(minY), rowCover(minY + 1)) < EDGE_COVER
      || Math.max(rowCover(maxY), rowCover(maxY - 1)) < EDGE_COVER
      || Math.max(colCover(minX), colCover(minX + 1)) < EDGE_COVER
      || Math.max(colCover(maxX), colCover(maxX - 1)) < EDGE_COVER) continue;
    // Corners must be inked too (rejects round glyphs such as O, D, 0).
    const corner = (cx, cy) => {
      let n = 0;
      for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) n += mask[(cy + j) * w + cx + i];
      return n;
    };
    if (corner(minX, minY) < CORNER_MIN || corner(maxX - 2, minY) < CORNER_MIN
      || corner(minX, maxY - 2) < CORNER_MIN || corner(maxX - 2, maxY - 2) < CORNER_MIN) continue;
    // The middle must be one flat color (chip fill, or paper inside an outline).
    const ix = Math.max(1, Math.floor(bw * 0.25)), iy = Math.max(1, Math.floor(bh * 0.25));
    const inner = { x: x0 + minX + ix, y: y0 + minY + iy, w: Math.max(1, bw - 2 * ix), h: Math.max(1, bh - 2 * iy) };
    const c = medianColor(data, width, inner);
    let flat = 0;
    for (let j = inner.y; j < inner.y + inner.h; j++) {
      for (let i = inner.x; i < inner.x + inner.w; i++) {
        const p = (j * width + i) * 4;
        if (deltaE([data[p], data[p + 1], data[p + 2]], c) < FLAT_DELTA) flat++;
      }
    }
    if (flat < FLAT_FRACTION * inner.w * inner.h) continue;
    found.push({ minX, minY, bw, bh, c });
  }

  // reading order: top to bottom, then left to right
  found.sort((a, b) => {
    const ca = a.minY + a.bh / 2, cb = b.minY + b.bh / 2;
    if (Math.abs(ca - cb) > Math.min(a.bh, b.bh) / 2) return ca - cb;
    return a.minX - b.minX;
  });

  const out = [];
  for (const f of found) {
    const c = f.c;
    if (!out.some((o) => deltaE(o, c) < MERGE_DELTA)) out.push(c);
  }
  return out;
}
