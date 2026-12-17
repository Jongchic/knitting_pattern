import { test, assert, assertEqual, assertClose } from './harness.js';
import { hexToRgb } from '../src/core/color.js';
import { classifyCells } from '../src/core/classify.js';
import { sampleCells, detectGrid, suggestChartRect } from '../src/core/grid.js';
import { makeChartCanvas, randomCells, stripeCells } from './synthetic.js';

const P5 = ['#5f5f5f', '#d6d6d6', '#111111', '#9a9a9a', '#ffffff'];
const groups = P5.map((hex, i) => ({ id: 'g' + i, name: 'g' + i, source: hexToRgb(hex), color: hex }));
const imgOf = (canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);

test('sampleCells reads exact colors', () => {
  const cells = randomCells(24, 34, 5, 1);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, palette: P5, cells, extras: false });
  const colors = sampleCells(imgOf(canvas), rect, 24, 34);
  assertEqual(classifyCells(colors, groups).cells, cells);
});

test('sampling ignores red repeat border', () => {
  const cells = randomCells(24, 34, 5, 2);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, palette: P5, cells, extras: true });
  const colors = sampleCells(imgOf(canvas), rect, 24, 34);
  assertEqual(classifyCells(colors, groups).cells, cells);
});

test('sampling works at cell=7px with red border', () => {
  const cells = randomCells(24, 34, 5, 3);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, cell: 7, palette: P5, cells });
  assertEqual(classifyCells(sampleCells(imgOf(canvas), rect, 24, 34), groups).cells, cells);
});

test('detectGrid 24x34', () => {
  const cells = randomCells(24, 34, 5, 4);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, cell: 9, palette: P5, cells });
  assertEqual(detectGrid(imgOf(canvas), rect), { cols: 24, rows: 34 });
});

test('detectGrid 20x46 with long flat stripes', () => {
  const cells = stripeCells(20, 46, 5, 5);
  const { canvas, rect } = makeChartCanvas({ cols: 20, rows: 46, cell: 9, palette: P5, cells, line: '#c4c4c4' });
  assertEqual(detectGrid(imgOf(canvas), rect), { cols: 20, rows: 46 });
});

test('detectGrid with cell=7px', () => {
  const cells = randomCells(24, 34, 5, 6);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, cell: 7, palette: P5, cells });
  assertEqual(detectGrid(imgOf(canvas), rect), { cols: 24, rows: 34 });
});

test('detectGrid tolerates a slightly loose rect', () => {
  const cells = randomCells(24, 34, 5, 7);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, cell: 12, palette: P5, cells });
  const loose = { x: rect.x - 2, y: rect.y - 3, w: rect.w + 4, h: rect.h + 5 };
  assertEqual(detectGrid(imgOf(canvas), loose), { cols: 24, rows: 34 });
});

test('detectGrid returns zeros when there is no grid', () => {
  const c = new OffscreenCanvas(200, 200);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 200, 200);
  assertEqual(detectGrid(ctx.getImageData(0, 0, 200, 200), { x: 10, y: 10, w: 180, h: 180 }), { cols: 0, rows: 0 });
});

test('suggestChartRect finds chart not text', () => {
  const cells = randomCells(24, 34, 5, 8);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, cell: 9, palette: P5, cells, page: { w: 800, h: 1100 } });
  const r = suggestChartRect(imgOf(canvas));
  assert(r, 'rect found');
  ['x', 'y', 'w', 'h'].forEach((k) => assertClose(r[k], rect[k], 4, k));
});

test('suggestChartRect returns null on blank page', () => {
  const c = new OffscreenCanvas(300, 300);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 300, 300);
  assertEqual(suggestChartRect(ctx.getImageData(0, 0, 300, 300)), null);
});

test('detectGrid across cell sizes and sizes', () => {
  for (const [cols, rows, cell, seed] of [[10, 10, 8, 11], [24, 34, 10, 12], [30, 20, 13, 13], [16, 40, 11, 14], [20, 46, 8, 15]]) {
    const cells = randomCells(cols, rows, 5, seed);
    const { canvas, rect } = makeChartCanvas({ cols, rows, cell, palette: P5, cells });
    assertEqual(detectGrid(imgOf(canvas), rect), { cols, rows }, `${cols}x${rows} cell ${cell}`);
  }
});

test('detectGrid at fractional pitch', () => {
  const cases = [
    [24, 34, 9.6, 1], [24, 34, 9.5, 1], [24, 34, 12.4, 1], [46, 46, 13.7, 1],
    [30, 30, 7.5, 1], [40, 46, 32.6, 1.5], [24, 34, 32.6, 1.5],
  ];
  cases.forEach(([cols, rows, pitch, lineW], i) => {
    const cells = randomCells(cols, rows, 5, 20 + i);
    const { canvas, rect } = makeChartCanvas({ cols, rows, pitch, lineW, palette: P5, cells });
    assertEqual(detectGrid(imgOf(canvas), rect), { cols, rows }, `${cols}x${rows} pitch ${pitch}`);
  });
});

test('detectGrid at fractional pitch with stripes and loose rect', () => {
  const cells = stripeCells(20, 46, 5, 31);
  const { canvas, rect } = makeChartCanvas({ cols: 20, rows: 46, pitch: 9.6, palette: P5, cells, line: '#c4c4c4' });
  assertEqual(detectGrid(imgOf(canvas), rect), { cols: 20, rows: 46 }, 'tight');
  const loose = { x: rect.x - 2, y: rect.y - 2, w: rect.w + 4, h: rect.h + 4 };
  assertEqual(detectGrid(imgOf(canvas), loose), { cols: 20, rows: 46 }, 'loose');
});

test('sampleCells exact at fractional pitch 9.6', () => {
  const cells = randomCells(24, 34, 5, 40);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, pitch: 9.6, palette: P5, cells });
  assertEqual(classifyCells(sampleCells(imgOf(canvas), rect, 24, 34), groups).cells, cells);
});

test('suggestChartRect ignores numbers hugging the border on a 2400px page', () => {
  const cells = randomCells(24, 34, 5, 50);
  const { canvas, rect } = makeChartCanvas({
    cols: 24, rows: 34, pitch: 9.6, palette: P5, cells, numberGap: 3, bothSides: true, page: { w: 1700, h: 2400 },
  });
  const img = imgOf(canvas);
  const r = suggestChartRect(img);
  assert(r, 'rect found');
  ['x', 'y', 'w', 'h'].forEach((k) => assertClose(r[k], rect[k], 4, k));
  assertEqual(detectGrid(img, r), { cols: 24, rows: 34 });
  assertEqual(classifyCells(sampleCells(img, r, 24, 34), groups).cells, cells);
});

test('suggestChartRect keeps faint antialiased border lines (numbers at 0, 6, 15px)', () => {
  for (const gap of [0, 6, 15]) {
    const cells = randomCells(24, 34, 5, 60 + gap);
    const { canvas, rect } = makeChartCanvas({
      cols: 24, rows: 34, pitch: 9.6, palette: P5, cells, line: '#c4c4c4', numberGap: gap, bothSides: true,
    });
    const img = imgOf(canvas);
    const r = suggestChartRect(img);
    assert(r, 'rect found, gap ' + gap);
    ['x', 'y', 'w', 'h'].forEach((k) => assertClose(r[k], rect[k], 4, `gap ${gap} ${k}`));
    assertEqual(detectGrid(img, r), { cols: 24, rows: 34 }, 'gap ' + gap);
  }
});

test('suggestChartRect with small pitch and hugging numbers', () => {
  for (const pitch of [5, 6]) {
    for (const gap of [0, 4]) {
      const cols = 60, rows = 80;
      const cells = randomCells(cols, rows, 5, 70 + pitch + gap);
      const { canvas, rect } = makeChartCanvas({
        cols, rows, pitch, palette: P5, cells, numberGap: gap, bothSides: true, page: { w: 1700, h: 2400 },
      });
      const img = imgOf(canvas);
      const r = suggestChartRect(img);
      assert(r, 'rect found');
      ['x', 'y', 'w', 'h'].forEach((k) => assertClose(r[k], rect[k], 4, `pitch ${pitch} gap ${gap} ${k}`));
      assertEqual(detectGrid(img, r), { cols, rows }, `pitch ${pitch} gap ${gap} r=${JSON.stringify(r)} rect=${JSON.stringify(rect)}`);
    }
  }
});

test('suggestChartRect keeps very faint lines (#d8d8d8) with numbers at gap 2 and 10', () => {
  for (const gap of [2, 10]) {
    const cells = randomCells(24, 34, 5, 80 + gap);
    const { canvas, rect } = makeChartCanvas({
      cols: 24, rows: 34, pitch: 9.6, palette: P5, cells, line: '#d8d8d8', numberGap: gap, bothSides: true,
    });
    const img = imgOf(canvas);
    const r = suggestChartRect(img);
    assert(r, 'rect found, gap ' + gap);
    ['x', 'y', 'w', 'h'].forEach((k) => assertClose(r[k], rect[k], 4, `gap ${gap} ${k}`));
    assertEqual(detectGrid(img, r), { cols: 24, rows: 34 }, 'gap ' + gap);
  }
});

test('suggestChartRect finds a striped chart with white bands and faint lines whole', () => {
  const PR = ['#2e7d4f', '#1b2a5c', '#ffffff', '#e8a0b8'];
  const rowColors = [];
  const seq = [0, 0, 1, 2, 2, 2, 2, 3, 1, 2, 2, 2, 0, 3, 2, 2, 2, 1, 0, 2, 2, 2, 2, 2, 3, 1, 1, 2, 2, 0, 3, 2, 2, 2, 1, 0, 0, 2, 2, 2, 3, 1, 2, 2, 0, 1];
  seq.forEach((v) => rowColors.push(v));
  const cols = 20, rows = 46, cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push(rowColors[r]);
  const { canvas, rect } = makeChartCanvas({
    cols, rows, pitch: 11.6, palette: PR, cells, line: '#f0f0f0', borderColor: '#f4f5f5',
    numberGap: 6, leftText: true, page: { w: 900, h: 1300 },
  });
  const img = imgOf(canvas);
  const r = suggestChartRect(img);
  assert(r, 'rect found');
  ['x', 'y', 'w', 'h'].forEach((k) => assertClose(r[k], rect[k], 4, k));
  assertEqual(detectGrid(img, r), { cols, rows });
});

function stripeChart(extra = {}) {
  const PR = ['#2e7d4f', '#1b2a5c', '#ffffff', '#e8a0b8'];
  const seq = [0, 0, 1, 2, 2, 2, 2, 3, 1, 2, 2, 2, 0, 3, 2, 2, 2, 1, 0, 2, 2, 2, 2, 2, 3, 1, 1, 2, 2, 0, 3, 2, 2, 2, 1, 0, 0, 2, 2, 2, 3, 1, 2, 2, 0, 1];
  const cols = 20, rows = 46, cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push(seq[r]);
  return makeChartCanvas({
    cols, rows, pitch: 11.6, palette: PR, cells, line: '#f0f0f0', borderColor: '#f4f5f5',
    numberGap: 6, leftText: true, page: { w: 900, h: 1300 }, ...extra,
  });
}

function checkRect(canvas, rect, cols, rows, label) {
  const img = imgOf(canvas);
  const r = suggestChartRect(img);
  assert(r, 'rect found ' + label);
  ['x', 'y', 'w', 'h'].forEach((k) => assertClose(r[k], rect[k], 4, `${label} ${k} r=${JSON.stringify(r)}`));
  assertEqual(detectGrid(img, r), { cols, rows }, label);
}

test('suggestChartRect prefers the chart over a pale tint panel wider than it', () => {
  const cells = randomCells(24, 34, 5, 90);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, pitch: 9.6, palette: P5, cells, line: '#c4c4c4', page: { w: 1700, h: 2400 } });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f0f0f0';
  ctx.fillRect(300, 1500, Math.round(rect.w * 1.5), 400);
  checkRect(canvas, rect, 24, 34, 'panel');
});

test('suggestChartRect prefers the chart over a pale full-width header band', () => {
  const cells = randomCells(24, 34, 5, 91);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, pitch: 9.6, palette: P5, cells, line: '#c4c4c4', page: { w: 1700, h: 2400 } });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f0f0f0';
  ctx.fillRect(300, 1500, Math.round(rect.w * 1.5), 400);
  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(0, 2270, 1700, 120);
  checkRect(canvas, rect, 24, 34, 'panel+header');
});

test('suggestChartRect keeps a faint-bordered stripe chart under noise sigma 2', () => {
  for (const [noise, seed] of [[2, 1], [2, 2], [2, 3], [2, 4], [2, 5], [2, 6], [3, 7], [3, 8], [3, 9], [3, 10]]) {
    const { canvas, rect } = stripeChart({ noise, noiseSeed: seed });
    checkRect(canvas, rect, 20, 46, `noise ${noise} seed ${seed}`);
  }
});

test('suggestChartRect gate uses the whole mask, not the strong-pixel count (90% white cells, #e6e6e6 lines)', () => {
  const cols = 30, rows = 30;
  const cells = randomCells(cols, rows, 10, 1).map((v) => (v === 0 ? 1 : 0)); // seeded, ~10% dark cells
  const { canvas, rect } = makeChartCanvas({
    cols, rows, cell: 8, palette: ['#ffffff', '#555555'], cells, line: '#e6e6e6', extras: false, page: { w: 900, h: 1300 },
  });
  const r = suggestChartRect(imgOf(canvas));
  assertEqual(r, rect);
  assertEqual(detectGrid(imgOf(canvas), r), { cols: 30, rows: 30 });
});
