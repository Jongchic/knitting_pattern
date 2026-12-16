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

export function detectGrid(img, rect) {
  const { width: W, height: H, data } = img;
  const x0 = Math.max(0, Math.round(rect.x)), y0 = Math.max(0, Math.round(rect.y));
  const x1 = Math.min(W, Math.round(rect.x + rect.w)), y1 = Math.min(H, Math.round(rect.y + rect.h));
  const rw = x1 - x0, rh = y1 - y0;
  if (rw < 12 || rh < 12) return { cols: 0, rows: 0 };
  const gray = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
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
  return { cols: Math.round(rw / pc), rows: Math.round(rh / pr) };
}

// Largest non-paper connected blob (on a downscaled mask), as a rect in original coordinates.
export function suggestChartRect(img) {
  const { width: W, height: H, data } = img;
  const b = Math.max(1, Math.ceil(Math.max(W, H) / 600)); // block size => long side ~600
  const gw = Math.ceil(W / b), gh = Math.ceil(H / b);

  // paper color: per-channel median of edge pixels
  const edge = [[], [], []];
  const pushPx = (x, y) => { const p = (y * W + x) * 4; edge[0].push(data[p]); edge[1].push(data[p + 1]); edge[2].push(data[p + 2]); };
  for (let x = 0; x < W; x++) { pushPx(x, 0); pushPx(x, H - 1); }
  for (let y = 1; y < H - 1; y++) { pushPx(0, y); pushPx(W - 1, y); }
  const paper = edge.map((a) => a.sort((m, n) => m - n)[a.length >> 1]);

  // pixel differs from paper (cheap prefilter, then deltaE > 15); a block is "on" if any pixel is
  const diffCache = new Map();
  const differs = (p) => {
    const r = data[p], g = data[p + 1], bl = data[p + 2];
    if (Math.abs(r - paper[0]) < 4 && Math.abs(g - paper[1]) < 4 && Math.abs(bl - paper[2]) < 4) return false;
    const key = (r << 16) | (g << 8) | bl;
    let v = diffCache.get(key);
    if (v === undefined) { v = deltaE([r, g, bl], paper) > 15; diffCache.set(key, v); }
    return v;
  };
  const mask = new Uint8Array(gw * gh);
  for (let y = 0; y < H; y++) {
    const gy = (y / b) | 0;
    for (let x = 0; x < W; x++) {
      const gi = gy * gw + ((x / b) | 0);
      if (!mask[gi] && differs((y * W + x) * 4)) mask[gi] = 1;
    }
  }

  // 8-connected components; keep the one with the most mask cells
  const seen = new Uint8Array(gw * gh);
  let best = null;
  const stack = [];
  for (let s = 0; s < gw * gh; s++) {
    if (!mask[s] || seen[s]) continue;
    let area = 0, minX = gw, minY = gh, maxX = -1, maxY = -1;
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const i = stack.pop();
      const x = i % gw, y = (i / gw) | 0;
      area++;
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
    if (!best || area > best.area) best = { area, minX, minY, maxX, maxY };
  }
  if (!best || best.area * b * b < 0.01 * W * H) return null;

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
  return { x: tx0, y: ty0, w: tx1 - tx0 + 1, h: ty1 - ty0 + 1 };
}
