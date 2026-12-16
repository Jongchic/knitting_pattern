import { test, assert, assertEqual } from './harness.js';
import { deltaE, hexToRgb, shade } from '../src/core/color.js';
import { OTHER, OUTSIDE } from '../src/core/classify.js';
import { drawChart } from '../src/render/chart.js';
import { drawKnit, knitRepeats, exportPng } from '../src/render/knit.js';

const groups = [
  { id: 'g0', name: 'A', source: [198, 66, 58], color: '#c6423a' },
  { id: 'g1', name: 'B', source: [240, 240, 240], color: '#f0f0f0' },
];
const mk = (cols, rows, cells, otherColors = {}) => ({ id: 'c', name: 'c', cols, rows, cells, otherColors });

// Pixel at CSS coords (x, y), honoring devicePixelRatio.
const px = (canvas, x, y) => {
  const dpr = globalThis.devicePixelRatio || 1;
  return Array.from(canvas.getContext('2d').getImageData(Math.floor(x * dpr), Math.floor(y * dpr), 1, 1).data);
};

test('knit pixel at stitch center = group color', () => {
  const canvas = document.createElement('canvas');
  drawKnit(canvas, mk(2, 2, [0, 0, 0, 0]), groups, { stitchW: 20 });
  const W = 20, H = 15;
  const [r, g, b, a] = px(canvas, W / 2 - 0.22 * W, H / 2);
  assert(a === 255, 'opaque');
  assert(deltaE([r, g, b], hexToRgb('#c6423a')) < 3, `color ${r},${g},${b}`);
});

test('gap color = dominant shaded 0.55', () => {
  const canvas = document.createElement('canvas');
  drawKnit(canvas, mk(2, 1, [0, 0]), groups, { stitchW: 20 });
  // Left edge of the first cell, below the leg tips: only the gap rectangle shows.
  const want = hexToRgb(shade('#c6423a', 0.55));
  const [r, g, b, a] = px(canvas, 0.5, 10.5);
  assert(a === 255, 'opaque');
  assert(Math.abs(r - want[0]) <= 3 && Math.abs(g - want[1]) <= 3 && Math.abs(b - want[2]) <= 3, `gap ${r},${g},${b} vs ${want}`);
});

test('OUTSIDE not drawn', () => {
  const c2 = document.createElement('canvas');
  drawChart(c2, mk(2, 2, [0, OUTSIDE, 0, 0]), groups, { cell: 10 });
  assertEqual(px(c2, 15, 5)[3], 0, 'chart OUTSIDE alpha');
  const k2 = document.createElement('canvas');
  drawKnit(k2, mk(1, 1, [OUTSIDE]), groups, { stitchW: 20 });
  assertEqual(px(k2, 10, 7)[3], 0, 'knit OUTSIDE alpha');
});

test('gap color shows on the row boundary', () => {
  const canvas = document.createElement('canvas');
  drawKnit(canvas, mk(1, 2, [0, 0]), groups, { stitchW: 20 });
  const want = hexToRgb(shade('#c6423a', 0.55));
  const [r, g, b] = px(canvas, 0.5 * 20, 15 + 1);
  assert(Math.abs(r - want[0]) <= 3 && Math.abs(g - want[1]) <= 3 && Math.abs(b - want[2]) <= 3, `boundary ${r},${g},${b} vs ${want}`);
});

test('repeats', () => assertEqual([knitRepeats(24), knitRepeats(60), knitRepeats(200)], [3, 2, 1]));

test('knit canvas width includes repeats and dpr scaling', () => {
  const canvas = document.createElement('canvas');
  drawKnit(canvas, mk(10, 4, new Array(40).fill(0)), groups, { stitchW: 10 });
  const dpr = globalThis.devicePixelRatio || 1;
  assertEqual(canvas.width, Math.round(10 * 3 * 10 * dpr));
  assertEqual(canvas.height, Math.round(4 * 7.5 * dpr));
});

test('lower rows overlap upper rows (top drawn first)', () => {
  const canvas = document.createElement('canvas');
  // Row 0 = B, row 1 = A. A's legs reach up into row 0's area and must win there.
  drawKnit(canvas, mk(1, 2, [1, 0]), groups, { stitchW: 40 });
  const ctx = canvas.getContext('2d');
  const dpr = globalThis.devicePixelRatio || 1;
  const d = ctx.getImageData(0, 0, Math.round(40 * dpr), Math.round(30 * dpr)).data; // row 0 area
  let red = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 90) red++;
  assert(red > 85 * dpr * dpr, `red pixels in row 0 area: ${red}`);
});

test('chart view draws group color, OTHER color and X', () => {
  const canvas = document.createElement('canvas');
  drawChart(canvas, mk(2, 1, [0, OTHER], { 1: [10, 200, 30] }), groups, { cell: 20 });
  const [r, g, b] = px(canvas, 3, 10);
  assert(deltaE([r, g, b], hexToRgb('#c6423a')) < 3, 'group fill');
  const o = px(canvas, 20 + 15, 3); // off the X diagonals
  assert(deltaE([o[0], o[1], o[2]], [10, 200, 30]) < 3, `other fill ${o}`);
  const d = px(canvas, 30, 10); // on the X crossing
  assert(deltaE([d[0], d[1], d[2]], [10, 200, 30]) > 10, 'X drawn');
});

test('exportPng creates a download link', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 4; canvas.height = 4;
  let clicked = null;
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { clicked = this.download; };
  try {
    exportPng(canvas, 'a.png');
    for (let i = 0; i < 50 && !clicked; i++) await new Promise((r) => setTimeout(r, 20));
  } finally { HTMLAnchorElement.prototype.click = orig; }
  assertEqual(clicked, 'a.png');
});

test('drawKnit large chart is reasonably fast', () => {
  const canvas = document.createElement('canvas');
  const t = performance.now();
  drawKnit(canvas, mk(140, 100, new Array(14000).fill(0).map((_, i) => i % 2)), groups, { stitchW: 8 });
  const ms = performance.now() - t;
  assert(ms < 3000, `took ${ms}ms`);
});

test('renderers honour an explicit dpr; knit background makes OUTSIDE opaque', () => {
  const c = document.createElement('canvas');
  drawChart(c, mk(3, 2, [0, 1, 0, 1, 0, 1]), groups, { cell: 10, dpr: 1.5 });
  assertEqual([c.width, c.height], [45, 30]);
  drawKnit(c, mk(2, 1, [OUTSIDE, 0]), groups, { stitchW: 10, dpr: 1, background: '#ffffff' });
  assertEqual([c.width, c.height], [60, 8]);
  assertEqual(Array.from(c.getContext('2d').getImageData(1, 1, 1, 1).data), [255, 255, 255, 255]);
  drawKnit(c, mk(2, 1, [OUTSIDE, 0]), groups, { stitchW: 10, dpr: 1 });
  assertEqual(c.getContext('2d').getImageData(1, 1, 1, 1).data[3], 0, 'transparent without background');
});

test('exportPng resolves with the blob', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 4; canvas.height = 4;
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {};
  try {
    const blob = await exportPng(canvas, 'a.png');
    assertEqual(blob.type, 'image/png');
  } finally { HTMLAnchorElement.prototype.click = orig; }
});
