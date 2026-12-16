import { test, assert, assertEqual, assertClose } from './harness.js';
import { hexToRgb } from '../src/core/color.js';
import { classifyCells } from '../src/core/classify.js';
import { sampleCells, detectGrid, suggestChartRect } from '../src/core/grid.js';
import { solveHomography, applyHomography, warpPerspective, suggestCorners, outputSizeFor } from '../src/core/warp.js';
import { normalizeLighting } from '../src/core/lighting.js';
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

test('synthetic photo → exact cells after warp+lighting', () => {
  const { cells, photo } = makeScene(PAL, 12);
  const { w, h } = outputSizeFor(CORNERS);
  // a user taps just inside the page edge; exact corners would leave a 1px table-colored rim on the unwarped image
  const cx = CORNERS.reduce((a, p) => a + p.x, 0) / 4, cy = CORNERS.reduce((a, p) => a + p.y, 0) / 4;
  const tapped = CORNERS.map((p) => { const d = Math.hypot(p.x - cx, p.y - cy); return { x: p.x + (cx - p.x) * 4 / d, y: p.y + (cy - p.y) * 4 / d }; });
  const warped = warpPerspective(imgOf(photo), tapped, w, h);
  const flat = normalizeLighting(warped);
  const rect = suggestChartRect(flat);
  assert(rect, 'chart rect found');
  assertEqual(detectGrid(flat, rect), { cols: 24, rows: 34 });
  const groups = PAL.map((hex, i) => ({ id: 'g' + i, name: 'g' + i, source: hexToRgb(hex), color: hex }));
  const res = classifyCells(sampleCells(flat, rect, 24, 34), groups);
  assertEqual(res.cells, cells);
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
