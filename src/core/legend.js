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
  const all = []; // every ink component, for QR finder detection
  const stack = [];
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || seen[s]) continue;
    let minX = w, minY = h, maxX = -1, maxY = -1, count = 0;
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const q = stack.pop();
      count++;
      const qx = q % w, qy = (q - qx) / w;
      if (qx < minX) minX = qx; if (qx > maxX) maxX = qx;
      if (qy < minY) minY = qy; if (qy > maxY) maxY = qy;
      if (qx > 0 && mask[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; stack.push(q - 1); }
      if (qx < w - 1 && mask[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; stack.push(q + 1); }
      if (qy > 0 && mask[q - w] && !seen[q - w]) { seen[q - w] = 1; stack.push(q - w); }
      if (qy < h - 1 && mask[q + w] && !seen[q + w]) { seen[q + w] = 1; stack.push(q + w); }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    all.push({ minX, minY, bw, bh, count });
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

  // A QR code (often printed beside the legend) is not a swatch: its finder rings and module blocks pass the chip
  // test as black squares. Drop every candidate inside a QR, found by its finder patterns.
  const qrs = qrAreas(all);
  const kept = qrs.length ? found.filter(f => !qrs.some(q => overlaps(f, q))) : found;

  // reading order: top to bottom, then left to right
  kept.sort((a, b) => {
    const ca = a.minY + a.bh / 2, cb = b.minY + b.bh / 2;
    if (Math.abs(ca - cb) > Math.min(a.bh, b.bh) / 2) return ca - cb;
    return a.minX - b.minX;
  });

  const out = [];
  for (const f of kept) {
    const c = f.c;
    if (!out.some((o) => deltaE(o, c) < MERGE_DELTA)) out.push(c);
  }
  return out;
}

const overlaps = (a, b) => a.minX < b.minX + b.bw && b.minX < a.minX + a.bw && a.minY < b.minY + b.bh && b.minY < a.minY + a.bh;

// QR finder pattern: a square ink ring (7 modules, 1 module thick: about half its box inked) with a solid square
// (3 modules) centred inside. One alone could be an outlined chip with a dark centre, so a QR needs at least two
// finders of about the same size; its area is their joint bounding box (three finders = the whole code), grown by
// one module. Partial QRs cut by the legend rect with fewer than two finders are not caught.
function qrAreas(all) {
  const finders = [];
  for (const r of all) {
    const ratio = r.bw / r.bh, fill = r.count / (r.bw * r.bh);
    if (r.bw < 7 || ratio < 0.8 || ratio > 1.25 || fill < 0.3 || fill > 0.7) continue;
    const cx = r.minX + r.bw / 2, cy = r.minY + r.bh / 2;
    const core = all.find(c => c !== r && c.count / (c.bw * c.bh) > 0.8
      && c.bw / r.bw > 0.3 && c.bw / r.bw < 0.55 && c.bh / r.bh > 0.3 && c.bh / r.bh < 0.55
      && Math.abs(c.minX + c.bw / 2 - cx) < r.bw * 0.1 && Math.abs(c.minY + c.bh / 2 - cy) < r.bh * 0.1);
    if (core) finders.push(r);
  }
  if (finders.length < 2) return [];
  const areas = [];
  for (const f of finders) {
    const m = f.bw / 7;
    // same size and within one code's reach (a printed QR is at most a few dozen modules wide): two separate QRs
    // must not be joined into one area spanning the legend between them
    const group = finders.filter(g => Math.abs(g.bw - f.bw) <= f.bw * 0.2
      && Math.abs(g.minX - f.minX) < 60 * m && Math.abs(g.minY - f.minY) < 60 * m);
    if (group.length < 2) continue;
    const x0 = Math.min(...group.map(g => g.minX)) - m, y0 = Math.min(...group.map(g => g.minY)) - m;
    const x1 = Math.max(...group.map(g => g.minX + g.bw)) + m, y1 = Math.max(...group.map(g => g.minY + g.bh)) + m;
    areas.push({ minX: x0, minY: y0, bw: x1 - x0, bh: y1 - y0 });
  }
  return areas;
}
