// "도안 사진 배색 예시": the main colours of the part of a pattern photo the user boxed (pure, unit-tested).
// Only the resulting hex strings are ever stored; never the photo.
import { rgbToHex, rgbToLab } from './color.js';

export const PALETTE_MAX = 12;
const SAMPLE_MAX = 20000;
const OVER = 3;          // over-segment into k*OVER clusters, then pick k distinct ones (see below)
// ...but never fewer than this: with fewer clusters than colours in the box two colours share a cluster and its
// mean is a colour that is nowhere in the photo (blue + pink gave purple).
const CLUSTERS_MIN = 16;
const MIN_SHARE = 0.01;  // clusters smaller than this are noise (a stray pixel colour, an edge)
const SAME_DE = 3;       // clusters closer than this are one colour
const ITER = 10;

const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

// Splits the samples into up to n boxes, always cutting the box with the largest (range x count) at the median of
// its longest axis. Deterministic, so the same photo always gives the same palette.
function medianCut(idx, lab, n) {
  const boxes = [idx];
  const stat = b => {
    let best = -1, axis = 0;
    for (let a = 0; a < 3; a++) {
      let lo = Infinity, hi = -Infinity;
      for (const i of b) { const v = lab[i][a]; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi - lo > best) { best = hi - lo; axis = a; }
    }
    return { range: best, axis };
  };
  while (boxes.length < n) {
    let pick = -1, score = 0, axis = 0;
    boxes.forEach((b, j) => {
      if (b.length < 2) return;
      const s = stat(b);
      if (s.range * b.length > score) { score = s.range * b.length; pick = j; axis = s.axis; }
    });
    if (pick < 0) break; // every box is a single colour
    const b = boxes[pick].slice().sort((p, q) => lab[p][axis] - lab[q][axis] || p - q);
    const mid = b.length >> 1;
    boxes.splice(pick, 1, b.slice(0, mid), b.slice(mid));
  }
  return boxes;
}

// Up to k colours (#rrggbb), lightest first, no duplicates. Fewer when the box holds fewer distinct colours.
export function extractPhotoPalette(img, rect, k) {
  k = Math.max(1, Math.min(PALETTE_MAX, Math.round(k) || 1));
  const x0 = Math.max(0, Math.floor(rect.x)), y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(img.width, Math.ceil(rect.x + rect.w)), y1 = Math.min(img.height, Math.ceil(rect.y + rect.h));
  if (x1 <= x0 || y1 <= y0) return [];
  const step = Math.max(1, Math.ceil(Math.sqrt(((x1 - x0) * (y1 - y0)) / SAMPLE_MAX)));
  const rgb = [], lab = [];
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
    const o = (y * img.width + x) * 4;
    const c = [img.data[o], img.data[o + 1], img.data[o + 2]];
    rgb.push(c); lab.push(rgbToLab(c));
  }
  const N = lab.length;

  // 1) over-segment: median-cut seeds refined by k-means
  let centers = medianCut([...Array(N).keys()], lab, Math.max(CLUSTERS_MIN, k * OVER)).map(b => {
    const m = [0, 0, 0];
    for (const i of b) { m[0] += lab[i][0]; m[1] += lab[i][1]; m[2] += lab[i][2]; }
    return m.map(v => v / b.length);
  });
  let assign = new Int32Array(N);
  for (let it = 0; it < ITER; it++) {
    let moved = false;
    for (let i = 0; i < N; i++) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < centers.length; c++) { const d = d2(lab[i], centers[c]); if (d < bd) { bd = d; best = c; } }
      if (assign[i] !== best) { moved = true; assign[i] = best; }
    }
    const sum = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < N; i++) { const s = sum[assign[i]]; s[0] += lab[i][0]; s[1] += lab[i][1]; s[2] += lab[i][2]; s[3]++; }
    centers = sum.map((s, c) => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : centers[c]));
    if (!moved && it > 0) break;
  }
  let clusters = centers.map((lab3, c) => ({ lab: lab3, rgb: [0, 0, 0], n: 0, c }));
  for (let i = 0; i < N; i++) { const cl = clusters[assign[i]]; cl.n++; cl.rgb[0] += rgb[i][0]; cl.rgb[1] += rgb[i][1]; cl.rgb[2] += rgb[i][2]; }
  clusters = clusters.filter(cl => cl.n > 0).sort((a, b) => b.n - a.n || a.c - b.c);
  const kept = clusters.filter((cl, j) => j === 0 || cl.n / N >= MIN_SHARE);

  // 2) merge near-identical clusters (a flat colour split by the over-segmentation)
  const merged = [];
  for (const cl of kept) {
    const twin = merged.find(m => d2(m.lab, cl.lab) < SAME_DE * SAME_DE);
    if (twin) { twin.n += cl.n; for (let a = 0; a < 3; a++) twin.rgb[a] += cl.rgb[a]; }
    else merged.push({ lab: cl.lab, rgb: cl.rgb.slice(), n: cl.n });
  }

  // 3) pick k distinct colours: start with the biggest, then repeatedly the one farthest from those picked. The
  // distance is weighted lightly by size (share^0.25) so a tiny accent can win over a shade of a big colour, but a
  // 1% speck does not beat a real 15% colour of similar distance.
  const picked = [merged[0]];
  const rest = merged.slice(1);
  while (picked.length < k && rest.length) {
    let bj = 0, bs = -1;
    rest.forEach((cl, j) => {
      const dmin = Math.min(...picked.map(p => d2(p.lab, cl.lab)));
      const s = Math.sqrt(dmin) * (cl.n / N) ** 0.25;
      if (s > bs) { bs = s; bj = j; }
    });
    picked.push(rest.splice(bj, 1)[0]);
  }
  const out = picked
    .map(cl => ({ hex: rgbToHex(cl.rgb.map(v => Math.round(v / cl.n))), L: cl.lab[0] }))
    .sort((a, b) => b.L - a.L);
  return [...new Set(out.map(o => o.hex))];
}
