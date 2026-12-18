import { test, assert, assertEqual } from './harness.js';
import { newProject, addChart, saveProjects, loadProjects } from '../src/core/project.js';
import { classifyCells, OUTSIDE } from '../src/core/classify.js';
import { makeGroups } from '../src/ui/chart-ops.js';
import { renderColor, cancelColorWork, KNIT_IDLE_MS, PHOTO_FALLBACK_MSG, PHOTO_REPICK } from '../src/ui/step-color.js';
import { PHOTO_APPLY } from '../src/ui/photo-picker.js';
import { PRESETS } from '../src/core/presets.js';
import { setPhotoPalette } from '../src/core/project.js';
import { renderLegend, cancelLegendWork } from '../src/ui/step-legend.js';
import { CANVAS_MAX_PIXELS } from '../src/ui/chart-ops.js';

const raf = () => new Promise(r => requestAnimationFrame(() => r()));
const memStorage = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; };

function fixture(nCharts = 1) {
  const groups = makeGroups([{ rgb: [250, 250, 250], name: '' }, { rgb: [200, 40, 40], name: '' }, { rgb: [30, 60, 200], name: '' }]);
  let p = { ...newProject('프로젝트'), groups };
  const colors = [[250, 250, 250], [200, 40, 40], [30, 60, 200], [250, 250, 250], [10, 200, 10], [200, 40, 40]];
  for (let i = 0; i < nCharts; i++) p = addChart(p, { name: '차트 ' + (i + 1), cols: 3, rows: 2, ...classifyCells(colors, groups) });
  return p;
}
function mount(project, render = renderColor, region = null, source = null) {
  const state = { projects: [project], project, source, region };
  let updates = 0, went = null;
  const app = {
    state, showError() {}, goTo: s => { went = s; }, startOver() { went = 'open'; },
    update(fn) { updates++; const n = fn(state.project); state.project = n; state.projects = [n]; return n; },
  };
  const root = document.createElement('div');
  render(root, app);
  return { root, state, app, updates: () => updates, went: () => went };
}
const byText = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent.includes(t));
const ptr = (type, x, y) => new PointerEvent(type, { pointerId: 7, clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 });

test('color step: one row per group, both canvases drawn, tabs only with 2+ charts', () => {
  const m = mount(fixture(1));
  assertEqual(m.root.querySelectorAll('.group-row').length, 3);
  assert(m.root.querySelector('.knit-canvas').width > 0, 'knit drawn');
  assert(m.root.querySelector('.chart-canvas').width > 0, 'chart drawn');
  assert(m.root.querySelector('.tabs').hidden, 'no tabs for one chart');
  cancelColorWork();
  const m2 = mount(fixture(2));
  assert(!m2.root.querySelector('.tabs').hidden && m2.root.querySelectorAll('.tab').length === 2, 'tabs for two charts');
  cancelColorWork();
  assertEqual(m2.root.childNodes.length, 0, 'torn down on leave');
});

test('color step never draws without groups', () => {
  const p = { ...newProject('빈 프로젝트') };
  const m = mount(p);
  assert(m.root.querySelector('.knit-canvas') === null, 'no knit canvas');
  assert(byText(m.root, '처음으로'), 'way back');
  cancelColorWork();
});

test('color input events coalesce into one update per frame', async () => {
  const m = mount(fixture(1));
  const input = m.root.querySelector('.color-input');
  const u0 = m.updates();
  for (const c of ['#112233', '#223344', '#334455']) { input.value = c; input.dispatchEvent(new Event('input', { bubbles: true })); }
  assertEqual(m.updates(), u0, 'nothing applied synchronously');
  await raf(); await raf();
  assertEqual(m.updates(), u0 + 1);
  assertEqual(m.state.project.groups[0].color, '#334455');
  cancelColorWork();
});

test('painting a drag updates the project once and keeps the chart loadable', () => {
  const m = mount(fixture(1));
  byText(m.root, '칸 칠하기').click();
  const canvas = m.root.querySelector('.chart-canvas');
  const cell = parseFloat(canvas.style.width) / 3;
  const u0 = m.updates();
  canvas.dispatchEvent(ptr('pointerdown', cell * 0.5, cell * 0.5));
  canvas.dispatchEvent(ptr('pointermove', cell * 1.5, cell * 0.5));
  canvas.dispatchEvent(ptr('pointermove', cell * 2.5, cell * 0.5));
  canvas.dispatchEvent(ptr('pointermove', cell * 9, cell * 9)); // outside: ignored
  assertEqual(m.updates(), u0, 'no update during the drag');
  canvas.dispatchEvent(ptr('pointerup', cell * 2.5, cell * 0.5));
  assertEqual(m.updates(), u0 + 1, 'one update per stroke');
  const ch = m.state.project.charts[0];
  assertEqual(ch.cells.slice(0, 3), [0, 0, 0]);
  assertEqual(ch.cells.length, 6);
  const st = memStorage();
  saveProjects([m.state.project], st);
  assertEqual(loadProjects(st).length, 1, 'still loadable');
  cancelColorWork();
});

test('merging groups goes through the confirm step and fixes every chart', () => {
  const m = mount(fixture(2));
  byText(m.root, '그룹 합치기').click();
  const boxes = m.root.querySelectorAll('.merge-tap input');
  boxes[0].checked = true; boxes[0].dispatchEvent(new Event('change'));
  boxes[2].checked = true; boxes[2].dispatchEvent(new Event('change'));
  const u0 = m.updates();
  byText(m.root, '’와 ‘').click();
  assertEqual(m.updates(), u0, 'asks first');
  [...m.root.querySelectorAll('button')].find(b => b.textContent === '합치기').click();
  assertEqual(m.state.project.groups.length, 2);
  assert(m.state.project.charts.every(c => c.cells.every(v => v < 2)), 'both charts reindexed');
  assertEqual(m.root.querySelectorAll('.group-row').length, 2);
  cancelColorWork();
});

// Runs fn with window.devicePixelRatio replaced (restored afterwards).
async function withDpr(dpr, fn) {
  const own = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true, writable: true });
  try { return await fn(); } finally {
    if (own) Object.defineProperty(window, 'devicePixelRatio', own); else delete window.devicePixelRatio;
  }
}
function bigProject(cols = 139, rows = 97) {
  const groups = makeGroups([{ rgb: [250, 250, 250], name: '' }, { rgb: [200, 40, 40], name: '' }]);
  const cells = Array.from({ length: cols * rows }, (_, i) => (i * 7) % 3 === 0 ? 1 : 0);
  return addChart({ ...newProject('큰 차트'), groups }, { name: '차트 1', cols, rows, cells, otherColors: {} });
}

test('chart zoom stops at the canvas limit and disables +', async () => {
  for (const dpr of [2, 3]) {
    await withDpr(dpr, async () => {
      const m = mount(bigProject());
      const plus = m.root.querySelector('[aria-label="차트 확대"]');
      const canvas = m.root.querySelector('.chart-canvas');
      for (let i = 0; i < 12 && !plus.disabled; i++) { plus.click(); await raf(); }
      assert(plus.disabled, `+ disabled at the cap (dpr ${dpr})`);
      assert(canvas.width * canvas.height <= CANVAS_MAX_PIXELS, `dpr ${dpr}: ${canvas.width}x${canvas.height}`);
      const knit = m.root.querySelector('.knit-canvas');
      assert(knit.width * knit.height <= CANVAS_MAX_PIXELS, `knit ${knit.width}x${knit.height}`);
      m.root.querySelector('[aria-label="차트 축소"]').click();
      assert(!plus.disabled, '+ enabled again after zooming out');
      cancelColorWork();
    });
  }
});

test('colour input redraws the chart every frame but the knit only when idle or on change', async () => {
  const m = mount(fixture(1));
  const input = m.root.querySelector('.color-input');
  const knit = m.root.querySelector('.knit-canvas'), chart = m.root.querySelector('.chart-canvas');
  knit.width = 1; chart.width = 1;
  input.value = '#123456'; input.dispatchEvent(new Event('input', { bubbles: true }));
  await raf(); await raf();
  assert(chart.width > 1, 'chart redrawn on input');
  assertEqual(knit.width, 1, 'knit not redrawn on input');
  await new Promise(r => setTimeout(r, KNIT_IDLE_MS + 50)); await raf(); await raf();
  assert(knit.width > 1, 'knit redrawn after the picker goes idle');
  knit.width = 1;
  input.value = '#654321'; input.dispatchEvent(new Event('change', { bubbles: true }));
  assert(knit.width > 1, 'knit redrawn on change');
  cancelColorWork();
});

async function captureExport(root) {
  const orig = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
  let blob = null;
  URL.createObjectURL = b => { blob = b; return orig.call(URL, b); };
  HTMLAnchorElement.prototype.click = function () {};
  try {
    byText(root, '이미지로 저장').click();
    for (let i = 0; i < 100 && !blob; i++) await new Promise(r => setTimeout(r, 20));
  } finally { URL.createObjectURL = orig; HTMLAnchorElement.prototype.click = click; }
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height), ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  return { w: bmp.width, h: bmp.height, corner: Array.from(ctx.getImageData(0, 0, 1, 1).data), type: blob.type };
}

test('exported PNG does not depend on the screen and is opaque', async () => {
  const p = fixture(1);
  p.charts[0].cells[0] = OUTSIDE; // a transparent corner on screen
  const a = await withDpr(1, async () => { const m = mount(p); const r = await captureExport(m.root); cancelColorWork(); return r; });
  const b = await withDpr(2, async () => { const m = mount(p); const r = await captureExport(m.root); cancelColorWork(); return r; });
  assertEqual(a.type, 'image/png');
  assertEqual([a.w, a.h], [b.w, b.h], 'same size at dpr 1 and 2');
  assertEqual([a.w, a.h], [3 * 12, 2 * 9], 'stitch 12, dpr 1, one copy');
  assertEqual(a.corner[3], 255, 'opaque corner');
});

function regionFixture() {
  // 3x2 cells of 10px: white, red, blue / white, green, red
  const cols = 3, rows = 2, s = 10, colors = [[250, 250, 250], [200, 40, 40], [30, 60, 200], [250, 250, 250], [10, 200, 10], [200, 40, 40]];
  const img = new ImageData(cols * s, rows * s);
  for (let y = 0; y < rows * s; y++) for (let x = 0; x < cols * s; x++) {
    const c = colors[Math.floor(y / s) * cols + Math.floor(x / s)], o = (y * cols * s + x) * 4;
    img.data.set([...c, 255], o);
  }
  return { img, rect: { x: 0, y: 0, w: cols * s, h: rows * s }, cols, rows };
}

test('second chart: existing groups by default, legend and no-legend still selectable; no-legend reuses same colours', () => {
  const p = fixture(1);
  const m = mount(p, renderLegend, regionFixture());
  const seg = label => [...m.root.querySelectorAll('.seg-btn')].find(b => b.textContent === label);
  assert(seg('기존 그룹 사용') && seg('범례로 그룹 만들기') && seg('범례 없음'), 'three choices');
  assertEqual(seg('기존 그룹 사용').getAttribute('aria-pressed'), 'true', 'existing is the default');
  seg('범례 없음').click();
  assertEqual(seg('범례 없음').getAttribute('aria-pressed'), 'true');
  const first = p.charts[0].cells.slice();
  byText(m.root, '분석하기').click();
  const q = m.state.project;
  assertEqual(q.charts.length, 2);
  assertEqual(q.charts[0].cells, first, 'first chart unchanged');
  // white/red/blue are already groups 0-2: they are reused; only the green cluster is appended (no duplicates).
  assertEqual(q.groups.length, p.groups.length + 1, 'only the new colour appended');
  assertEqual(q.groups.slice(0, 3), p.groups, 'existing groups untouched');
  assertEqual(q.charts[1].cells, [0, 1, 2, 0, 3, 1], 'same colours land in the existing groups');
  assert(m.root.querySelector('.hint').textContent.includes('기존 그룹과 같은 색은 그 그룹으로'), 'hint says so');
  cancelLegendWork();
});

// ---------------- 도안 사진 배색 예시 ----------------
const PHOTO = PRESETS.find(p => p.photo).name;
const colorsOf = st => st.project.groups.map(g => g.color);
// a photo: left half cream, right half navy (inside the default 10% inset box)
function photoCanvas() {
  const c = document.createElement('canvas'); c.width = 200; c.height = 100;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f0e6d2'; ctx.fillRect(0, 0, 100, 100);
  ctx.fillStyle = '#1e2850'; ctx.fillRect(100, 0, 100, 100);
  return c;
}
const until = async (cond, n = 50) => { for (let i = 0; i < n && !cond(); i++) await raf(); assert(cond(), 'timed out'); };

test('photo preset: saved palette applies at once, no picker', () => {
  const m = mount(setPhotoPalette(fixture(1), ['#ffeedd', '#aa3344', '#112233']));
  byText(m.root, PHOTO).click();
  assertEqual(colorsOf(m.state), ['#ffeedd', '#aa3344', '#112233']); // groups are light, red, blue: L order
  assert(!m.root.querySelector('.photo-picker'), 'no picker');
  cancelColorWork();
});

test('photo preset: no source and no palette -> fixed colours + notice', () => {
  const m = mount(fixture(1));
  byText(m.root, PHOTO).click();
  const fixed = PRESETS.find(p => p.photo).colors;
  assert(colorsOf(m.state).every(c => fixed.includes(c)), 'fixed colours');
  assert(m.root.querySelector('.photo-box').textContent.includes(PHOTO_FALLBACK_MSG), 'notice');
  assert(byText(m.root, PHOTO_REPICK).hidden, 'no repick without a file');
  cancelColorWork();
});

test('photo preset: image source opens picker; apply saves palette, one undo step, photo untouched', async () => {
  const canvas = photoCanvas();
  const m = mount(fixture(1), renderColor, null, { kind: 'image', canvas });
  const before = colorsOf(m.state);
  byText(m.root, PHOTO).click();
  await until(() => byText(m.root, PHOTO_APPLY) && !byText(m.root, PHOTO_APPLY).disabled);
  byText(m.root, PHOTO_APPLY).click();
  const pal = m.state.project.photoPalette;
  assert(Array.isArray(pal) && pal.length === 2, 'two colours picked: ' + JSON.stringify(pal));
  assert(!m.root.querySelector('.photo-picker'), 'picker closed');
  assert(colorsOf(m.state).every(c => pal.includes(c)), 'groups painted from the photo');
  assert(!byText(m.root, PHOTO_REPICK).hidden, 'repick shown');
  assert(canvas.width === 200 && canvas.height === 100, 'opened photo kept');
  byText(m.root, '되돌리기').click();
  assertEqual(colorsOf(m.state), before, 'one undo restores the colours');
  assertEqual(m.state.project.photoPalette, pal, 'palette kept after undo');
  cancelColorWork();
});

test('photo preset: leaving the step while the picker loads does not throw or leak', async () => {
  const m = mount(fixture(1), renderColor, null, { kind: 'image', canvas: photoCanvas() });
  byText(m.root, PHOTO).click();
  cancelColorWork();
  await raf(); await raf();
  assertEqual(m.root.childNodes.length, 0);
});
