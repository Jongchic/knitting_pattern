// 무늬 반복: per-chart repeat count for the knit preview and the saved image (default 1, persisted, undoable).
import { test, assert, assertEqual } from './harness.js';
import { hexToRgb } from '../src/core/color.js';
import {
  STORAGE_KEY, newProject, addChart, saveProjects, loadProjects, setChartRepeat, chartRepeat, REPEAT_CHOICES,
} from '../src/core/project.js';
import { snapshotOf, sameSnapshot, restoreSnapshot } from '../src/ui/history.js';
import {
  CANVAS_MAX_PIXELS, EXPORT_STITCH, KNIT_STITCH_MIN, maxKnitRepeat, knitRepeatFor, knitPreviewPlan, knitExportPlan, maxStitchW,
} from '../src/ui/chart-ops.js';
import { renderColor, cancelColorWork, REPEAT_LABEL, UNDO_LABEL, REDO_LABEL } from '../src/ui/step-color.js';

const memStorage = (init = {}) => {
  const m = { ...init };
  return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, raw: m };
};
const G = (hex, i) => ({ id: 'g' + i, name: '그룹 ' + (i + 1), source: hexToRgb(hex), color: hex });
const raf = () => new Promise(r => requestAnimationFrame(() => r()));
const backingPx = (w, h, dpr) => Math.round(w * dpr) * Math.round(h * dpr);

// A garment-like chart: 57 cols with a neckline of OUTSIDE cells at the top.
function garment(cols = 57, rows = 40) {
  const cells = Array.from({ length: cols * rows }, (_, i) => {
    const r = Math.floor(i / cols), c = i % cols;
    if (r < 6 && c > 18 && c < cols - 19) return -2; // neckline: outside the chart
    return (r + c) % 5 === 0 ? 1 : 0;
  });
  return addChart({ ...newProject('스웨터 앞판'), groups: [G('#f0f0f0', 0), G('#c6423a', 1)] },
    { name: '앞판', cols, rows, cells, otherColors: {} });
}

// ---------------- data ----------------
test('repeat: new charts default to 1', () => {
  const p = garment();
  assertEqual(p.charts[0].repeat, 1);
  assertEqual(chartRepeat(p.charts[0]), 1);
  assertEqual(chartRepeat({}), 1, 'a chart without a value is 1');
  assertEqual(REPEAT_CHOICES, [1, 2, 3]);
});

test('repeat: setChartRepeat changes only that chart, keeps 1|2|3, is a no-op when unchanged', () => {
  let p = garment();
  p = addChart(p, { name: 'B', cols: 2, rows: 1, cells: [0, 1], otherColors: {} });
  const [a, b] = p.charts;
  const q = setChartRepeat(p, a.id, 2);
  assertEqual([q.charts[0].repeat, q.charts[1].repeat], [2, 1]);
  assertEqual(p.charts[0].repeat, 1, 'immutable');
  assert(setChartRepeat(q, a.id, 2) === q, 'same value: same project');
  assertEqual(setChartRepeat(q, a.id, 9).charts[0].repeat, 1, 'invalid becomes 1');
  assert(setChartRepeat(q, 'nope', 3) === q, 'unknown chart');
  assertEqual(setChartRepeat(q, b.id, 3).charts[1].repeat, 3);
});

test('repeat: saved and loaded; anything but 1, 2, 3 loads as 1; older saves without it still load', () => {
  const s = memStorage();
  const p = garment(), q = setChartRepeat(p, p.charts[0].id, 3);
  assert(saveProjects([q], s), 'saved');
  assertEqual(loadProjects(s)[0].charts[0].repeat, 3, 'round trip');
  const stored = JSON.parse(s.raw[STORAGE_KEY]);
  for (const [v, want] of [[0, 1], [4, 1], ['2', 1], [2.5, 1], [null, 1], [-1, 1], [true, 1], [{}, 1], [1, 1], [2, 2], [3, 3]]) {
    const data = JSON.parse(JSON.stringify(stored));
    data[0].charts[0].repeat = v;
    const loaded = loadProjects(memStorage({ [STORAGE_KEY]: JSON.stringify(data) }));
    assertEqual(loaded.length, 1, `project with repeat ${JSON.stringify(v)} still loads`);
    assertEqual(loaded[0].charts[0].repeat, want, `repeat ${JSON.stringify(v)}`);
  }
  const old = JSON.parse(JSON.stringify(stored));
  delete old[0].charts[0].repeat; // saved before 무늬 반복 existed
  const loaded = loadProjects(memStorage({ [STORAGE_KEY]: JSON.stringify(old) }));
  assertEqual([loaded.length, loaded[0].charts[0].repeat], [1, 1], 'older save: one copy');
});

test('repeat: a change is an undo step (snapshots differ, restore brings it back)', () => {
  const p = garment(), q = setChartRepeat(p, p.charts[0].id, 2);
  assert(!sameSnapshot(snapshotOf(p), snapshotOf(q)), 'repeat change is not a no-op');
  assertEqual(restoreSnapshot(q, snapshotOf(p)).charts[0].repeat, 1);
  const noValue = { ...p, charts: p.charts.map(c => ({ ...c, repeat: undefined })) };
  assert(sameSnapshot(snapshotOf(p), snapshotOf(noValue)), 'missing repeat equals 1');
});

// ---------------- sizes and the canvas cap ----------------
test('repeat: export size for 1, 2 and 3 copies (57-col chart)', () => {
  const p = garment(57, 40);
  for (const n of [1, 2, 3]) {
    const ch = setChartRepeat(p, p.charts[0].id, n).charts[0];
    for (const dpr of [1, 2, 3]) {
      const e = knitExportPlan(ch, dpr);
      assertEqual([e.repeat, e.stitchW, e.w, e.h], [n, EXPORT_STITCH, 57 * n * EXPORT_STITCH, 40 * 9], `repeat ${n} dpr ${dpr}`);
      const v = knitPreviewPlan(ch, 343, dpr);
      assertEqual(v.repeat, e.repeat, 'preview and export draw the same number of copies');
      assertEqual(v.w, 57 * n * v.stitchW);
    }
  }
});

test('repeat: clamped at the canvas cap, never below 1', () => {
  // 300x300: two copies at the export stitch would be 7200x2700 = 19.4M px > the cap; one copy fits.
  assertEqual(maxKnitRepeat(300, 300, 1), 1);
  assert(backingPx(300 * 2 * EXPORT_STITCH, 300 * 9, 1) > CANVAS_MAX_PIXELS, 'premise');
  // 250x250: two copies export at 6000x2250 = 13.5M px, three at 9000x2250 = 20.3M px (> the cap)
  assertEqual(maxKnitRepeat(250, 250, 1), 2, '250x250 @1');
  assert(backingPx(250 * 3 * EXPORT_STITCH, 250 * 9, 1) > CANVAS_MAX_PIXELS, 'premise 3 copies');
  // the screen dpr limits the preview at its smallest stitch too
  for (const [cols, rows] of [[57, 40], [139, 97], [250, 250], [300, 300], [1000, 1000]]) {
    for (const dpr of [1, 2, 3]) {
      const m = maxKnitRepeat(cols, rows, dpr);
      assert(m >= 1 && m <= 3, 'in range');
      if (m > 1) {
        assert(maxStitchW(cols, rows, 1, CANVAS_MAX_PIXELS, m) >= EXPORT_STITCH, `${cols}x${rows}@${dpr}: export fits at ${m}`);
        assert(maxStitchW(cols, rows, dpr, CANVAS_MAX_PIXELS, m) >= KNIT_STITCH_MIN, `${cols}x${rows}@${dpr}: preview fits at ${m}`);
      }
      if (m < 3) {
        const n = m + 1;
        assert(maxStitchW(cols, rows, 1, CANVAS_MAX_PIXELS, n) < EXPORT_STITCH || maxStitchW(cols, rows, dpr, CANVAS_MAX_PIXELS, n) < KNIT_STITCH_MIN,
          `${cols}x${rows}@${dpr}: ${n} would not fit`);
      }
    }
  }
  assertEqual(maxKnitRepeat(139, 97, 3), 3, 'the largest sample chart takes 3 copies');
  const big = { cols: 300, rows: 300, repeat: 3 };
  assertEqual(knitRepeatFor(big, 1), 1, 'silently lowered');
  const e = knitExportPlan(big, 1);
  assertEqual([e.repeat, e.w], [1, 300 * EXPORT_STITCH]);
  assert(backingPx(e.w, e.h, 1) <= CANVAS_MAX_PIXELS, 'export fits');
  const huge = { cols: 2000, rows: 2000, repeat: 2 };
  assertEqual(knitExportPlan(huge, 2).repeat, 1, 'one copy even when that copy must shrink');
});

// ---------------- UI ----------------
function mount(project) {
  const state = { projects: [project], project, source: null };
  const app = {
    state, showError() {}, goTo() {}, startOver() {},
    update(fn) { const n = fn(state.project); state.project = n; state.projects = [n]; return n; },
  };
  const root = document.createElement('div');
  root.style.width = '375px';
  document.body.append(root);
  renderColor(root, app);
  return { root, state, done: () => root.remove() };
}
const segBtns = root => [...root.querySelectorAll('.repeat-seg .seg-btn')];
const pressed = root => segBtns(root).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent);
const byText = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent === t);

async function exportWidth(root) {
  const orig = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
  let blob = null;
  URL.createObjectURL = b => { blob = b; return orig.call(URL, b); };
  HTMLAnchorElement.prototype.click = function () {};
  try {
    byText(root, '이미지로 저장').click();
    for (let i = 0; i < 150 && !blob; i++) await new Promise(r => setTimeout(r, 20));
  } finally { URL.createObjectURL = orig; HTMLAnchorElement.prototype.click = click; }
  const bmp = await createImageBitmap(blob);
  return [bmp.width, bmp.height];
}

test('무늬 반복 UI: label, three 44px choices in 375px, 1번 by default; 2번 doubles preview and export; undo/redo', async () => {
  const m = mount(garment(57, 40));
  try {
    const row = m.root.querySelector('.repeat-row');
    assert(row, 'repeat row');
    assert(row.textContent.includes(REPEAT_LABEL) && REPEAT_LABEL === '무늬 반복', 'label');
    assert(m.root.querySelector('.knit-scroll').parentElement.contains(row), 'inside the 편물 보기 box');
    assertEqual(segBtns(m.root).map(b => b.textContent), ['1번', '2번', '3번']);
    for (const b of segBtns(m.root)) {
      const r = b.getBoundingClientRect();
      assert(r.height >= 44, `${b.textContent} height ${r.height}`);
      assert(r.right <= m.root.getBoundingClientRect().right + 0.5, `${b.textContent} fits in 375px`);
    }
    assertEqual(pressed(m.root), ['1번'], 'one copy by default');
    const knit = m.root.querySelector('.knit-canvas');
    const w1 = parseFloat(knit.style.width), sw1 = w1 / 57;
    assertEqual(await exportWidth(m.root), [57 * 12, 40 * 9], 'export: one copy');

    byText(m.root, '2번').click();
    await raf(); await raf();
    assertEqual(m.state.project.charts[0].repeat, 2, 'stored on the chart');
    assertEqual(pressed(m.root), ['2번']);
    const sw2 = parseFloat(knit.style.width) / (57 * 2);
    assertEqual(parseFloat(knit.style.width), 57 * 2 * sw2, 'preview: two copies');
    assert(sw2 <= sw1, 'stitch fits or stays');
    assertEqual(await exportWidth(m.root), [57 * 2 * 12, 40 * 9], 'export: two copies');

    byText(m.root, UNDO_LABEL).click();
    assertEqual(m.state.project.charts[0].repeat, 1, 'undo');
    assertEqual(pressed(m.root), ['1번']);
    assertEqual(parseFloat(knit.style.width), w1, 'preview back to one copy');
    byText(m.root, REDO_LABEL).click();
    assertEqual([m.state.project.charts[0].repeat, pressed(m.root)], [2, ['2번']], 'redo');
    const undoBefore = byText(m.root, UNDO_LABEL).disabled;
    byText(m.root, '2번').click();
    assertEqual(byText(m.root, UNDO_LABEL).disabled, undoBefore, 'same choice: no step');
  } finally { cancelColorWork(); m.done(); }
});

test('무늬 반복 UI: choices past the canvas cap are off and a stored 3 is drawn as 1', async () => {
  const p = garment(300, 300);
  const m = mount(setChartRepeat(p, p.charts[0].id, 3));
  try {
    assertEqual(segBtns(m.root).map(b => b.disabled), [false, true, true]);
    assertEqual(pressed(m.root), ['1번'], 'shows what is drawn');
    const knit = m.root.querySelector('.knit-canvas');
    const sw = parseFloat(knit.style.height) / 300 / 0.75;
    assertEqual(parseFloat(knit.style.width), 300 * sw, 'one copy on screen');
    assertEqual(await exportWidth(m.root), [300 * 12, 300 * 9], 'one copy saved');
  } finally { cancelColorWork(); m.done(); }
});

test('무늬 반복: the choice survives save and reload', () => {
  const m = mount(garment());
  try {
    byText(m.root, '3번').click();
    const s = memStorage();
    saveProjects(m.state.projects, s);
    assertEqual(loadProjects(s)[0].charts[0].repeat, 3);
  } finally { cancelColorWork(); m.done(); }
});
