import { test, assert, assertEqual, assertClose } from './harness.js';
import { hexToRgb } from '../src/core/color.js';
import { detectGrid, snapRect } from '../src/core/grid.js';
import {
  fitView, toScreen, toImage, zoomAt, panBy, insetCorners, capOutputSize, clampCount, stepCount,
  moveRect, dragRectCorner, hitTest, shouldRedetect, movedPastThreshold, MIN_RECT, THIN_PAPER,
} from '../src/ui/region-math.js';
import { makeChartCanvas, randomCells } from './synthetic.js';

const P5 = ['#5f5f5f', '#d6d6d6', '#111111', '#9a9a9a', '#ffffff'];
const imgOf = (canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);

// ---- ruling 2: snap a hand-drawn rect --------------------------------------------------------------
// ruling (2026-12-17): within `slack` an edge snaps onto a grid line; past it, it only crosses blank bands.
test('snapRect: a rect padded by 2-3px (row numbers hugging the edge) still reads 24x34', () => {
  const cells = randomCells(24, 34, 5, 50);
  const { canvas, rect } = makeChartCanvas({
    cols: 24, rows: 34, pitch: 9.6, palette: P5, cells, numberGap: 3, bothSides: true, page: { w: 1700, h: 2400 },
  });
  const img = imgOf(canvas);
  const slack = 0.4 * 9.6; // what step-region passes at this pitch
  for (const pad of [2, 3]) {
    const padded = { x: rect.x - pad, y: rect.y - pad, w: rect.w + 2 * pad, h: rect.h + 2 * pad };
    const s = snapRect(img, padded, slack);
    ['x', 'y', 'w', 'h'].forEach((k) => assertClose(s[k], rect[k], 1.5, `pad ${pad} ${k}`));
    assertEqual(detectGrid(img, s), { cols: 24, rows: 34 }, `pad ${pad}`);
  }
});

// Generous framing beyond the slack: paper and digit bands are blank, so the edges still reach the border. Numbers
// sized like sample-1 p9's (ink runs ~0.6 x pitch); the default synthetic two-digit column numbers are wider than a
// cell, wider than real charts print them.
test('snapRect: generous framing 8-20px (paper, numbers) is trimmed to the chart and reads 24x34', () => {
  const cells = randomCells(24, 34, 5, 50);
  const { canvas, rect } = makeChartCanvas({
    cols: 24, rows: 34, pitch: 9.6, palette: P5, cells, numberGap: 3, bothSides: true, numberScale: 0.6, page: { w: 1700, h: 2400 },
  });
  const img = imgOf(canvas);
  const slack = 0.4 * 9.6;
  for (const pad of [8, 12, 20]) {
    const wide = { x: rect.x - pad, y: rect.y - pad, w: rect.w + 2 * pad, h: rect.h + 2 * pad };
    for (const sl of [slack, 2]) {
      const s = snapRect(img, wide, sl, 9.6);
      ['x', 'y', 'w', 'h'].forEach((k) => assertClose(s[k], rect[k], 1.5, `wide ${pad} slack ${sl} ${k}`));
      assertEqual(detectGrid(img, s), { cols: 24, rows: 34 }, `wide ${pad} slack ${sl}`);
    }
  }
});

test('snapRect: generous framing around a chart with numbers on all sides and a label block is trimmed exactly', () => {
  const cells = randomCells(24, 34, 5, 56);
  const { canvas, rect } = makeChartCanvas({
    cols: 24, rows: 34, cell: 12, palette: P5, cells, numberGap: 4, bothSides: true, leftText: true, numberScale: 0.6, margin: 120, page: { w: 800, h: 700 },
  });
  const img = imgOf(canvas);
  for (const pad of [10, 20, 30]) {
    const s = snapRect(img, { x: rect.x - pad, y: rect.y - pad, w: rect.w + 2 * pad, h: rect.h + 2 * pad }, 5, 13);
    assertEqual(s, rect, `pad ${pad}`);
  }
});

// Shaped charts (sweater): paper replaces some cells (and their grid lines) in the top `n` rows.
// mode 'neck': a centred cut-out spanning cols [a, cols - a). mode 'narrow': the outer `a` cols on both sides.
function shapedChart({ cols, rows, n, a, mode, seed }) {
  const cell = 12, lineW = 1, p = cell + lineW;
  const { canvas, rect } = makeChartCanvas({ cols, rows, cell, palette: P5, cells: randomCells(cols, rows, 5, seed), extras: false, page: { w: 800, h: 700 } });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  const h = n * p; // keeps the full-width line under row n-1
  if (mode === 'neck') ctx.fillRect(rect.x + a * p + lineW, rect.y, (cols - 2 * a) * p - lineW, h);
  else {
    ctx.fillRect(rect.x, rect.y, a * p, h);
    ctx.fillRect(rect.x + (cols - a) * p + lineW, rect.y, a * p, h);
  }
  return { img: imgOf(canvas), rect, p };
}

test('snapRect: a neckline cut-out in the top rows does not pull the top edge down', () => {
  const { img, rect, p } = shapedChart({ cols: 30, rows: 34, n: 8, a: 9, mode: 'neck', seed: 54 });
  const slack = 5; // < 0.4 x pitch 13
  // the user drags the top edge to the very top of the shoulders
  let s = snapRect(img, rect, slack, p);
  assertEqual(s, rect, 'exact rect survives');
  // a loose release: top edge stays put (no continuous line near it), the other edges snap onto the border
  const loose = { x: rect.x - 2, y: rect.y - 3, w: rect.w + 4, h: rect.h + 5 };
  s = snapRect(img, loose, slack, p);
  assertEqual(s.y, loose.y, 'top kept where released');
  assertEqual({ x: s.x, r: s.x + s.w, b: s.y + s.h }, { x: rect.x, r: rect.x + rect.w, b: rect.y + rect.h }, 'other edges snap');
  assert(s.y < rect.y + p, 'not trimmed to the first full-width row');
  // repeated snaps are stable
  assertEqual(snapRect(img, s, slack, p), s, 'stable');
  // generous framing: the paper above is crossed, the shoulders stop the top edge at the chart top
  s = snapRect(img, { x: rect.x - 20, y: rect.y - 20, w: rect.w + 40, h: rect.h + 40 }, slack, p);
  assertEqual(s, rect, 'generous release lands on the chart, shoulders kept');
  // an edge just inside the top still keeps its rows
  s = snapRect(img, { x: rect.x, y: rect.y + 2, w: rect.w, h: rect.h - 2 }, slack, p);
  assertEqual(s.y, rect.y + 2, 'top inside the shoulders stays');
});

// Review R1: thin real content at the chart's edge (one or two cells) must not count as blank. 57x60 charts with
// cell 8 + line 1 (pitch 9); only cells where inside(c, r) are drawn, the rest is paper.
function maskChart(inside, seed) {
  const cols = 57, rows = 60, cell = 8, lineW = 1, p = cell + lineW;
  const rect = { x: 60, y: 60, w: cols * p + lineW, h: rows * p + lineW };
  const canvas = document.createElement('canvas');
  canvas.width = 700; canvas.height = 700;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 700, 700);
  const cells = randomCells(cols, rows, 5, seed);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (!inside(c, r)) continue;
    ctx.fillStyle = '#888888'; ctx.fillRect(rect.x + c * p, rect.y + r * p, p + lineW, p + lineW);
    ctx.fillStyle = P5[cells[r * cols + c]]; ctx.fillRect(rect.x + c * p + lineW, rect.y + r * p + lineW, cell, cell);
  }
  return { img: imgOf(canvas), rect, p };
}
const R1_SHAPES = [
  ['shoulder straps 2 cells wide, 12 rows tall', (c, r) => r >= 12 || (c >= 10 && c < 12) || (c >= 45 && c < 47)],
  ['sloped shoulders, top row 2 cells per side', (c, r) => r >= 14 || c < 2 + 2 * r || c >= 55 - 2 * r],
  ['stair-step triangle', (c, r) => c <= Math.floor(r * 57 / 60)],
  ['full width only in the bottom 2 rows', (c, r) => r >= 58 || (c >= 8 && c < 49)],
];
R1_SHAPES.forEach(([name, inside], k) => {
  test(`snapRect: ${name} keeps the exact rect and reads 57x60`, () => {
    const { img, rect, p } = maskChart(inside, 60 + k);
    const s = snapRect(img, rect, 0.4 * p, p);
    assertEqual(s, rect, 'rect on the chart bounds');
    assertEqual(detectGrid(img, s), { cols: 57, rows: 60 }, 'counts');
    assertEqual(snapRect(img, s, 0.4 * p, p), s, 'every release re-snaps to the same rect');
  });
});
test('snapRect: generous release around shoulder straps lands on the strap tops', () => {
  const { img, rect, p } = maskChart(R1_SHAPES[0][1], 70);
  assertEqual(snapRect(img, { x: rect.x - 15, y: rect.y - 15, w: rect.w + 30, h: rect.h + 30 }, 0.4 * p, p), rect);
});

test('snapRect: without a pitch an edge only fine-tunes (no blank walk)', () => {
  const cells = randomCells(24, 34, 5, 57);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, cell: 12, palette: P5, cells, extras: false, page: { w: 800, h: 700 } });
  const wide = { x: rect.x - 20, y: rect.y - 20, w: rect.w + 40, h: rect.h + 40 };
  assertEqual(snapRect(imgOf(canvas), wide, 5), wide);
});

test('snapRect: narrower top rows do not pull the side or top edges inward', () => {
  const { img, rect, p } = shapedChart({ cols: 30, rows: 34, n: 10, a: 5, mode: 'narrow', seed: 55 });
  const slack = 5;
  const s = snapRect(img, rect, slack, p);
  assertEqual(s, rect, 'full bounding rect survives');
  const loose = { x: rect.x - 3, y: rect.y - 2, w: rect.w + 6, h: rect.h + 4 };
  const t = snapRect(img, loose, slack, p);
  assert(Math.abs(t.x - loose.x) <= slack && Math.abs(t.x + t.w - (loose.x + loose.w)) <= slack, 'sides within slack');
  assert(t.x < rect.x + p && t.x + t.w > rect.x + rect.w - p, 'sides not trimmed to the narrow top');
  assertEqual(t.y, loose.y, 'top kept');
  assertEqual(t.y + t.h, rect.y + rect.h, 'bottom snaps onto the border');
  const g = snapRect(img, { x: rect.x - 20, y: rect.y - 20, w: rect.w + 40, h: rect.h + 40 }, slack, p);
  assert(g.x <= rect.x && g.x + g.w >= rect.x + rect.w, 'generous release: sides not trimmed into the body');
  assertEqual({ y: g.y, b: g.y + g.h }, { y: rect.y, b: rect.y + rect.h }, 'generous release: top on the narrow top rows');
});

test('snapRect: a rect inside the chart snaps inward to a grid line and keeps a sane size', () => {
  const cells = randomCells(24, 34, 5, 51);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, cell: 12, palette: P5, cells, extras: false, page: { w: 800, h: 700 } });
  const s = snapRect(imgOf(canvas), { x: rect.x + 3, y: rect.y + 3, w: rect.w - 6, h: rect.h - 6 });
  assert(s.w >= 12 && s.h >= 12, 'size');
  assert(s.x >= rect.x && s.y >= rect.y, 'inside chart');
});

test('snapRect: slack lets an edge that landed just inside the border find the border line', () => {
  const cells = randomCells(24, 34, 5, 52);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, cell: 12, palette: P5, cells, extras: false, page: { w: 800, h: 700 } });
  const img = imgOf(canvas);
  const inside = { x: rect.x + 2, y: rect.y + 2, w: rect.w - 4, h: rect.h - 4 };
  assertEqual(snapRect(img, inside, 5), rect);          // pitch 13: slack 5 < 0.4 x 13
  assertEqual(detectGrid(img, snapRect(img, inside, 5)), { cols: 24, rows: 34 });
  assertEqual(snapRect(img, { x: rect.x - 3, y: rect.y - 3, w: rect.w + 6, h: rect.h + 6 }, 5), rect); // padding still trims
});

// ruling 4: corners set outside the page, a table-coloured border frames the paper. Paper must be judged from around
// the rect (not the image edge), or each snap creeps outward by the slack.
test('snapRect with loose corners (table border around the page) is exact and stable', () => {
  const cells = randomCells(24, 34, 5, 53);
  const { canvas, rect } = makeChartCanvas({ cols: 24, rows: 34, cell: 12, palette: P5, cells, extras: false, page: { w: 800, h: 700 } });
  const framed = document.createElement('canvas');
  framed.width = 1000; framed.height = 900;
  const ctx = framed.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#4a3b2a'; ctx.fillRect(0, 0, 1000, 900);
  ctx.drawImage(canvas, 100, 100);
  const img = imgOf(framed);
  const want = { x: rect.x + 100, y: rect.y + 100, w: rect.w, h: rect.h };
  let r = snapRect(img, { x: want.x - 4, y: want.y - 4, w: want.w + 8, h: want.h + 8 }, 5);
  assertEqual(r, want);
  for (let i = 0; i < 3; i++) r = snapRect(img, r, 5);
  assertEqual(r, want, 'stable under repeated snaps');
  assertEqual(detectGrid(img, r), { cols: 24, rows: 34 });
});

test('snapRect: tiny or empty rect is returned as-is (clamped), never throws', () => {
  const { canvas } = makeChartCanvas({ cols: 5, rows: 5, cell: 12, palette: P5, cells: randomCells(5, 5, 5, 1), extras: false });
  const s = snapRect(imgOf(canvas), { x: -10, y: -10, w: 5, h: 5 });
  assert(Number.isFinite(s.x) && Number.isFinite(s.w), 'finite');
});

// ---- view math ---------------------------------------------------------------------------------------
test('fitView centres and fits; toScreen/toImage round-trip', () => {
  const v = fitView(2000, 1000, 400, 400);
  assertClose(v.scale, 0.2, 1e-9);
  const p = toScreen(v, { x: 1000, y: 500 });
  assertClose(p.x, 200, 1e-9); assertClose(p.y, 200, 1e-9);
  const q = toImage(v, toScreen(v, { x: 123.4, y: 567.8 }));
  assertClose(q.x, 123.4, 1e-9); assertClose(q.y, 567.8, 1e-9);
});

test('zoomAt keeps the point under the pointer fixed and clamps scale', () => {
  const view = fitView(2000, 1000, 400, 400);
  const at = { x: 90, y: 150 };
  const before = toImage(view, at);
  const z = zoomAt(view, at.x, at.y, 3, { imgW: 2000, imgH: 1000, vw: 400, vh: 400 });
  assertClose(z.scale, 0.6, 1e-9);
  const after = toImage(z, at);
  assertClose(after.x, before.x, 1e-6); assertClose(after.y, before.y, 1e-6);
  assertClose(zoomAt(view, 90, 150, 1000, { imgW: 2000, imgH: 1000, vw: 400, vh: 400 }).scale, 0.2 * 16, 1e-9); // max zoom
  assertClose(zoomAt(view, 90, 150, 0.001, { imgW: 2000, imgH: 1000, vw: 400, vh: 400 }).scale, 0.2, 1e-9);   // min = fit
});

test('panBy cannot drag the image fully out of the viewport', () => {
  const lim = { imgW: 2000, imgH: 1000, vw: 400, vh: 400 };
  let v = zoomAt(fitView(2000, 1000, 400, 400), 200, 200, 5, lim);
  v = panBy(v, 1e6, 1e6, lim);
  assertClose(toScreen(v, { x: 0, y: 0 }).x, 0, 1e-6); // left image edge flush with viewport
  assertClose(toScreen(v, { x: 0, y: 0 }).y, 0, 1e-6);
  v = panBy(v, -1e7, -1e7, lim);
  assertClose(toScreen(v, { x: 2000, y: 1000 }).x, 400, 1e-6);
  assertClose(toScreen(v, { x: 2000, y: 1000 }).y, 400, 1e-6);
});

// ---- ruling 3: corner inset --------------------------------------------------------------------------
test('insetCorners moves every corner toward the centre by max(4px, 0.5% of the long side)', () => {
  const c = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 800 }, { x: 0, y: 800 }];
  const o = insetCorners(c);
  assertEqual(o.map((p) => [p.x, p.y]), [[5, 5], [995, 5], [995, 795], [5, 795]]); // 0.5% of 1000 = 5
  const small = insetCorners([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 0, y: 100 }]);
  assertEqual(small.map((p) => [p.x, p.y]), [[4, 4], [196, 4], [196, 96], [4, 96]]);
});

test('insetCorners never crosses the centre on a tiny quad', () => {
  const o = insetCorners([{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 6 }]);
  assert(o[0].x < o[1].x && o[0].y < o[3].y, 'still a quad');
});

// ---- ruling 5: output cap ----------------------------------------------------------------------------
test('capOutputSize limits the long side to 2000, keeping aspect, never below 1', () => {
  assertEqual(capOutputSize({ w: 4000, h: 3000 }), { w: 2000, h: 1500 });
  assertEqual(capOutputSize({ w: 1200, h: 3000 }), { w: 800, h: 2000 });
  assertEqual(capOutputSize({ w: 900, h: 1000 }), { w: 900, h: 1000 });
  assertEqual(capOutputSize({ w: 100000, h: 1 }), { w: 2000, h: 1 });
});

// ---- ruling 6 constant -------------------------------------------------------------------------------
test('thin paper threshold is 0.05', () => { assertEqual(THIN_PAPER, 0.05); });

// ---- ruling 7: counts --------------------------------------------------------------------------------
test('clampCount / stepCount keep counts integer in 1..200 and survive junk', () => {
  assertEqual(clampCount('24'), 24);
  assertEqual(clampCount('24.7'), 25);
  assertEqual(clampCount(''), null);
  assertEqual(clampCount('abc'), null);
  assertEqual(clampCount('0'), 1);
  assertEqual(clampCount('9999'), 200);
  assertEqual(stepCount(24, 1), 25);
  assertEqual(stepCount(1, -1), 1);
  assertEqual(stepCount(200, 1), 200);
  assertEqual(stepCount(null, 1), 1);
});

// ---- rect editing ------------------------------------------------------------------------------------
test('dragRectCorner moves one corner, keeps the opposite fixed, clamps to image and min size', () => {
  const r = { x: 100, y: 100, w: 200, h: 100 };
  assertEqual(dragRectCorner(r, 2, { x: 350, y: 260 }, 1000, 1000), { x: 100, y: 100, w: 250, h: 160 });
  assertEqual(dragRectCorner(r, 0, { x: 50, y: 20 }, 1000, 1000), { x: 50, y: 20, w: 250, h: 180 });
  assertEqual(dragRectCorner(r, 0, { x: -50, y: -20 }, 1000, 1000), { x: 0, y: 0, w: 300, h: 200 });
  const tiny = dragRectCorner(r, 2, { x: 90, y: 90 }, 1000, 1000); // dragged past the opposite corner
  assertEqual([tiny.x, tiny.y, tiny.w, tiny.h], [100, 100, MIN_RECT, MIN_RECT]);
  assertEqual(dragRectCorner(r, 1, { x: 5000, y: 5000 }, 1000, 1000), { x: 100, y: 200 - MIN_RECT, w: 900, h: MIN_RECT });
});

test('moveRect keeps size and stays inside the image', () => {
  const r = { x: 100, y: 100, w: 200, h: 100 };
  assertEqual(moveRect(r, 30, -20, 1000, 1000), { x: 130, y: 80, w: 200, h: 100 });
  assertEqual(moveRect(r, -500, -500, 1000, 1000), { x: 0, y: 0, w: 200, h: 100 });
  assertEqual(moveRect(r, 5000, 5000, 1000, 1000), { x: 800, y: 900, w: 200, h: 100 });
});

test('hitTest: a corner wins within 22px (44px target), then body, then pan', () => {
  const view = { scale: 1, tx: 0, ty: 0 };
  const handles = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 200 }, { x: 100, y: 200 }];
  assertEqual(hitTest(view, handles, { x: 115, y: 115 }, true), { type: 'handle', index: 0 });
  assertEqual(hitTest(view, handles, { x: 123, y: 100 }, true), { type: 'body' }); // 23px away
  assertEqual(hitTest(view, handles, { x: 200, y: 150 }, true), { type: 'body' });
  assertEqual(hitTest(view, handles, { x: 10, y: 10 }, true), { type: 'pan' });
  assertEqual(hitTest(view, handles, { x: 200, y: 150 }, false), { type: 'pan' }); // corners mode has no body drag
  // overlapping handles: the closer one wins
  const close = [{ x: 100, y: 100 }, { x: 130, y: 100 }, { x: 130, y: 130 }, { x: 100, y: 130 }];
  assertEqual(hitTest(view, close, { x: 128, y: 100 }, true), { type: 'handle', index: 1 });
});

test('shouldRedetect: unchanged rect never re-reads; manual counts survive small moves', () => {
  const r = { x: 100, y: 100, w: 240, h: 400 }; // 24 x 40 => cells 10 x 10
  assertEqual(shouldRedetect(r, { ...r }, 24, 40, true), false);
  assertEqual(shouldRedetect(r, { ...r }, 24, 40, false), false);
  assertEqual(shouldRedetect(r, { ...r, x: 101, w: 239 }, 24, 40, true), false);  // 1px nudge keeps typed counts
  assertEqual(shouldRedetect(r, { ...r, x: 101, w: 239 }, 24, 40, false), true);  // auto counts follow the rect
  assertEqual(shouldRedetect(r, { ...r, x: 106, w: 234 }, 24, 40, true), true);   // > half a cell: new geometry
  assertEqual(shouldRedetect(r, { ...r, h: 404 }, 24, 40, true), false);
});

test('movedPastThreshold: a 3px wobble is a tap, 4px is a drag', () => {
  assertEqual(movedPastThreshold({ x: 0, y: 0 }, { x: 2, y: 2 }), false);
  assertEqual(movedPastThreshold({ x: 0, y: 0 }, { x: 4, y: 0 }), true);
});
