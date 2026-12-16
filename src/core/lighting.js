// Even out lighting by fitting a smooth brightness surface to the PAPER only and dividing it out.
// Paper is mapped to white, so this also white-balances. Cost is O(pixels).
//
// 1. Split the image into 8x8 blocks (mean RGB each). Candidate paper blocks are flat (no lines/text/edges)
//    and low-chroma.
// 2. Only the largest candidate region touching the image border is used. A quadratic (cubic if paper covers most of
//    the image) polynomial in log-brightness (per channel) is fitted to them
//    by iteratively reweighted least squares: blocks far from the current surface (chart cells) are dropped.
// 3. The surface is evaluated on the block grid and bilinearly upsampled; output = clamp(pixel / surface * 255).
// If too little of the image is paper (e.g. the user cropped to the chart), the surface would be a guess, so the
// image is returned unchanged; callers can check this with paperCoverage().
const BLOCK = 8;
const FLAT_MAX = 0.08;         // block luminance std / mean: grid lines, text and cell edges are not flat
const CHROMA_MAX = 0.3;        // (max-min)/max of a paper candidate (warm cast ~0.15)
const ENVELOPE_ITERS = 8, FINAL_ITERS = 3, BELOW_WEIGHT = 0.03; // upper-envelope rounds, then inlier-only rounds
const INLIER_LO = 0.94, INLIER_HI = 1.06;        // block / surface ratio accepted as paper
const MIN_PAPER_BLOCKS = 12;  // smallest margin region accepted as paper
export const MIN_PAPER_COVERAGE = 0.04; // fraction of blocks that must be paper for normalization to be applied

function blockValues(img) {
  const { width: W, height: H, data } = img;
  const bw = Math.ceil(W / BLOCK), bh = Math.ceil(H / BLOCK);
  const vals = new Float32Array(bw * bh * 3);
  const flat = new Uint8Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let n = 0, r = 0, g = 0, b = 0, l1 = 0, l2 = 0;
      for (let y = by * BLOCK; y < Math.min(H, by * BLOCK + BLOCK); y++) {
        for (let x = bx * BLOCK; x < Math.min(W, bx * BLOCK + BLOCK); x++) {
          const p = (y * W + x) * 4;
          const l = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
          r += data[p]; g += data[p + 1]; b += data[p + 2]; l1 += l; l2 += l * l; n++;
        }
      }
      const o = (by * bw + bx) * 3;
      vals[o] = r / n; vals[o + 1] = g / n; vals[o + 2] = b / n;
      const mean = l1 / n, sd = Math.sqrt(Math.max(0, l2 / n - mean * mean));
      flat[by * bw + bx] = sd <= FLAT_MAX * Math.max(mean, 1) ? 1 : 0;
    }
  }
  return { bw, bh, vals, flat };
}

const basis = (u, v, deg) => { // deg 0 constant, 1 plane, 2 quadratic, 3 full cubic
  if (deg === 0) return [1];
  if (deg === 1) return [1, u, v];
  if (deg === 2) return [1, u, v, u * u, u * v, v * v];
  return [1, u, v, u * u, u * v, v * v, u * u * u, u * u * v, u * v * v, v * v * v];
};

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
  // Paper is the single largest 4-connected region of candidates that touches the image border: chart cells are
  // enclosed by grid lines (not flat), so their interiors never join the margin and cannot pull the fit.
  const comp = new Int32Array(nb).fill(-1);
  let bestId = -1, bestSize = 0, id = 0;
  const stack = [];
  for (let s0 = 0; s0 < nb; s0++) {
    if (!cand[s0] || comp[s0] >= 0) continue;
    let size = 0, border = false;
    stack.push(s0); comp[s0] = id;
    while (stack.length) {
      const i = stack.pop(), x = i % bw, y = (i / bw) | 0;
      size++;
      if (x === 0 || y === 0 || x === bw - 1 || y === bh - 1) border = true;
      if (x > 0 && cand[i - 1] && comp[i - 1] < 0) { comp[i - 1] = id; stack.push(i - 1); }
      if (x < bw - 1 && cand[i + 1] && comp[i + 1] < 0) { comp[i + 1] = id; stack.push(i + 1); }
      if (y > 0 && cand[i - bw] && comp[i - bw] < 0) { comp[i - bw] = id; stack.push(i - bw); }
      if (y < bh - 1 && cand[i + bw] && comp[i + bw] < 0) { comp[i + bw] = id; stack.push(i + bw); }
    }
    if (border && size > bestSize) { bestSize = size; bestId = id; }
    id++;
  }
  if (bestId < 0 || bestSize < MIN_PAPER_BLOCKS) return { coverage: 0, bw, bh };
  for (let i = 0; i < nb; i++) if (comp[i] !== bestId) cand[i] = 0;
  nc = bestSize;
  // Paper is the brightest low-chroma material, so fit an upper envelope: blocks below the current surface
  // (gray grid lines, pale cells) get ~no weight, then finish with a symmetric fit on the inliers only.
  const deg = nc >= 60 ? (nc >= nb * 0.5 ? 3 : 2) : nc >= 12 ? 1 : 0;
  const nt = basis(0, 0, deg).length;
  const w = new Float32Array(nb);
  for (let i = 0; i < nb; i++) w[i] = cand[i];
  let coef = null, count = nc;
  const surf = (i, k) => {
    const f = basis(U[i], V[i], deg);
    let s = 0;
    for (let a = 0; a < nt; a++) s += f[a] * coef.X[a][k];
    return s;
  };
  for (let it = 0; it < ENVELOPE_ITERS + FINAL_ITERS; it++) {
    const A = Array.from({ length: nt }, () => new Array(nt).fill(0));
    const B = Array.from({ length: nt }, () => new Array(3).fill(0));
    for (let i = 0; i < nb; i++) {
      if (!w[i]) continue;
      const f = basis(U[i], V[i], deg);
      for (let a = 0; a < nt; a++) {
        for (let c = 0; c < nt; c++) A[a][c] += w[i] * f[a] * f[c];
        for (let k = 0; k < 3; k++) B[a][k] += w[i] * f[a] * logv[i * 3 + k];
      }
    }
    for (let a = 0; a < nt; a++) A[a][a] += 1e-6;
    coef = { deg, X: solveSym(A, B, nt, 3) };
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
      const f = basis(u, v, coef.deg);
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
