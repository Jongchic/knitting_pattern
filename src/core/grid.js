// Chart area suggestion, grid cell-count detection and cell color sampling.
import { medianColor, deltaE } from './color.js';

// Median color of the central 50% x 50% of each cell. Row-major, row 0 = top.
export function sampleCells(img, rect, cols, rows) {
  const cw = rect.w / cols, ch = rect.h / rows;
  const out = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let x = Math.round(rect.x + (c + 0.25) * cw);
      let y = Math.round(rect.y + (r + 0.25) * ch);
      let w = Math.max(1, Math.round(cw / 2));
      let h = Math.max(1, Math.round(ch / 2));
      x = Math.min(Math.max(0, x), img.width - 1);
      y = Math.min(Math.max(0, y), img.height - 1);
      w = Math.min(w, img.width - x);
      h = Math.min(h, img.height - y);
      out.push(medianColor(img.data, img.width, { x, y, w, h }));
    }
  }
  return out;
}

// Period of a 1-D edge profile by autocorrelation, or 0 if none qualifies.
function profilePeriod(P) {
  const n = P.length;
  const kMax = Math.floor(n / 3);
  if (kMax < 5) return 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += P[i];
  mean /= n;
  const d = P.map((v) => v - mean);
  const A = new Float64Array(kMax + 2);
  for (let k = 3; k <= kMax + 1; k++) {
    let s = 0;
    for (let i = 0; i + k < n; i++) s += d[i] * d[i + k];
    A[k] = s / (n - k);
  }
  let max = 0;
  for (let k = 4; k <= kMax; k++) if (A[k] > max) max = A[k];
  if (!(max > 0)) return 0;
  // smallest local maximum that is >= 0.6 * max (avoids picking a multiple of the period)
  for (let k = 4; k <= kMax; k++) {
    if (A[k] >= 0.6 * max && A[k] >= A[k - 1] && A[k] >= A[k + 1]) return k;
  }
  return 0;
}

// Given a coarse integer period k, choose the cell count n near len/k whose evenly spaced line
// positions best match the edge profile (mean at line positions minus mean at mid-cell positions).
function refineCount(P, k) {
  const len = P.length;
  const lo = Math.max(2, Math.round(len / (k + 2)));
  const hi = Math.max(lo, Math.round(len / Math.max(2, k - 2)));
  const meanAt = (pos, w) => {
    let s = 0, c = 0;
    for (let i = Math.ceil(pos - w); i <= Math.floor(pos + w); i++) {
      if (i >= 0 && i < len) { s += P[i]; c++; }
    }
    return c ? s / c : null;
  };
  let bestN = Math.round(len / k), bestScore = -Infinity;
  for (let n = lo; n <= hi; n++) {
    const p = len / n;
    const w = Math.min(2, Math.max(1, p / 4));
    for (let d = -3; d <= 3; d++) { // phase slack for a loose rect / line half-width
      let ls = 0, lc = 0, ms = 0, mc = 0;
      for (let i = 0; i <= n; i++) {
        const v = meanAt(i * p + d, w);
        if (v !== null) { ls += v; lc++; }
      }
      for (let i = 0; i < n; i++) {
        const v = meanAt((i + 0.5) * p + d, w);
        if (v !== null) { ms += v; mc++; }
      }
      if (!lc || !mc) continue;
      const score = ls / lc - ms / mc;
      if (score > bestScore) { bestScore = score; bestN = n; }
    }
  }
  return bestN;
}

export function detectGrid(img, rect) {
  const { width: W, height: H, data } = img;
  const x0 = Math.max(0, Math.round(rect.x)), y0 = Math.max(0, Math.round(rect.y));
  const x1 = Math.min(W, Math.round(rect.x + rect.w)), y1 = Math.min(H, Math.round(rect.y + rect.h));
  const rw = x1 - x0, rh = y1 - y0;
  if (rw < 12 || rh < 12) return { cols: 0, rows: 0 };
  const gray = new Float32Array(W * H); // only the rect (+1px margin) is filled
  for (let y = Math.max(0, y0 - 1); y < Math.min(H, y1 + 1); y++) {
    for (let x = Math.max(0, x0 - 1); x < Math.min(W, x1 + 1); x++) {
      const i = y * W + x;
      gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    }
  }
  const colP = new Float64Array(rw), rowP = new Float64Array(rh);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const xl = Math.max(0, x - 1), xr = Math.min(W - 1, x + 1);
      const yu = Math.max(0, y - 1), yd = Math.min(H - 1, y + 1);
      colP[x - x0] += Math.abs(gray[y * W + xr] - gray[y * W + xl]);
      rowP[y - y0] += Math.abs(gray[yd * W + x] - gray[yu * W + x]);
    }
  }
  const pc = profilePeriod(Array.from(colP)), pr = profilePeriod(Array.from(rowP));
  if (!pc || !pr) return { cols: 0, rows: 0 };
  return { cols: refineCount(Array.from(colP), pc), rows: refineCount(Array.from(rowP), pr) };
}

// Largest non-paper connected blob (on a downscaled mask), as a rect in original coordinates.
export function suggestChartRect(img) {
  const { width: W, height: H, data } = img;
  const b = Math.max(1, Math.ceil(Math.max(W, H) / 600)); // block size => long side ~600
  const gw = Math.ceil(W / b), gh = Math.ceil(H / b);

  // paper color: per-channel median of edge pixels
  const paper = paperColor(img);

  // pixel differs from paper (cheap prefilter, then deltaE > 4: faint grid lines count); a block is "on" if any pixel is
  const diffCache = new Map();
  const differs = (p) => {
    const r = data[p], g = data[p + 1], bl = data[p + 2];
    if (Math.abs(r - paper[0]) < 3 && Math.abs(g - paper[1]) < 3 && Math.abs(bl - paper[2]) < 3) return false;
    const key = (r << 16) | (g << 8) | bl;
    let v = diffCache.get(key);
    if (v === undefined) { v = deltaE([r, g, bl], paper) > 4; diffCache.set(key, v); }
    return v;
  };
  // hysteresis: faint pixels (deltaE > 4) give connectivity, strong pixels (> 15) give the blob's rank
  const strongCache = new Map();
  const strongPx = (p) => {
    const r = data[p], g = data[p + 1], bl = data[p + 2];
    if (Math.abs(r - paper[0]) < 8 && Math.abs(g - paper[1]) < 8 && Math.abs(bl - paper[2]) < 8) return false;
    const key = (r << 16) | (g << 8) | bl;
    let v = strongCache.get(key);
    if (v === undefined) { v = deltaE([r, g, bl], paper) > 15; strongCache.set(key, v); }
    return v;
  };
  const mask = new Uint8Array(gw * gh), strong = new Uint8Array(gw * gh);
  for (let y = 0; y < H; y++) {
    const gy = (y / b) | 0;
    for (let x = 0; x < W; x++) {
      const gi = gy * gw + ((x / b) | 0);
      const p = (y * W + x) * 4;
      if (!strong[gi] && strongPx(p)) { strong[gi] = 1; mask[gi] = 1; }
      else if (!mask[gi] && differs(p)) mask[gi] = 1;
    }
  }

  // 8-connected components; keep the one with the most mask cells
  const seen = new Uint8Array(gw * gh);
  let best = null;
  const stack = [];
  for (let s = 0; s < gw * gh; s++) {
    if (!mask[s] || seen[s]) continue;
    let area = 0, maskArea = 0, minX = gw, minY = gh, maxX = -1, maxY = -1;
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const i = stack.pop();
      const x = i % gw, y = (i / gw) | 0;
      area += strong[i]; // ranks the blobs
      maskArea++;         // gates them: the whole hysteresis mask, so a pale chart still counts
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const j = ny * gw + nx;
          if (mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
        }
      }
    }
    if (!best || area > best.area) best = { area, maskArea, minX, minY, maxX, maxY };
  }
  if (!best || best.maskArea * b * b < 0.01 * W * H) return null;

  // tighten to exact pixels inside the blob's block range
  const sx0 = best.minX * b, sx1 = Math.min(W, (best.maxX + 1) * b);
  const sy0 = best.minY * b, sy1 = Math.min(H, (best.maxY + 1) * b);
  let tx0 = sx1, tx1 = sx0 - 1, ty0 = sy1, ty1 = sy0 - 1;
  for (let y = sy0; y < sy1; y++) {
    for (let x = sx0; x < sx1; x++) {
      if (differs((y * W + x) * 4)) {
        if (x < tx0) tx0 = x; if (x > tx1) tx1 = x;
        if (y < ty0) ty0 = y; if (y > ty1) ty1 = y;
      }
    }
  }
  if (tx1 < tx0) return null;
  return trimToGridLines(W, H, { x: tx0, y: ty0, w: tx1 - tx0 + 1, h: ty1 - ty0 + 1 }, looseDiffers(img, paper));
}

// Per-channel median of the image's edge pixels.
function paperColor(img) {
  const { width: W, height: H, data } = img;
  const edge = [[], [], []];
  const pushPx = (x, y) => { const p = (y * W + x) * 4; edge[0].push(data[p]); edge[1].push(data[p + 1]); edge[2].push(data[p + 2]); };
  for (let x = 0; x < W; x++) { pushPx(x, 0); pushPx(x, H - 1); }
  for (let y = 1; y < H - 1; y++) { pushPx(0, y); pushPx(W - 1, y); }
  return edge.map((a) => a.sort((m, n) => m - n)[a.length >> 1]);
}

// Per-channel median of the pixels on a rectangular ring `gap` px outside `box` (inside-image parts only), or null.
function ringColor(img, box, gap) {
  const { width: W, height: H, data } = img;
  const ch = [[], [], []];
  const add = (x, y) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const p = (y * W + x) * 4;
    ch[0].push(data[p]); ch[1].push(data[p + 1]); ch[2].push(data[p + 2]);
  };
  const xa = box.x - gap, xb = box.x + box.w - 1 + gap, ya = box.y - gap, yb = box.y + box.h - 1 + gap;
  for (let x = xa; x <= xb; x++) { add(x, ya); add(x, yb); }
  for (let y = ya + 1; y < yb; y++) { add(xa, y); add(xb, y); }
  if (ch[0].length < 16) return null;
  return ch.map((a) => a.sort((m, n) => m - n)[a.length >> 1]);
}

// faint antialiased border lines: lower threshold than the blob mask
function looseDiffers(img, paper) {
  const data = img.data;
  return (p) => {
    const r = data[p], g = data[p + 1], bl = data[p + 2];
    if (Math.abs(r - paper[0]) < 1 && Math.abs(g - paper[1]) < 1 && Math.abs(bl - paper[2]) < 1) return false;
    return deltaE([r, g, bl], paper) > 2.5;
  };
}

// A hand-drawn rect is rarely exact: fine-tune each edge onto the outermost continuous grid line within `slack` image
// px of where the user put it (both directions; keep slack under ~0.4 x the cell pitch). Past the slack an edge only
// moves inward over blank bands (paper, row/column numbers, titles: no long run of ink), up to the first band with
// content, where it lands on a grid line if one is there. Otherwise it stays exactly where the user released it: the
// outer rows/columns of shaped charts (necklines, cut-outs) have content but are not continuous lines, and trimming
// past them would undo the user's drag. Falls back to the input if nothing sane remains.
// `pitch` (cell size in image px: a number, or { x, y } per axis) sets what counts as blank; without it edges only
// fine-tune within the slack.
export function snapRect(img, rect, slack = 0, pitch = 0) {
  const W = img.width, H = img.height;
  const x0 = Math.max(0, Math.round(rect.x)), y0 = Math.max(0, Math.round(rect.y));
  const x1 = Math.min(W, Math.round(rect.x + rect.w)), y1 = Math.min(H, Math.round(rect.y + rect.h));
  const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  if (box.w < 12 || box.h < 12) return box;
  const s = Math.max(0, Math.round(slack));
  const gx0 = Math.max(0, x0 - s), gy0 = Math.max(0, y0 - s), gx1 = Math.min(W, x1 + s), gy1 = Math.min(H, y1 + s);
  const grown = { x: gx0, y: gy0, w: gx1 - gx0, h: gy1 - gy0 };
  // paper = what surrounds the rect, not the image edge: a loosely framed photo has table colour at the edge, and
  // then every column inside the paper would count as a "line" and the rect would creep outward on each snap
  const paper = ringColor(img, grown, 3) || paperColor(img);
  const px = typeof pitch === 'number' ? pitch : pitch?.x || 0, py = typeof pitch === 'number' ? pitch : pitch?.y || 0;
  // a run of ink as long as BLANK_PITCH x pitch is content: one cell's edge (pitch + line) always is, a digit is not
  const blank = { x: BLANK_PITCH * px, y: BLANK_PITCH * py };
  const snapped = trimToGridLines(W, H, grown, looseDiffers(img, paper), { x0, y0, x1, y1, s, blank });
  return snapped.w >= 12 && snapped.h >= 12 ? snapped : box;
}

// one segment (breaks <= 3px, noise tolerant) holding >= frac of the extent as hits;
// stacked digits fail on coverage (glyph height < pitch)
function isLine(n, at, frac = 0.8) {
  let seg = 0, best = 0, gap = 0;
  for (let i = 0; i < n; i++) {
    if (at(i)) { seg++; gap = 0; if (seg > best) best = seg; } else if (++gap > 3) seg = 0;
  }
  return best >= frac * n;
}

// A band (row or column) is blank when its longest run of paper-differing pixels (1px gaps bridged) is under
// BLANK_PITCH x the cell pitch along the band. Paper, row/column numbers and small text qualify; any chart content
// does not, since even one cell's edge is a run of pitch + line width. sample-1 p9 margin digits: runs <= 0.63 x pitch.
const BLANK_PITCH = 0.8;
function isBlank(n, at, maxRun) {
  let seg = 0, best = 0, gap = 0;
  for (let i = 0; i < n; i++) {
    if (at(i)) { seg++; gap = 0; if (seg > best) best = seg; } else if (++gap > 1) seg = 0;
  }
  return best < maxRun;
}

// From the edge `start`, step `dir` (+1 inward from left/top, -1 from right/bottom) over blank bands, never reaching
// `stop`. If that crosses more than `s` px, return the new edge: a grid line at the first band with content (within
// s), else that band. Otherwise -1 (the edge stays).
function walkBlank(start, dir, stop, s, blank, line, exact) {
  let p = start;
  while (p !== stop && blank(p)) p += dir;
  if (p === stop || Math.abs(p - start) <= s) return -1;
  for (let k = -1; k <= s; k++) {
    const q = p + k * dir;
    if ((stop - q) * dir <= 0) break;
    if (line(q)) return !exact(q) && exact(q + dir) ? q + dir : q;
  }
  return p;
}

// Numbers/text hugging the border get pooled into the blob; trim the bbox to the outermost
// continuous lines: a column/row whose paper-differing pixels (+/-1 px across the line) form one
// run, gaps <= 1px bridged, covering >= 80% of the bbox extent. Stacked digits have gaps between
// glyphs, so they fail; faint lines of any contrast pass.
// `lim` (snapRect only): the user's edges { x0, y0, x1 (excl), y1 (excl), s }. Each edge then searches only within
// +/- s of the user's edge; if no line is there it may still cross blank bands (walkBlank), else it keeps the user's
// edge. Without lim (suggestChartRect) the search
// spans the whole box, as before.
function trimToGridLines(W, H, box, differs, lim = null) {
  let { x, y, w, h } = box;
  const hit = (px, py, dx, dy) => {
    for (let k = -1; k <= 1; k++) {
      const cx = px + k * dx, cy = py + k * dy;
      if (cx >= 0 && cy >= 0 && cx < W && cy < H && differs((cy * W + cx) * 4)) return true;
    }
    return false;
  };
  for (let pass = 0; pass < 2; pass++) {
    const colLine = (cx) => isLine(h, (j) => hit(cx, y + j, 1, 0));
    // search ranges (inclusive): the whole box, or the +/- s window around each user edge
    const lHi = lim ? Math.min(x + w - 1, lim.x0 + lim.s) : x + w - 1;
    const rLo = lim ? Math.max(x, lim.x1 - 1 - lim.s) : x;
    let l = -1, r = -1;
    for (let cx = x; cx <= lHi && l < 0; cx++) if (colLine(cx)) l = cx;
    for (let cx = x + w - 1; cx >= rLo && r < 0; cx--) if (colLine(cx)) r = cx;
    // dilation can pull the edge 1px outside the real line: step inward if the exact column is the line
    const colExact = (cx) => isLine(h, (j) => differs(((y + j) * W + cx) * 4));
    if (l >= 0 && !colExact(l) && l + 1 <= lHi && colExact(l + 1)) l++;
    if (r >= 0 && !colExact(r) && r - 1 >= rLo && colExact(r - 1)) r--;
    if (lim) { // no line near an edge: cross blank bands, else keep the user's edge (pass 1 starts from the grown box)
      const blankCol = (cx) => isBlank(h, (j) => differs(((y + j) * W + cx) * 4), lim.blank.y); // runs go down: y pitch
      const mid = x + (w >> 1); // without a pitch nothing is blank, so the walk never moves
      if (l < 0) { const a = pass ? x : lim.x0, e = walkBlank(a, 1, mid, lim.s, blankCol, colLine, colExact); l = e >= 0 ? e : a; }
      if (r < 0) { const a = pass ? x + w - 1 : lim.x1 - 1, e = walkBlank(a, -1, mid, lim.s, blankCol, colLine, colExact); r = e >= 0 ? e : a; }
    }
    if (l >= 0 && r > l) { w = r - l + 1; x = l; }
    const rowLine = (ry) => isLine(w, (i) => hit(x + i, ry, 0, 1));
    const tHi = lim ? Math.min(y + h - 1, lim.y0 + lim.s) : y + h - 1;
    const bLo = lim ? Math.max(y, lim.y1 - 1 - lim.s) : y;
    let t = -1, b = -1;
    for (let ry = y; ry <= tHi && t < 0; ry++) if (rowLine(ry)) t = ry;
    for (let ry = y + h - 1; ry >= bLo && b < 0; ry--) if (rowLine(ry)) b = ry;
    const rowExact = (ry) => isLine(w, (i) => differs((ry * W + x + i) * 4));
    if (t >= 0 && !rowExact(t) && t + 1 <= tHi && rowExact(t + 1)) t++;
    if (b >= 0 && !rowExact(b) && b - 1 >= bLo && rowExact(b - 1)) b--;
    if (lim) {
      const blankRow = (ry) => isBlank(w, (i) => differs((ry * W + x + i) * 4), lim.blank.x);
      const mid = y + (h >> 1);
      if (t < 0) { const a = pass ? y : lim.y0, e = walkBlank(a, 1, mid, lim.s, blankRow, rowLine, rowExact); t = e >= 0 ? e : a; }
      if (b < 0) { const a = pass ? y + h - 1 : lim.y1 - 1, e = walkBlank(a, -1, mid, lim.s, blankRow, rowLine, rowExact); b = e >= 0 ? e : a; }
    }
    if (t >= 0 && b > t) { h = b - t + 1; y = t; }
  }
  return { x, y, w, h };
}
