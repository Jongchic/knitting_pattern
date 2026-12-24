import { test, assert, assertEqual } from './harness.js';
import { deltaE, hexToRgb, shade } from '../src/core/color.js';
import { OTHER, OUTSIDE } from '../src/core/classify.js';
import { drawChart, drawBoldLines, OUTSIDE_FILL, BOLD_EVERY, BOLD_LINE } from '../src/render/chart.js';
import { drawKnit, exportPng, savePng, canvasToPng } from '../src/render/knit.js';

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

test('OUTSIDE: pale hatched cell in the chart, not drawn in the knit', () => {
  const c2 = document.createElement('canvas');
  drawChart(c2, mk(2, 2, [0, OUTSIDE, 0, 0]), groups, { cell: 10 });
  const [r, g, b, a] = px(c2, 12, 2); // top-left corner of the OUTSIDE cell, away from the diagonal
  assertEqual(a, 255, 'chart OUTSIDE drawn');
  assert(deltaE([r, g, b], hexToRgb(OUTSIDE_FILL)) < 3, `OUTSIDE fill ${r},${g},${b}`);
  assert(deltaE([r, g, b], hexToRgb('#c6423a')) > 20, 'distinct from the group colour');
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

test('knit canvas width includes repeats and dpr scaling', () => {
  const canvas = document.createElement('canvas');
  drawKnit(canvas, mk(10, 4, new Array(40).fill(0)), groups, { stitchW: 10, repeat: 3 });
  const dpr = globalThis.devicePixelRatio || 1;
  assertEqual(canvas.width, Math.round(10 * 3 * 10 * dpr));
  assertEqual(canvas.height, Math.round(4 * 7.5 * dpr));
});

test('knit draws the chart once by default, or as many times as chart.repeat says', () => {
  const width = chart => { const c = document.createElement('canvas'); drawKnit(c, chart, groups, { stitchW: 10, dpr: 1 }); return c.width; };
  const small = mk(10, 4, new Array(40).fill(0));
  assertEqual(width(small), 100, 'small chart: one copy (no automatic tiling)');
  assertEqual(width({ ...small, repeat: 2 }), 200);
  assertEqual(width({ ...small, repeat: 3 }), 300);
  assertEqual(width({ ...small, repeat: 7 }), 100, 'an invalid setting draws one copy');
  // the second copy is the same chart: column 10 repeats column 0
  const c = document.createElement('canvas');
  drawKnit(c, mk(2, 1, [0, 1], {}), groups, { stitchW: 20, dpr: 1, repeat: 2 });
  const at = x => Array.from(c.getContext('2d').getImageData(x, 7, 1, 1).data);
  assertEqual(at(40 + 10 - 4), at(10 - 4), 'copy 2 col 0 = copy 1 col 0');
  assertEqual(at(60 + 10 - 4), at(30 - 4), 'copy 2 col 1 = copy 1 col 1');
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

const noShare = {}; // a browser without the Web Share API

test('exportPng without file sharing falls back to a download link', async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 4; canvas.height = 4;
  let clicked = null;
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { clicked = this.download; };
  let res;
  try { res = await exportPng(canvas, 'a.png', { nav: noShare }); } finally { HTMLAnchorElement.prototype.click = orig; }
  assertEqual(clicked, 'a.png');
  assertEqual(res.how, 'downloaded');
});

function fakeNav({ can = true, fail = null } = {}) {
  const calls = [];
  return {
    calls,
    canShare: (d) => can && Array.isArray(d.files) && d.files.length === 1,
    share: async (d) => { calls.push(d); if (fail) { const e = new Error(fail); e.name = fail; throw e; } },
  };
}
const pngBlob = () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
async function noDownload(fn) {
  let clicked = 0;
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { clicked++; };
  try { return { out: await fn(), clicked }; } finally { HTMLAnchorElement.prototype.click = orig; }
}

test('savePng uses the share sheet with a PNG file when the browser can share files', async () => {
  const nav = fakeNav();
  const { out, clicked } = await noDownload(() => savePng(pngBlob(), '배색-편물.png', nav));
  assertEqual(out, 'shared');
  assertEqual(clicked, 0, 'no download when shared');
  assertEqual(nav.calls.length, 1);
  const f = nav.calls[0].files[0];
  assert(f instanceof File, 'a File');
  assertEqual([f.name, f.type], ['배색-편물.png', 'image/png']);
});

test('savePng: closing the share sheet is not an error; a refused share falls back to the download', async () => {
  const a = await noDownload(() => savePng(pngBlob(), 'a.png', fakeNav({ fail: 'AbortError' })));
  assertEqual([a.out, a.clicked], ['cancelled', 0]);
  const b = await noDownload(() => savePng(pngBlob(), 'a.png', fakeNav({ fail: 'NotAllowedError' })));
  assertEqual([b.out, b.clicked], ['downloaded', 1]);
  const c = await noDownload(() => savePng(pngBlob(), 'a.png', fakeNav({ can: false })));
  assertEqual([c.out, c.clicked], ['downloaded', 1]);
});

test('canvasToPng resolves null when the canvas cannot be encoded', async () => {
  assertEqual(await canvasToPng({ toBlob: (cb) => cb(null) }), null);
  assertEqual(await canvasToPng({ toBlob: () => { throw new Error('SecurityError'); } }), null);
  const res = await exportPng({ toBlob: (cb) => cb(null) }, 'a.png', { nav: noShare });
  assertEqual(res, { blob: null, how: null });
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
  assertEqual([c.width, c.height], [20, 8], 'one copy');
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
    const { blob } = await exportPng(canvas, 'a.png', { nav: noShare });
    assertEqual(blob.type, 'image/png');
  } finally { HTMLAnchorElement.prototype.click = orig; }
});

const white = [{ id: 'w', name: 'w', source: [255, 255, 255], color: '#ffffff' }];
const red = (c, x, y) => c.getContext('2d').getImageData(x, y, 1, 1).data[0];

test('bold: a line every 10 cells, counted from the left and from the bottom', () => {
  assertEqual([BOLD_EVERY, BOLD_LINE], [10, '#555555']);
  const c = document.createElement('canvas');
  drawChart(c, mk(12, 12, new Array(144).fill(0)), white, { cell: 10, dpr: 1 });
  assert(red(c, 100, 55) < 150, `column 10 boundary ${red(c, 100, 55)}`);
  assert(red(c, 55, 20) < 150, `10th row boundary from the bottom ${red(c, 55, 20)}`);
  assert(red(c, 50, 55) > 150, `column 5 boundary ${red(c, 50, 55)}`);
  assert(red(c, 55, 100) > 150, `10th row boundary from the top is not bold ${red(c, 55, 100)}`);
});

test('bold: none inside a chart under 10 cells', () => {
  const c = document.createElement('canvas');
  drawChart(c, mk(9, 9, new Array(81).fill(0)), white, { cell: 10, dpr: 1 });
  assert(red(c, 40, 45) > 150 && red(c, 45, 40) > 150, 'thin lines only');
});

test('bold: shown across OUTSIDE cells too', () => {
  const c = document.createElement('canvas');
  drawChart(c, mk(12, 12, new Array(144).fill(OUTSIDE)), white, { cell: 10, dpr: 1 });
  assert(red(c, 100, 55) < 150, `over OUTSIDE ${red(c, 100, 55)}`);
});

test('bold: a one-cell range redraws the line on its edge, and only there', () => {
  const c = document.createElement('canvas');
  c.width = c.height = 120;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  // Each side of the line: the cell left of column 10 and the cell right of it; above and below the row line.
  for (const range of [{ c0: 9, r0: 5, c1: 10, r1: 6 }, { c0: 10, r0: 5, c1: 11, r1: 6 }]) {
    ctx.fillRect(0, 0, 120, 120);
    drawBoldLines(ctx, 12, 12, 10, range);
    assert(red(c, 100, 55) < 200, 'column line on the edge');
    assertEqual([red(c, 100, 45), red(c, 100, 65)], [255, 255], 'clipped to the range');
  }
  for (const range of [{ c0: 5, r0: 1, c1: 6, r1: 2 }, { c0: 5, r0: 2, c1: 6, r1: 3 }]) {
    ctx.fillRect(0, 0, 120, 120);
    drawBoldLines(ctx, 12, 12, 10, range);
    assert(red(c, 55, 20) < 200, 'row line on the edge');
    assertEqual([red(c, 45, 20), red(c, 65, 20)], [255, 255], 'clipped to the range');
  }
});

test('bold: the outer border is never bold', () => {
  const c = document.createElement('canvas');
  drawChart(c, mk(10, 10, new Array(100).fill(0)), white, { cell: 10, dpr: 1 });
  assert(red(c, 99, 55) > 150 && red(c, 55, 0) > 150, `edges ${red(c, 99, 55)} ${red(c, 55, 0)}`);
});
