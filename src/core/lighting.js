// Even out lighting by fitting a smooth brightness surface to the PAPER only and dividing it out.
// Paper is mapped to white, so this also white-balances. Cost is O(pixels).
//
// 1. Split the image into 8x8 blocks (mean RGB each). Candidate paper blocks are flat (no lines/text/edges)
//    (no edge anywhere inside, so thin grid lines disqualify their blocks) and low-chroma.
// 2. Candidate regions that are large and span the page are used (not necessarily touching the border). A quadratic (cubic if paper covers most of
//    the image) polynomial in log-brightness (per channel) is fitted to them
//    by iteratively reweighted least squares: blocks far from the current surface (chart cells) are dropped.
// 3. The surface is evaluated on the block grid and bilinearly upsampled; output = clamp(pixel / surface * 255).
// If too little of the image is paper (e.g. the user cropped to the chart), the surface would be a guess, so the
// image is returned unchanged; callers can check this with paperCoverage().
const BLOCK = 8;
const EDGE_REL = 0.02, EDGE_ABS = 2; // max neighbour-pixel luminance step allowed in a paper block: mean*0.02 + 2
const CHROMA_MAX = 0.3;        // (max-min)/max of a paper candidate (warm cast ~0.15)
const ENVELOPE_ITERS = 12, FINAL_ITERS = 3, BELOW_WEIGHT = 0.03; // upper-envelope rounds, then inlier-only rounds
const INLIER_LO = 0.94, INLIER_HI = 1.06;        // block / surface ratio accepted as paper
const SPAN_MIN = 0.5, SPREAD_MIN = 0.6;  // region must span half the image; plane fit unless paper surrounds the page
const MIN_PAPER_BLOCKS = 12;  // smallest margin region accepted as paper
export const MIN_PAPER_COVERAGE = 0.01; // fraction of blocks that must be paper for normalization to be applied

function blockValues(img) {
  const { width: W, height: H, data } = img;
  const bw = Math.ceil(W / BLOCK), bh = Math.ceil(H / BLOCK);
  const vals = new Float32Array(bw * bh * 3);
  const flat = new Uint8Array(bw * bh);
  const lumAt = (x, y) => { const p = (y * W + x) * 4; return 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]; };
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const x0 = bx * BLOCK, y0 = by * BLOCK, x1 = Math.min(W, x0 + BLOCK), y1 = Math.min(H, y0 + BLOCK);
      let n = 0, r = 0, g = 0, b = 0, l1 = 0, edge = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const p = (y * W + x) * 4;
          r += data[p]; g += data[p + 1]; b += data[p + 2]; n++;
          const l = lumAt(x, y);
          l1 += l;
          if (x + 1 < x1) edge = Math.max(edge, Math.abs(lumAt(x + 1, y) - l));
          if (y + 1 < y1) edge = Math.max(edge, Math.abs(lumAt(x, y + 1) - l));
        }
      }
      const o = (by * bw + bx) * 3;
      vals[o] = r / n; vals[o + 1] = g / n; vals[o + 2] = b / n;
      const mean = l1 / n;
      const sliver = x1 - x0 < 4 || y1 - y0 < 4 ? W >= 4 && H >= 4 : false; // 1-3px remainder strips are just a border line
      flat[by * bw + bx] = !sliver && edge <= EDGE_REL * mean + EDGE_ABS ? 1 : 0; // any thin line or edge disqualifies the block
    }
  }
  return { bw, bh, vals, flat };
}

// Polynomial terms u^i v^j (i + j <= degree); an axis the paper does not span gets no terms (no extrapolation).
function makeTerms(degree, useU, useV) {
  const t = [];
  for (let i = 0; i <= degree; i++) for (let j = 0; i + j <= degree; j++) if ((useU || !i) && (useV || !j)) t.push([i, j]);
  return t;
}
const basis = (u, v, terms) => terms.map(([i, j]) => u ** i * v ** j);

function solveSym(A, B, n, m) { // A: n x n (array of rows), B: n x m; Gaussian elimination with pivoting
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]]; [B[c], B[piv]] = [B[piv], B[c]];
    const d = A[c][c] || 1e-12;
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / d;
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      for (let k = 0; k < m; k++) B[r][k] -= f * B[c][k];
    }
  }
  const X = Array.from({ length: n }, () => new Array(m).fill(0));
  for (let r = n - 1; r >= 0; r--) {
    for (let k = 0; k < m; k++) {
      let s = B[r][k];
      for (let c = r + 1; c < n; c++) s -= A[r][c] * X[c][k];
      X[r][k] = s / (A[r][r] || 1e-12);
    }
  }
  return X;
}

// Fit the paper surface. Returns { coverage, coef: [[deg, coef per channel]] } or coverage only when no fit.
function fitPaper(img) {
  const { bw, bh, vals, flat } = blockValues(img);
  const nb = bw * bh;
  const cand = new Uint8Array(nb);
  const logv = new Float32Array(nb * 3);
  const U = new Float32Array(nb), V = new Float32Array(nb);
  let nc = 0;
  for (let i = 0; i < nb; i++) {
    const r = vals[i * 3], g = vals[i * 3 + 1], b = vals[i * 3 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    U[i] = bw > 1 ? ((i % bw) / (bw - 1)) * 2 - 1 : 0;
    V[i] = bh > 1 ? (((i / bw) | 0) / (bh - 1)) * 2 - 1 : 0;
    if (flat[i] && mx >= 30 && (mx - mn) / mx <= CHROMA_MAX) {
      cand[i] = 1; nc++;
      for (let k = 0; k < 3; k++) logv[i * 3 + k] = Math.log(Math.max(1, vals[i * 3 + k]));
    }
  }
  if (!nc) return { coverage: 0, bw, bh };
  // Keep candidate regions that are big and span the page (margins, bands, rings, page interiors); small isolated
  // regions (the inside of a pale chart cell) are dropped. Darker neutral regions (table) are rejected below by the
  // upper-envelope fit, so no border-connectivity is required.
  const comp = new Int32Array(nb).fill(-1);
  const keep = new Uint8Array(nb);
  const minBlocks = Math.min(MIN_PAPER_BLOCKS, Math.ceil(nb / 4));
  const stack = [];
  let id = 0, total = 0, gx0 = bw, gx1 = -1, gy0 = bh, gy1 = -1;
  for (let s0 = 0; s0 < nb; s0++) {
    if (!cand[s0] || comp[s0] >= 0) continue;
    const members = [];
    let x0 = bw, x1 = -1, y0 = bh, y1 = -1;
    stack.push(s0); comp[s0] = id;
    while (stack.length) {
      const i = stack.pop(), x = i % bw, y = (i / bw) | 0;
      members.push(i);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && cand[i - 1] && comp[i - 1] < 0) { comp[i - 1] = id; stack.push(i - 1); }
      if (x < bw - 1 && cand[i + 1] && comp[i + 1] < 0) { comp[i + 1] = id; stack.push(i + 1); }
      if (y > 0 && cand[i - bw] && comp[i - bw] < 0) { comp[i - bw] = id; stack.push(i - bw); }
      if (y < bh - 1 && cand[i + bw] && comp[i + bw] < 0) { comp[i + bw] = id; stack.push(i + bw); }
    }
    id++;
    const spans = (x1 - x0 + 1) >= SPAN_MIN * bw || (y1 - y0 + 1) >= SPAN_MIN * bh;
    if (members.length >= minBlocks && spans) {
      for (const i of members) keep[i] = 1;
      total += members.length;
      if (x0 < gx0) gx0 = x0; if (x1 > gx1) gx1 = x1; if (y0 < gy0) gy0 = y0; if (y1 > gy1) gy1 = y1;
    }
  }
  if (!total) return { coverage: 0, bw, bh };
  for (let i = 0; i < nb; i++) cand[i] = keep[i];
  nc = total;
  const useU = (gx1 - gx0 + 1) >= SPREAD_MIN * bw, useV = (gy1 - gy0 + 1) >= SPREAD_MIN * bh; // axes the paper spans
  // Paper is the brightest low-chroma material, so fit an upper envelope: blocks below the current surface
  // (gray grid lines, pale cells) get ~no weight, then finish with a symmetric fit on the inliers only.
  const degree = nc < 12 ? 0 : nc < 24 || !(useU && useV) ? 1 : nc >= nb * 0.5 ? 3 : 2;
  const terms = makeTerms(degree, useU, useV);
  const nt = terms.length;
  const w = new Float32Array(nb);
  for (let i = 0; i < nb; i++) w[i] = cand[i];
  let coef = null, count = nc;
  const surf = (i, k) => {
    const f = basis(U[i], V[i], terms);
    let s = 0;
    for (let a = 0; a < nt; a++) s += f[a] * coef.X[a][k];
    return s;
  };
  for (let it = 0; it < ENVELOPE_ITERS + FINAL_ITERS; it++) {
    const A = Array.from({ length: nt }, () => new Array(nt).fill(0));
    const B = Array.from({ length: nt }, () => new Array(3).fill(0));
    for (let i = 0; i < nb; i++) {
      if (!w[i]) continue;
      const f = basis(U[i], V[i], terms);
      for (let a = 0; a < nt; a++) {
        for (let c = 0; c < nt; c++) A[a][c] += w[i] * f[a] * f[c];
        for (let k = 0; k < 3; k++) B[a][k] += w[i] * f[a] * logv[i * 3 + k];
      }
    }
    for (let a = 0; a < nt; a++) A[a][a] += 1e-6;
    coef = { terms, X: solveSym(A, B, nt, 3) };
    count = 0;
    for (let i = 0; i < nb; i++) {
      if (!cand[i]) continue;
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < 3; k++) {
        const r = Math.exp(logv[i * 3 + k] - surf(i, k));
        if (r < lo) lo = r; if (r > hi) hi = r;
      }
      const inlier = lo >= INLIER_LO && hi <= INLIER_HI;
      if (inlier) count++;
      if (it < ENVELOPE_ITERS) w[i] = lo >= 0.97 ? 1 : BELOW_WEIGHT;
      else w[i] = inlier ? 1 : 0;
    }
    if (!count) return { coverage: 0, bw, bh };
  }
  return { coverage: count / nb, bw, bh, coef };
}

// Fraction (0..1) of the image that looks like paper. normalizeLighting leaves the image unchanged below
// MIN_PAPER_COVERAGE; the UI can use this to tell the user to include the paper margin.
export function paperCoverage(img) {
  return fitPaper(img).coverage;
}

export function normalizeLighting(img) {
  const { width: W, height: H, data } = img;
  const out = new ImageData(new Uint8ClampedArray(data), W, H);
  const fit = fitPaper(img);
  if (fit.coverage < MIN_PAPER_COVERAGE || !fit.coef) return out;
  const { bw, bh, coef } = fit;
  // surface on the block grid (block centers), per channel
  const S = [new Float32Array(bw * bh), new Float32Array(bw * bh), new Float32Array(bw * bh)];
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const u = bw > 1 ? (bx / (bw - 1)) * 2 - 1 : 0, v = bh > 1 ? (by / (bh - 1)) * 2 - 1 : 0;
      const f = basis(u, v, coef.terms);
      for (let k = 0; k < 3; k++) {
        let s = 0;
        for (let a = 0; a < f.length; a++) s += f[a] * coef.X[a][k];
        S[k][by * bw + bx] = Math.exp(s);
      }
    }
  }
  const o = out.data;
  for (let y = 0; y < H; y++) {
    const fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / BLOCK - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(bh - 1, y0 + 1), ay = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(bw - 1, Math.max(0, (x + 0.5) / BLOCK - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(bw - 1, x0 + 1), ax = fx - x0;
      const p = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) {
        const s = S[k];
        const B = (s[y0 * bw + x0] * (1 - ax) + s[y0 * bw + x1] * ax) * (1 - ay)
          + (s[y1 * bw + x0] * (1 - ax) + s[y1 * bw + x1] * ax) * ay;
        o[p + k] = Math.round((data[p + k] / Math.max(1, B)) * 255);
      }
      o[p + 3] = 255;
    }
  }
  return out;
}
