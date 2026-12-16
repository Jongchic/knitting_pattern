// Even out lighting by fitting a smooth brightness surface to the PAPER only and dividing it out.
// Paper is mapped to white, so this also white-balances. Cost is O(pixels).
//
// 1. Split the image into 8x8 blocks (mean RGB each). Candidate paper blocks are flat (no lines/text/edges inside,
//    judged on row/column-averaged luminance against the image's own noise level, so thin grid lines disqualify
//    their blocks but sensor noise and JPEG do not) and low-chroma.
// 2. Candidate regions that are large and span the page are used (not necessarily touching the border). A quadratic (cubic if paper covers most of
//    the image) polynomial in log-brightness (per channel) is fitted to them
//    by iteratively reweighted least squares: blocks far from the current surface (chart cells) are dropped.
// 3. The surface is evaluated on the block grid and bilinearly upsampled; output = clamp(pixel / surface * 255).
// If too little of the image is paper (e.g. the user cropped to the chart), the surface would be a guess, so the
// image is returned unchanged; callers can check this with paperCoverage().
const BLOCK = 8;
const EDGE_REL = 0.01, EDGE_ABS = 1; // allowed step between adjacent row/column mean profiles of a paper block: mean*0.01 + 1 + NOISE_K*sigma
const NOISE_K = 4.5;           // sigma multiples of the image's own noise allowed on top (sensor noise, JPEG)
const LINE_BASE = 1;             // fixed allowance (levels) on the mean |step| over the window
const LINE_K = 3;                 // spreads of the mean |step| allowed above pure noise
const LINE_OWN = 2;             // ... and the block's own step must be at least this many sigma in the same direction
const LINE_SIGMA = 1.2, MAX_WINDOW = 9; // long profile spans enough blocks that its noise drops to ~LINE_SIGMA (at most MAX_WINDOW blocks)
const HIST_RES = 4, HIST_MAX = 64 * HIST_RES; // histogram of profile steps (quarter levels) for the noise estimate
const CHROMA_MAX = 0.3;        // (max-min)/max of a paper candidate (warm cast ~0.15)
const ENVELOPE_ITERS = 12, FINAL_ITERS = 3, BELOW_WEIGHT = 0.03; // upper-envelope rounds, then inlier-only rounds
const ENVELOPE_LO = 0.90;       // blocks at or above 0.9x the current surface drive the upper-envelope fit
const INLIER_LO = 0.94, INLIER_HI = 1.06;        // block / surface ratio accepted as paper
const SPAN_MIN = 0.5, SPREAD_MIN = 0.6;  // region must span half the image; plane fit unless paper surrounds the page
const MIN_PAPER_BLOCKS = 12;  // smallest margin region accepted as paper
export const MIN_PAPER_COVERAGE = 0.01; // fraction of blocks that must be paper for normalization to be applied

// Per block: mean RGB and an "edge" measure. The luminance is averaged along the block's rows and along its
// columns (8 samples each, which cuts independent sensor noise by ~sqrt(8)); the edge is the largest step between
// neighbouring profile entries. A line or edge that crosses the block survives the averaging at full contrast, while
// noise does not. The allowed step is a small fixed part plus NOISE_K x the image's own noise, estimated as the median
// profile step over all blocks (so it adapts to noisy or JPEG-compressed photos and stays tiny on clean images).
function blockValues(img) {
  const { width: W, height: H, data } = img;
  const bw = Math.ceil(W / BLOCK), bh = Math.ceil(H / BLOCK);
  const vals = new Float32Array(bw * bh * 3);
  const edges = new Float32Array(bw * bh);
  const means = new Float32Array(bw * bh);
  const sliver = new Uint8Array(bw * bh);
  const colSum = new Float32Array(bw * bh * BLOCK), rowSum = new Float32Array(bw * bh * BLOCK); // per-block column/row luminance sums
  const nxOf = new Uint8Array(bw * bh), nyOf = new Uint8Array(bw * bh);
  const hist = new Uint32Array(HIST_MAX + 1);
  let nHist = 0;
  const colS = new Float32Array(BLOCK), rowS = new Float32Array(BLOCK);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const x0 = bx * BLOCK, y0 = by * BLOCK, x1 = Math.min(W, x0 + BLOCK), y1 = Math.min(H, y0 + BLOCK);
      const nx = x1 - x0, ny = y1 - y0;
      let r = 0, g = 0, b = 0, l1 = 0;
      colS.fill(0); rowS.fill(0);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const p = (y * W + x) * 4;
          r += data[p]; g += data[p + 1]; b += data[p + 2];
          const l = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
          l1 += l; colS[x - x0] += l; rowS[y - y0] += l;
        }
      }
      const n = nx * ny, bi = by * bw + bx, o = bi * 3;
      vals[o] = r / n; vals[o + 1] = g / n; vals[o + 2] = b / n;
      means[bi] = l1 / n;
      sliver[bi] = nx < 4 || ny < 4 ? (W >= 4 && H >= 4 ? 1 : 0) : 0; // 1-3px remainder strips are just a border line
      for (let i = 0; i < BLOCK; i++) { colSum[bi * BLOCK + i] = colS[i]; rowSum[bi * BLOCK + i] = rowS[i]; }
      nxOf[bi] = nx; nyOf[bi] = ny;
      let edge = 0;
      for (let i = 0; i + 1 < nx; i++) {
        const d = Math.abs(colS[i + 1] - colS[i]) / ny;
        if (d > edge) edge = d;
        hist[Math.min(HIST_MAX, Math.round(d * HIST_RES))]++; nHist++;
      }
      for (let i = 0; i + 1 < ny; i++) {
        const d = Math.abs(rowS[i + 1] - rowS[i]) / nx;
        if (d > edge) edge = d;
        hist[Math.min(HIST_MAX, Math.round(d * HIST_RES))]++; nHist++;
      }
      edges[bi] = edge;
    }
  }
  // Median absolute step -> sigma of the step (|N(0,s)| has median 0.6745 s). Real edges are a small minority of steps.
  let acc = 0, med = 0;
  for (let i = 0; i <= HIST_MAX; i++) { acc += hist[i]; if (acc * 2 >= nHist) { med = i / HIST_RES; break; } }
  const sigma = Math.min(12, med / 0.6745);
  // Line consistency: a thin light grid line is a step at the same position in every block along it, while noise steps
  // are random, so the mean |step| over a window of n blocks along the line separates them (noise: ~0.8 sigma with
  // spread 0.6 sigma / sqrt(n); a line: its full contrast). Absolute steps are used because the cells beside a line
  // differ in colour, which flips or cancels signed steps. n comes from the noise level (1 on clean images, where
  // the single-block test is already exact). The block itself must also show a step there, so a window that reaches
  // past the edge of the chart cannot reject the paper margin next to it.
  const nWin = Math.max(1, Math.min(MAX_WINDOW, Math.ceil((sigma / LINE_SIGMA) ** 2)));
  const nv = Math.min(nWin, bh), nh = Math.min(nWin, bw);
  const nLimFor = (m) => LINE_BASE + 0.8 * sigma + LINE_K * 0.6 * sigma / Math.sqrt(m); // expected mean |step| of pure noise + margin
  const S = BLOCK - 1;
  const cp = new Float64Array((bh + 1) * bw * S), rp = new Float64Array(bh * (bw + 1) * S); // prefix sums of |step| per index
  const own = new Uint8Array(bw * bh), tint = new Uint8Array(bw * bh); // own: passes the single-block edge test; tint: not paper-coloured
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const bi = by * bw + bx;
    for (let i = 0; i < S; i++) {
      const dc = i + 1 < nxOf[bi] ? Math.abs(colSum[bi * BLOCK + i + 1] - colSum[bi * BLOCK + i]) / nyOf[bi] : 0;
      const dr = i + 1 < nyOf[bi] ? Math.abs(rowSum[bi * BLOCK + i + 1] - rowSum[bi * BLOCK + i]) / nxOf[bi] : 0;
      cp[((by + 1) * bw + bx) * S + i] = cp[(by * bw + bx) * S + i] + dc;
      rp[(by * (bw + 1) + bx + 1) * S + i] = rp[(by * (bw + 1) + bx) * S + i] + dr;
    }
    const r = vals[bi * 3], g = vals[bi * 3 + 1], b = vals[bi * 3 + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    own[bi] = !sliver[bi] && edges[bi] <= EDGE_REL * means[bi] + EDGE_ABS + NOISE_K * sigma ? 1 : 0;
    tint[bi] = mx >= 30 && (mx - mn) / mx <= CHROMA_MAX ? 0 : 1;
  }
  const half = nWin >> 1;
  const flat = new Uint8Array(bw * bh);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const bi = by * bw + bx;
    if (!own[bi] || tint[bi]) continue; // any thin line or edge disqualifies the block; coloured/dark blocks are not paper
    if (nWin > 1) {
      // Per step position i the window is the run of blocks around this one (at most nWin long) that are edge-free or
      // show a step at that same position: it stops at other strong structure (the chart's outer border, text), so a
      // margin block is never judged by the chart next to it, but runs through the blocks of a continuing line.
      const gate = LINE_OWN * sigma, join = LINE_BASE + 2 * sigma;
      let ok = true;
      for (let i = 0; i + 1 < nxOf[bi] && ok; i++) {
        const dOwn = Math.abs(colSum[bi * BLOCK + i + 1] - colSum[bi * BLOCK + i]) / nyOf[bi];
        if (dOwn < gate) continue;
        const dAt = (y) => cp[((y + 1) * bw + bx) * S + i] - cp[(y * bw + bx) * S + i];
        let y0 = by, y1 = by + 1;
        while (y0 > by - half && y0 > 0 && (own[(y0 - 1) * bw + bx] || dAt(y0 - 1) >= join)) y0--;
        while (y1 < by + 1 + half - (nWin & 1 ? 0 : 1) && y1 < bh && (own[y1 * bw + bx] || dAt(y1) >= join)) y1++;
        const m = y1 - y0;
        if (m > 1 && (cp[(y1 * bw + bx) * S + i] - cp[(y0 * bw + bx) * S + i]) / m > nLimFor(m) + means[bi] * EDGE_REL) ok = false;
      }
      for (let i = 0; i + 1 < nyOf[bi] && ok; i++) {
        const dOwn = Math.abs(rowSum[bi * BLOCK + i + 1] - rowSum[bi * BLOCK + i]) / nxOf[bi];
        if (dOwn < gate) continue;
        const dAt = (x) => rp[(by * (bw + 1) + x + 1) * S + i] - rp[(by * (bw + 1) + x) * S + i];
        let x0 = bx, x1 = bx + 1;
        while (x0 > bx - half && x0 > 0 && (own[by * bw + x0 - 1] || dAt(x0 - 1) >= join)) x0--;
        while (x1 < bx + 1 + half - (nWin & 1 ? 0 : 1) && x1 < bw && (own[by * bw + x1] || dAt(x1) >= join)) x1++;
        const m = x1 - x0;
        if (m > 1 && (rp[(by * (bw + 1) + x1) * S + i] - rp[(by * (bw + 1) + x0) * S + i]) / m > nLimFor(m) + means[bi] * EDGE_REL) ok = false;
      }
      if (!ok) continue;
    }
    flat[bi] = 1;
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
  const w = new Float32Array(nb);
  for (let i = 0; i < nb; i++) w[i] = cand[i];
  let coef = null, count = nc;
  const surf = (i, k) => {
    const f = basis(U[i], V[i], coef.terms);
    let s = 0;
    for (let a = 0; a < f.length; a++) s += f[a] * coef.X[a][k];
    return s;
  };
  for (let it = 0; it < ENVELOPE_ITERS + FINAL_ITERS; it++) {
    const nt = terms.length;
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
      if (it < ENVELOPE_ITERS) w[i] = lo >= ENVELOPE_LO ? 1 : BELOW_WEIGHT;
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
