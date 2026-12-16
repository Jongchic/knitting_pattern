// Perspective math: homography solve/apply, image unwarp, and page-corner suggestion.

// Homography H (row-major, h33 = 1) with H * src[i] = dst[i], via 8x8 Gaussian elimination.
export function solveHomography(src, dst) {
  const A = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let col = 0; col < 8; col++) {
    let piv = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    [A[col], A[piv]] = [A[piv], A[col]];
    const d = A[col][col];
    for (let c = col; c < 9; c++) A[col][c] /= d;
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const f = A[r][col];
      if (f) for (let c = col; c < 9; c++) A[r][c] -= f * A[col][c];
    }
  }
  return [...A.map((row) => row[8]), 1];
}

export function applyHomography(H, p) {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w };
}

// Unwarp the quad `corners` (TL,TR,BR,BL, continuous image coordinates) into an outW x outH image.
// Each output pixel is inverse-mapped and bilinearly sampled (edges clamped).
export function warpPerspective(img, corners, outW, outH) {
  const { width: W, height: Hh, data } = img;
  const H = solveHomography([{ x: 0, y: 0 }, { x: outW, y: 0 }, { x: outW, y: outH }, { x: 0, y: outH }], corners);
  const out = new ImageData(outW, outH);
  const o = out.data;
  const at = (x, y, k) => data[(Math.min(Hh - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4 + k];
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const s = applyHomography(H, { x: x + 0.5, y: y + 0.5 });
      const fx = s.x - 0.5, fy = s.y - 0.5;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
      const p = (y * outW + x) * 4;
      for (let k = 0; k < 3; k++) {
        o[p + k] = Math.round((at(x0, y0, k) * (1 - ax) + at(x0 + 1, y0, k) * ax) * (1 - ay)
          + (at(x0, y0 + 1, k) * (1 - ax) + at(x0 + 1, y0 + 1, k) * ax) * ay);
      }
      o[p + 3] = 255;
    }
  }
  return out;
}

function otsu(hist, total) {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sumB = 0, best = -1, thr = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

// Page corners (TL,TR,BR,BL) of the largest bright region (paper) in a photo.
export function suggestCorners(img) {
  const { width: W, height: H, data } = img;
  const b = Math.max(1, Math.ceil(Math.max(W, H) / 600));
  const gw = Math.ceil(W / b), gh = Math.ceil(H / b);
  const L = new Float32Array(gw * gh);
  const hist = new Float64Array(256);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let s = 0, n = 0;
      for (let y = gy * b; y < Math.min(H, gy * b + b); y++) {
        for (let x = gx * b; x < Math.min(W, gx * b + b); x++) {
          const p = (y * W + x) * 4;
          s += 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]; n++;
        }
      }
      L[gy * gw + gx] = s / n;
      hist[Math.min(255, Math.round(s / n))]++;
    }
  }
  const thr = otsu(hist, gw * gh);
  const mask = new Uint8Array(gw * gh);
  for (let i = 0; i < mask.length; i++) mask[i] = L[i] > thr ? 1 : 0;

  // largest 4-connected bright component
  const seen = new Uint8Array(gw * gh);
  let best = null;
  const stack = [];
  for (let s0 = 0; s0 < mask.length; s0++) {
    if (!mask[s0] || seen[s0]) continue;
    const cells = [];
    stack.push(s0); seen[s0] = 1;
    while (stack.length) {
      const i = stack.pop();
      cells.push(i);
      const x = i % gw, y = (i / gw) | 0;
      if (x > 0 && mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack.push(i - 1); }
      if (x < gw - 1 && mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack.push(i + 1); }
      if (y > 0 && mask[i - gw] && !seen[i - gw]) { seen[i - gw] = 1; stack.push(i - gw); }
      if (y < gh - 1 && mask[i + gw] && !seen[i + gw]) { seen[i + gw] = 1; stack.push(i + gw); }
    }
    if (!best || cells.length > best.length) best = cells;
  }
  if (!best) return [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];

  // extremes of x+y / x-y over block corners (outer corner of each block), in original coordinates
  let tl = null, tr = null, br = null, bl = null;
  const pick = (cur, p, score) => (!cur || score > cur.score ? { p, score } : cur);
  for (const i of best) {
    const x0 = (i % gw) * b, y0 = ((i / gw) | 0) * b;
    const x1 = Math.min(W, x0 + b), y1 = Math.min(H, y0 + b);
    tl = pick(tl, { x: x0, y: y0 }, -(x0 + y0));
    tr = pick(tr, { x: x1, y: y0 }, x1 - y0);
    br = pick(br, { x: x1, y: y1 }, x1 + y1);
    bl = pick(bl, { x: x0, y: y1 }, -(x0 - y1));
  }
  // Block outer corners overshoot the real page edge by up to one block, and a rim of table color after unwarp
  // breaks the paper estimate downstream; pull each corner inward (toward the centroid) by 1.5 blocks.
  const pts = [tl.p, tr.p, br.p, bl.p];
  const cx = pts.reduce((a, q) => a + q.x, 0) / 4, cy = pts.reduce((a, q) => a + q.y, 0) / 4;
  return pts.map((q) => {
    const d = Math.hypot(cx - q.x, cy - q.y) || 1;
    return { x: q.x + ((cx - q.x) / d) * 1.5 * b, y: q.y + ((cy - q.y) / d) * 1.5 * b };
  });
}

// Size of the unwarped page: the longer of each pair of opposite sides.
export function outputSizeFor(c) {
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  return {
    w: Math.round(Math.max(d(c[0], c[1]), d(c[3], c[2]))),
    h: Math.round(Math.max(d(c[0], c[3]), d(c[1], c[2]))),
  };
}
