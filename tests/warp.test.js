import { test, assert, assertEqual, assertClose } from './harness.js';
import { hexToRgb } from '../src/core/color.js';
import { classifyCells } from '../src/core/classify.js';
import { sampleCells, detectGrid, suggestChartRect } from '../src/core/grid.js';
import { solveHomography, applyHomography, warpPerspective, suggestCorners, outputSizeFor } from '../src/core/warp.js';
import { normalizeLighting, paperCoverage, MIN_PAPER_COVERAGE } from '../src/core/lighting.js';
import { makeChartCanvas, makePhoto, randomCells } from './synthetic.js';

const imgOf = (canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

const S = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }];
const D = [{ x: 12, y: 7 }, { x: 140, y: 20 }, { x: 120, y: 150 }, { x: 5, y: 110 }];

test('homography maps corners', () => {
  const H = solveHomography(S, D);
  S.forEach((p, i) => { const q = applyHomography(H, p); assertClose(q.x, D[i].x, 1e-6); assertClose(q.y, D[i].y, 1e-6); });
});

// 24x34 chart page photographed at ~15 degrees with perspective; TL,TR,BR,BL in photo coordinates
const P5 = ['#5f5f5f', '#d6d6d6', '#111111', '#9a9a9a', '#ffffff'];
const PAL = ['#c0392b', '#2e86c1', '#27ae60', '#f1c40f', '#8e44ad'];
const CORNERS = [{ x: 150, y: 90 }, { x: 760, y: 150 }, { x: 720, y: 880 }, { x: 110, y: 800 }];
function makeScene(palette, seed, opts = {}) {
  const cells = randomCells(24, 34, palette.length, seed);
  const { canvas } = makeChartCanvas({ cols: 24, rows: 34, cell: 12, palette, cells, page: { w: 420, h: 560 }, margin: 50 });
  return { cells, photo: makePhoto(canvas, CORNERS, { outW: 900, outH: 1000, ...opts }) };
}

test('suggestCorners within 6px', () => {
  const { photo } = makeScene(P5, 11);
  const got = suggestCorners(imgOf(photo));
  assertEqual(got.length, 4);
  got.forEach((p, i) => { assertClose(p.x, CORNERS[i].x, 6, 'x' + i); assertClose(p.y, CORNERS[i].y, 6, 'y' + i); });
});

test('outputSizeFor takes the longer opposite side', () => {
  const { w, h } = outputSizeFor([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 90, y: 200 }, { x: 0, y: 180 }]);
  assertEqual({ w, h }, { w: 100, h: 200 });
});

test('warpPerspective of an axis-aligned rect crops it exactly', () => {
  const c = new OffscreenCanvas(50, 40);
  const g = c.getContext('2d');
  g.fillStyle = '#ff0000'; g.fillRect(0, 0, 50, 40);
  g.fillStyle = '#0000ff'; g.fillRect(10, 10, 20, 20);
  const out = warpPerspective(g.getImageData(0, 0, 50, 40), [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }], 20, 20);
  assertEqual([out.width, out.height], [20, 20]);
  assertEqual(Array.from(out.data.slice(0, 4)), [0, 0, 255, 255]);
  const mid = (10 * 20 + 10) * 4;
  assertEqual(Array.from(out.data.slice(mid, mid + 4)), [0, 0, 255, 255]);
});

const groupsOf = (pal) => pal.map((hex, i) => ({ id: 'g' + i, name: 'g' + i, source: hexToRgb(hex), color: hex }));

// photo -> suggestCorners -> warp -> normalizeLighting -> suggestChartRect -> detectGrid -> sampleCells -> classify
function runPipeline(photo, pal, cols, rows) {
  const img = imgOf(photo);
  const corners = suggestCorners(img);
  const { w, h } = outputSizeFor(corners);
  const flat = normalizeLighting(warpPerspective(img, corners, w, h));
  const rect = suggestChartRect(flat);
  assert(rect, 'chart rect found');
  const grid = detectGrid(flat, rect);
  assertEqual(grid, { cols, rows });
  return classifyCells(sampleCells(flat, rect, cols, rows), groupsOf(pal)).cells;
}

test('synthetic photo → exact cells after suggestCorners+warp+lighting', () => {
  const { cells, photo } = makeScene(PAL, 12);
  assertEqual(runPipeline(photo, PAL, 24, 34), cells);
});

test('large photo (suggestCorners block > 1) → exact cells', () => {
  const cells = randomCells(24, 34, PAL.length, 13);
  const { canvas } = makeChartCanvas({ cols: 24, rows: 34, cell: 24, palette: PAL, cells, page: { w: 800, h: 1100 }, margin: 100 });
  const C = [{ x: 300, y: 180 }, { x: 1560, y: 300 }, { x: 1480, y: 1800 }, { x: 220, y: 1650 }];
  const photo = makePhoto(canvas, C, { outW: 1800, outH: 2000 }); // long side 2000 => block 4
  assertEqual(runPipeline(photo, PAL, 24, 34), cells);
});

// chart page lit by a given light(u, v) and warm cast, no warp
function litPage({ cols = 24, rows = 34, cell = 12, pageW = 420, pageH = 560, margin = 50, light, pal = PAL, seed = 3, line = '#888888' }) {
  const cells = randomCells(cols, rows, pal.length, seed);
  const { canvas, rect } = makeChartCanvas({ cols, rows, cell, palette: pal, cells, page: { w: pageW, h: pageH }, margin, line });
  const base = imgOf(canvas);
  const lit = new ImageData(pageW, pageH);
  for (let y = 0; y < pageH; y++) {
    for (let x = 0; x < pageW; x++) {
      const f = light(x / (pageW - 1), y / (pageH - 1)), o = (y * pageW + x) * 4;
      for (let k = 0; k < 3; k++) lit.data[o + k] = Math.round(base.data[o + k] * f * [1, 0.95, 0.85][k]);
      lit.data[o + 3] = 255;
    }
  }
  return { cells, rect, base, lit, pal, cols, rows };
}

function checkLitPage(sc) {
  const flat = normalizeLighting(sc.lit);
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < flat.data.length; i += 4) {
    const b = sc.base.data;
    if (b[i] === 255 && b[i + 1] === 255 && b[i + 2] === 255) { const l = lum(flat.data, i); min = Math.min(min, l); max = Math.max(max, l); }
  }
  assert(max / min < 1.05, 'paper max/min ' + (max / min).toFixed(3));
  assert(min >= 240, 'paper min ' + min);
  const rect = suggestChartRect(flat);
  assert(rect, 'rect found');
  ['x', 'y', 'w', 'h'].forEach((k) => assertClose(rect[k], sc.rect[k], 3, 'rect.' + k));
  assertEqual(detectGrid(flat, rect), { cols: sc.cols, rows: sc.rows });
  assertEqual(classifyCells(sampleCells(flat, rect, sc.cols, sc.rows), groupsOf(sc.pal)).cells, sc.cells);
}

const LIGHTS = {
  diagonal: (u, v) => 0.55 + 0.45 * (u + v) / 2,
  horizontal: (u, v) => 0.55 + 0.45 * u,
  vertical: (u, v) => 0.55 + 0.45 * v,
  'off-centre spot': (u, v) => 1 - 0.45 * Math.min(1, Math.hypot(u - 0.3, v - 0.3) / 0.9),
};
for (const [name, light] of Object.entries(LIGHTS)) {
  test(`lighting with chart present: ${name}`, () => checkLitPage(litPage({ light })));
}
test('lighting with chart present: thin 15px margin, diagonal', () => {
  checkLitPage(litPage({ cols: 30, rows: 40, margin: 15, light: LIGHTS.diagonal }));
});
test('lighting with chart present: ~2000px page', () => {
  checkLitPage(litPage({ cols: 60, rows: 80, cell: 30, pageW: 2000, pageH: 2700, margin: 60, light: LIGHTS.diagonal }));
});

const PALE = ['#f2e8d0', '#e8e8e8', '#d0e4f0', '#c0392b', '#2e86c1'];
const GRAY = ['#d9d9d9', '#3b3b3b', '#c0392b', '#8c8c8c'];
const VPALE = ['#faf6ee', '#f0f0f0', '#e6eef5', '#ece4d4', '#2e86c1'];
const bigCells = { cols: 24, rows: 34, cell: 24, pageW: 760, pageH: 1010, margin: 80 };

// pale / light-gray cells >= 16px must not be mistaken for paper (only margin-connected blocks count)
test('lighting: pale palette, 24px cells, flat light', () => checkLitPage(litPage({ ...bigCells, pal: PALE, light: () => 1 })));
test('lighting: pale palette, 24px cells, gradient', () => checkLitPage(litPage({ ...bigCells, pal: PALE, light: LIGHTS.diagonal })));
test('lighting: light gray #d9d9d9 cells stay distinct from white paper', () => {
  checkLitPage(litPage({ ...bigCells, pal: GRAY, light: LIGHTS.diagonal }));
  checkLitPage(litPage({ ...bigCells, cell: 40, pageW: 1180, pageH: 1580, pal: GRAY, light: () => 1 }));
});
test('lighting: ~2000px pale page under a gradient', () => {
  checkLitPage(litPage({ cols: 60, rows: 80, cell: 30, pageW: 2200, pageH: 2801, margin: 200, pal: PALE, light: LIGHTS.diagonal }));
});

// Structure-aware paper detection: light grid lines, table around a loosely warped page, printed frame, split margins.
// scene = unlit page (base) -> optional crop / table padding / printed frame -> light + warm cast -> normalizeLighting.
// Cells are compared with what the same cells classify to WITHOUT lighting (the unlit baseline), so only
// normalization errors count.
function structured(sc, { crop = [0, 0, 0, 0], pad = [0, 0, 0, 0], table = '#6b5a48', frameAt = 0, light }) {
  const B = sc.base, tc = hexToRgb(table);
  const cw = B.width - crop[0] - crop[2], ch = B.height - crop[1] - crop[3];
  const W = cw + pad[0] + pad[2], H = ch + pad[1] + pad[3];
  const ref = new ImageData(W, H), paper = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4, ix = x - pad[0], iy = y - pad[1];
      const inside = ix >= 0 && ix < cw && iy >= 0 && iy < ch;
      const frame = inside && frameAt && (ix === frameAt || iy === frameAt || ix === cw - 1 - frameAt || iy === ch - 1 - frameAt
        || ix === frameAt + 1 || iy === frameAt + 1 || ix === cw - 2 - frameAt || iy === ch - 2 - frameAt) &&
        ix >= frameAt && iy >= frameAt && ix <= cw - 1 - frameAt && iy <= ch - 1 - frameAt;
      for (let k = 0; k < 3; k++) {
        ref.data[o + k] = frame ? 0x44 : inside ? B.data[((iy + crop[1]) * B.width + ix + crop[0]) * 4 + k] : tc[k];
      }
      ref.data[o + 3] = 255;
      if (inside && !frame) { const b = ((iy + crop[1]) * B.width + ix + crop[0]) * 4; paper[y * W + x] = B.data[b] === 255 && B.data[b + 1] === 255 && B.data[b + 2] === 255 ? 1 : 0; }
    }
  }
  const lit = new ImageData(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const f = light(x / (W - 1), y / (H - 1)), o = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) lit.data[o + k] = Math.round(ref.data[o + k] * f * [1, 0.95, 0.85][k]);
      lit.data[o + 3] = 255;
    }
  }
  const rect = { x: sc.rect.x - crop[0] + pad[0], y: sc.rect.y - crop[1] + pad[1], w: sc.rect.w, h: sc.rect.h };
  return { ref, lit, paper, rect };
}

function checkStructured(sc, st) {
  const flat = normalizeLighting(st.lit);
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < st.paper.length; i++) if (st.paper[i]) { const l = lum(flat.data, i * 4); min = Math.min(min, l); max = Math.max(max, l); }
  assert(max / min < 1.05, 'paper max/min ' + (max / min).toFixed(3));
  const g = groupsOf(sc.pal);
  const got = classifyCells(sampleCells(flat, st.rect, sc.cols, sc.rows), g).cells;
  const want = classifyCells(sampleCells(st.ref, st.rect, sc.cols, sc.rows), g).cells;
  assertEqual(got.filter((v, i) => v !== want[i]).length, 0, 'cells differing from the unlit baseline');
}

test('lighting: light #e0e0e0 grid lines with pale 24px cells', () => {
  for (const light of [() => 1, LIGHTS.diagonal]) {
    const sc = litPage({ ...bigCells, pal: PALE, line: '#e0e0e0', light });
    checkStructured(sc, structured(sc, { light }));
  }
});
test('lighting: neutral grey table 30px around a loosely warped page', () => {
  for (const [pal, light] of [[PAL, () => 1], [PALE, LIGHTS.diagonal]]) {
    const sc = litPage({ pal, light });
    checkStructured(sc, structured(sc, { pad: [30, 30, 30, 30], table: '#808080', light }));
  }
});
test('lighting: brown table on all sides', () => {
  const sc = litPage({ light: LIGHTS.diagonal });
  checkStructured(sc, structured(sc, { pad: [3, 3, 3, 3], light: LIGHTS.diagonal }));
  checkStructured(sc, structured(sc, { pad: [25, 25, 25, 25], light: LIGHTS.diagonal }));
});
test('lighting: printed page frame 4px inside the edge', () => {
  for (const pal of [PAL, PALE]) {
    const sc = litPage({ pal, light: LIGHTS.diagonal });
    checkStructured(sc, structured(sc, { frameAt: 4, light: LIGHTS.diagonal }));
  }
});
test('lighting: chart touching top and bottom edges under spot light', () => {
  const sc = litPage({ cols: 30, rows: 40, pageW: 491, pageH: 641, light: LIGHTS['off-centre spot'] });
  checkStructured(sc, structured(sc, { crop: [0, 50, 0, 50], light: LIGHTS['off-centre spot'] }));
});

test('no paper in frame: image unchanged and flagged', () => {
  const sc = litPage({ cols: 30, rows: 40, margin: 0, pageW: 391, pageH: 521, light: () => 1 });
  const flatLit = new ImageData(new Uint8ClampedArray(sc.base.data), 391, 521); // flat light, no cast
  assert(paperCoverage(flatLit) < MIN_PAPER_COVERAGE, 'coverage ' + paperCoverage(flatLit));
  const out = normalizeLighting(flatLit);
  assertEqual(Array.from(out.data), Array.from(flatLit.data));
  assertEqual(classifyCells(sampleCells(out, sc.rect, 30, 40), groupsOf(PAL)).cells, sc.cells);
  assert(paperCoverage(sc.lit) < MIN_PAPER_COVERAGE);
});

test('no paper in frame: very pale palette is not mistaken for paper', () => {
  for (const cell of [12, 24, 40]) {
    const cols = 30, rows = 40;
    const sc = litPage({ cols, rows, cell, pageW: cols * (cell + 1) + 1, pageH: rows * (cell + 1) + 1, margin: 0, pal: VPALE, light: () => 1 });
    const img = new ImageData(new Uint8ClampedArray(sc.base.data), sc.base.width, sc.base.height);
    assert(paperCoverage(img) < MIN_PAPER_COVERAGE, 'cell ' + cell + ' coverage ' + paperCoverage(img));
    assertEqual(classifyCells(sampleCells(normalizeLighting(img), sc.rect, cols, rows), groupsOf(VPALE)).cells, sc.cells, 'cell ' + cell);
  }
});

test('paperCoverage is high with a paper margin', () => {
  assert(paperCoverage(litPage({ light: LIGHTS.diagonal }).lit) > 0.25);
});

function gradientPaper() {
  const W = 800, H = 600;
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  const id = g.getImageData(0, 0, W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const f = 0.55 + 0.45 * (x / (W - 1) + y / (H - 1)) / 2, o = (y * W + x) * 4;
    id.data[o] = id.data[o + 1] = id.data[o + 2] = Math.round(255 * f);
  }
  return id;
}

test('lighting evens a gradient', () => {
  const out = normalizeLighting(gradientPaper());
  let min = 255;
  for (let i = 0; i < out.data.length; i += 4) min = Math.min(min, lum(out.data, i));
  assert(min >= 240, 'min luminance ' + min);
});

test('lighting residual variation over paper is < 5%', () => {
  const out = normalizeLighting(gradientPaper());
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < out.data.length; i += 4) { const l = lum(out.data, i); min = Math.min(min, l); max = Math.max(max, l); }
  assert(max / min < 1.05, 'max/min ' + (max / min).toFixed(4) + ' (' + min.toFixed(1) + '..' + max.toFixed(1) + ')');
});

test('lighting removes a warm color cast on white paper', () => {
  const c = new OffscreenCanvas(320, 240);
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(200,190,170)'; g.fillRect(0, 0, 320, 240);
  const out = normalizeLighting(g.getImageData(0, 0, 320, 240));
  for (let k = 0; k < 3; k++) assert(out.data[(120 * 320 + 160) * 4 + k] >= 250, 'channel ' + k);
});

// ---- sensor noise / JPEG tolerance (fix round 4) ----
let nseed = 1;
const gauss = () => { // deterministic Box-Muller
  nseed = (nseed * 1664525 + 1013904223) >>> 0; const u = Math.max(1e-9, nseed / 4294967296);
  nseed = (nseed * 1664525 + 1013904223) >>> 0; const v = nseed / 4294967296;
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
function addNoise(img, sigma) { // luminance noise (same offset on all channels)
  nseed = 777;
  const o = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
  for (let i = 0; i < o.data.length; i += 4) { const n = gauss() * sigma; for (let k = 0; k < 3; k++) o.data[i + k] = Math.round(img.data[i + k] + n); }
  return o;
}
// Synchronous JPEG-like degradation (an async canvas encode/decode burns the runner's virtual-time budget):
// 8x8 DCT of each channel, standard luminance quantization table scaled for the given quality (0.75 ~ JPEG q75).
const JQ = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const DCT = Array.from({ length: 8 }, (_, u) => Array.from({ length: 8 }, (_, x) => (u ? 1 : Math.SQRT1_2) * 0.5 * Math.cos(((2 * x + 1) * u * Math.PI) / 16)));
function jpegLike(img, q) {
  const { width: W, height: H } = img, scale = (q >= 0.5 ? 200 - q * 200 : 5000 / (q * 100)) / 100;
  const o = new ImageData(new Uint8ClampedArray(img.data), W, H);
  const blk = new Float64Array(64), tmp = new Float64Array(64);
  for (let k = 0; k < 3; k++) for (let by = 0; by < H; by += 8) for (let bx = 0; bx < W; bx += 8) {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) blk[y * 8 + x] = img.data[(Math.min(H - 1, by + y) * W + Math.min(W - 1, bx + x)) * 4 + k] - 128;
    for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < 8; x++) s += DCT[u][x] * blk[y * 8 + x]; tmp[y * 8 + u] = s; }
    for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { let s = 0; for (let y = 0; y < 8; y++) s += DCT[v][y] * tmp[y * 8 + u]; const t = Math.max(1, Math.round(JQ[v * 8 + u] * scale)); blk[v * 8 + u] = Math.round(s / t) * t; }
    for (let v = 0; v < 8; v++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) s += DCT[u][x] * blk[v * 8 + u]; tmp[v * 8 + x] = s; }
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { let s = 0; for (let v = 0; v < 8; v++) s += DCT[v][y] * tmp[v * 8 + x]; if (by + y < H && bx + x < W) o.data[((by + y) * W + bx + x) * 4 + k] = Math.round(s + 128); }
  }
  return o;
}
// paper ratio on 3x3 means of pixels that are white in the clean image and have no non-white pixel within 3px (text strokes included)
function paperRatio(flat, base, W, H) {
  let mn = Infinity, mx = -Infinity;
  for (let y = 3; y < H - 3; y += 2) for (let x = 3; x < W - 3; x += 2) {
    let ok = true;
    for (let dy = -3; dy <= 3 && ok; dy++) for (let dx = -3; dx <= 3; dx++) { const b = ((y + dy) * W + x + dx) * 4; if (base[b] < 255 || base[b + 1] < 255 || base[b + 2] < 255) { ok = false; break; } }
    if (!ok) continue;
    let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += lum(flat, ((y + dy) * W + x + dx) * 4);
    s /= 9; mn = Math.min(mn, s); mx = Math.max(mx, s);
  }
  return { ratio: mx / mn, mn };
}
function checkNoisyLitPage(sc, sigma, q, maxRatio) {
  const W = sc.lit.width, H = sc.lit.height;
  let img = addNoise(sc.lit, sigma);
  if (q) img = jpegLike(img, q);
  assert(paperCoverage(img) >= MIN_PAPER_COVERAGE, 'normalization active, coverage ' + paperCoverage(img).toFixed(3));
  const flat = normalizeLighting(img);
  const pr = paperRatio(flat.data, sc.base.data, W, H);
  assert(pr.ratio < maxRatio, 'paper ratio ' + pr.ratio.toFixed(3));
  const rect = suggestChartRect(flat);
  assert(rect, 'rect found');
  assertEqual(detectGrid(flat, rect), { cols: sc.cols, rows: sc.rows });
  const got = classifyCells(sampleCells(flat, rect, sc.cols, sc.rows), groupsOf(sc.pal)).cells;
  assertEqual(got.filter((v, i) => v !== sc.cells[i]).length, 0, 'wrong cells');
}
// the scene helper's page is lit with a diagonal gradient; with noise the surface is checked via a clean-light reference
test('lighting: sigma 3-4 noise + JPEG-like q0.75, flat-on page, diagonal light (PAL 12px)', () => {
  for (const [s, q] of [[3, 0], [4, 0.75]]) checkNoisyLitPage(litPage({ light: LIGHTS.diagonal }), s, q, 1.05);
});
test('lighting: sigma 3-4 noise + JPEG-like q0.75, flat-on page, diagonal light (PALE 24px)', () => {
  for (const [s, q] of [[3, 0], [4, 0.75]]) checkNoisyLitPage(litPage({ ...bigCells, pal: PALE, light: LIGHTS.diagonal }), s, q, 1.05);
});
test('lighting: noise sigma 3 does not re-admit pale cells next to light grid lines', () => {
  for (const light of [() => 1, LIGHTS.diagonal]) checkNoisyLitPage(litPage({ ...bigCells, pal: PALE, line: '#e0e0e0', light }), 3, 0, 1.05);
});
test('noisy photo path: sigma 4 + JPEG-like q0.75 → 24x34 and exact cells', () => {
  for (const pal of [PAL, PALE]) {
    const { cells, photo } = makeScene(pal, 12);
    const noisy = jpegLike(addNoise(imgOf(photo), 4), 0.75);
    const corners = suggestCorners(noisy);
    const { w, h } = outputSizeFor(corners);
    const warped = warpPerspective(noisy, corners, w, h);
    assert(paperCoverage(warped) >= MIN_PAPER_COVERAGE, 'normalization active');
    const flat = normalizeLighting(warped);
    const rect = suggestChartRect(flat);
    assert(rect, 'rect');
    assertEqual(detectGrid(flat, rect), { cols: 24, rows: 34 });
    assertEqual(classifyCells(sampleCells(flat, rect, 24, 34), groupsOf(pal)).cells, cells);
  }
});

// ---- light grid lines + noise on chart-dominant pages (fix round 5) ----
// Cells are classified with the known chart rect; normalization may legitimately be skipped (no paper), but pale cell
// interiors must never be taken for paper (they would be brightened and misclassified).
function wrongCount(sc, img) {
  const flat = normalizeLighting(img);
  const got = classifyCells(sampleCells(flat, sc.rect, sc.cols, sc.rows), groupsOf(sc.pal)).cells;
  return got.filter((v, i) => v !== sc.cells[i]).length;
}
// noisy result must be as good as the same page without noise (0 wrong when there is paper to normalize with;
// the unavoidable identity result when the chart fills the frame)
function checkKnownRect(sc, sigma) {
  const base = wrongCount(sc, sc.lit);
  const noisy = addNoise(sc.lit, sigma);
  const w = wrongCount(sc, noisy);
  assert(w <= base, `sigma ${sigma}: ${w} wrong cells (noise-free ${base}), coverage ${paperCoverage(noisy).toFixed(3)}`);
}
test('noise + light #e0e0e0 lines: chart-dominant PALE page (30x40, 24px cells, 15px margin), sigma 3 and 6', () => {
  for (const s of [3, 6]) {
    const sc = litPage({ cols: 30, rows: 40, cell: 24, pageW: 781, pageH: 1031, margin: 15, pal: PALE, line: '#e0e0e0', light: () => 1 });
    checkKnownRect(sc, s);
  }
});
test('noise + light #e0e0e0 lines: VPALE with 80px margin, sigma 5 diagonal', () => {
  const sc = litPage({ ...bigCells, pal: VPALE, line: '#e0e0e0', light: LIGHTS.diagonal });
  checkKnownRect(sc, 5);
});
test('noise + light #e0e0e0 lines: chart fills the frame, PALE and VPALE, sigma 3 and 6', () => {
  for (const pal of [PALE, VPALE]) for (const s of [3, 6]) {
    const sc = litPage({ cols: 24, rows: 34, cell: 24, pageW: 601, pageH: 851, margin: 0, pal, line: '#e0e0e0', light: () => 1 });
    checkKnownRect(sc, s);
  }
});

// ---- dark table around the page, no noise (controller fix post round 5) ----
test('lighting: dark #3a3a3a table, 60px border on all sides, sigma 0, flat and diagonal light', () => {
  for (const light of [() => 1, LIGHTS.diagonal]) {
    const sc = litPage({ cols: 24, rows: 34, light });
    const st = structured(sc, { pad: [60, 60, 60, 60], table: '#3a3a3a', light });
    const cov = paperCoverage(st.lit);
    assert(cov > MIN_PAPER_COVERAGE, 'paper coverage ' + cov.toFixed(3));
    const flat = normalizeLighting(st.lit);
    const got = classifyCells(sampleCells(flat, st.rect, sc.cols, sc.rows), groupsOf(sc.pal)).cells;
    assertEqual(got.filter((v, i) => v !== sc.cells[i]).length, 0, 'wrong cells (light ' + light(0.5, 0.5).toFixed(2) + '/' + light(1, 1).toFixed(2) + ', coverage ' + cov.toFixed(3) + ')');
  }
});

test('lighting: clean unlit chart page keeps its colors (max 3 per channel)', () => {
  const sc = litPage({ light: () => 1 });
  const out = normalizeLighting(sc.base);
  let maxDiff = 0;
  for (let i = 0; i < out.data.length; i += 4) {
    for (let k = 0; k < 3; k++) maxDiff = Math.max(maxDiff, Math.abs(out.data[i + k] - sc.base.data[i + k]));
  }
  assert(maxDiff <= 3, 'max per-channel change ' + maxDiff);
});
