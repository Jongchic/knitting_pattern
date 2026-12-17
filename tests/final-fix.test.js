// UI checks for the final fix wave: export fallback, 차트 밖 painting, region/legend way back,
// project rename/delete, drag-and-drop, [hidden] styling.
import { test, assert, assertEqual } from './harness.js';
import { newProject, addChart, loadProjects, STORAGE_KEY } from '../src/core/project.js';
import { classifyCells, OUTSIDE } from '../src/core/classify.js';
import { makeGroups } from '../src/ui/chart-ops.js';
import { renderColor, cancelColorWork, EXPORT_ERROR, LONG_PRESS_HINT } from '../src/ui/step-color.js';
import { renderLegend, cancelLegendWork } from '../src/ui/step-legend.js';
import { renderRegion, cancelRegionWork, releaseRegionCache } from '../src/ui/step-region.js';
import { renderOpen, cancelOpenWork } from '../src/ui/step-open.js';
import { makeChartCanvas, randomCells } from './synthetic.js';

// The app stylesheet: layout, 44px targets and [hidden] are checked against the real CSS.
if (!document.querySelector('link[data-app-css]')) {
  const link = document.createElement('link');
  link.rel = 'stylesheet'; link.href = '../styles.css'; link.dataset.appCss = '';
  await new Promise(r => { link.onload = link.onerror = r; document.head.append(link); });
}

const raf = () => new Promise(r => requestAnimationFrame(() => r()));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const byText = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent.includes(t));
const until = async (cond, ms = 3000) => { const t = performance.now(); while (!cond()) { if (performance.now() - t > ms) return false; await sleep(10); } return true; };

function fixture(nCharts = 1) {
  const groups = makeGroups([{ rgb: [250, 250, 250], name: '' }, { rgb: [200, 40, 40], name: '' }, { rgb: [30, 60, 200], name: '' }]);
  let p = { ...newProject('프로젝트'), groups };
  const colors = [[250, 250, 250], [200, 40, 40], [30, 60, 200], [250, 250, 250], [200, 40, 40], [200, 40, 40]];
  for (let i = 0; i < nCharts; i++) p = addChart(p, { name: '차트 ' + (i + 1), cols: 3, rows: 2, ...classifyCells(colors, groups) });
  return p;
}
// Mounts a step in a real (attached, visible) root so layout and computed styles apply.
function mount(render, { project = fixture(1), source = null, region = null, projects } = {}) {
  const state = { projects: projects || (project ? [project] : []), project, source, region };
  const log = { updates: 0, went: [], error: '' };
  const app = {
    state, showError(m) { log.error = m || ''; }, goTo: s => { log.went.push(s); }, startOver() { log.went.push('open'); },
    update(fn) { log.updates++; const n = fn(state.project); state.project = n; const i = state.projects.findIndex(p => p.id === n.id); if (i >= 0) state.projects[i] = n; else state.projects.unshift(n); return n; },
    renameProject(id, name) { const i = state.projects.findIndex(p => p.id === id); state.projects[i] = { ...state.projects[i], name: name.trim() || state.projects[i].name }; },
    deleteProject(id) { state.projects = state.projects.filter(p => p.id !== id); },
  };
  const root = document.createElement('section');
  root.style.width = '375px';
  document.body.append(root);
  render(root, app);
  return { root, state, app, log, done() { root.remove(); } };
}

// ---------------- I1: 이미지로 저장 ----------------
async function withNavigator(nav, fn) {
  const own = { canShare: Object.getOwnPropertyDescriptor(navigator, 'canShare'), share: Object.getOwnPropertyDescriptor(navigator, 'share') };
  Object.defineProperty(navigator, 'canShare', { value: nav.canShare, configurable: true, writable: true });
  Object.defineProperty(navigator, 'share', { value: nav.share, configurable: true, writable: true });
  try { return await fn(); } finally {
    for (const k of ['canShare', 'share']) { if (own[k]) Object.defineProperty(navigator, k, own[k]); else delete navigator[k]; }
  }
}

test('이미지로 저장: shares a PNG file when possible and always shows the long-press fallback panel', async () => {
  const shared = [];
  await withNavigator({ canShare: d => !!d.files, share: async d => { shared.push(d.files[0]); } }, async () => {
    const m = mount(renderColor);
    const panel = m.root.querySelector('.export-panel');
    assert(panel.hidden, 'panel hidden before saving');
    byText(m.root, '이미지로 저장').click();
    assert(await until(() => !panel.hidden), 'fallback panel shown');
    assertEqual(shared.length, 1, 'navigator.share called once');
    assertEqual(shared[0].type, 'image/png');
    assert(shared[0].name.endsWith('-편물.png'), shared[0].name);
    assertEqual(panel.dataset.how, 'shared');
    const img = panel.querySelector('img');
    assert(img && img.src.startsWith('blob:'), 'PNG shown in an <img>');
    assert(panel.textContent.includes(LONG_PRESS_HINT), 'long-press hint');
    await until(() => img.complete && img.naturalWidth > 0);
    assertEqual([img.naturalWidth, img.naturalHeight], [3 * 12, 2 * 9], 'fixed export size kept');
    byText(panel, '닫기').click();
    assert(panel.hidden && !panel.querySelector('img'), 'closable');
    cancelColorWork(); m.done();
  });
});

test('이미지로 저장: a canvas that cannot be encoded shows a Korean error and no panel', async () => {
  const orig = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function (cb) { cb(null); };
  try {
    const m = mount(renderColor);
    byText(m.root, '이미지로 저장').click();
    assert(await until(() => m.log.error), 'error shown');
    assertEqual(m.log.error, EXPORT_ERROR);
    assert(m.root.querySelector('.export-panel').hidden, 'no panel');
    cancelColorWork(); m.done();
  } finally { HTMLCanvasElement.prototype.toBlob = orig; }
});

// ---------------- I4: 차트 밖 as a paint target ----------------
const ptr = (type, x, y) => new PointerEvent(type, { pointerId: 9, clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 });
test('칸 칠하기 → 차트 밖 paints OUTSIDE in one update; chart shows it, knit leaves it transparent', async () => {
  const m = mount(renderColor);
  byText(m.root, '칸 칠하기').click();
  const ob = m.root.querySelector('.paint-outside');
  assert(ob, '차트 밖 paint target');
  ob.click();
  assertEqual(m.root.querySelector('.paint-outside').getAttribute('aria-pressed'), 'true');
  assert([...m.root.querySelectorAll('.paint-tap input')].every(r => !r.checked), 'no group radio checked');
  const canvas = m.root.querySelector('.chart-canvas');
  const r = canvas.getBoundingClientRect(), cell = r.width / 3;
  const u0 = m.log.updates;
  canvas.dispatchEvent(ptr('pointerdown', r.left + cell * 0.5, r.top + cell * 0.5));
  canvas.dispatchEvent(ptr('pointermove', r.left + cell * 1.5, r.top + cell * 0.5));
  canvas.dispatchEvent(ptr('pointerup', r.left + cell * 1.5, r.top + cell * 0.5));
  assertEqual(m.log.updates, u0 + 1, 'one update per stroke');
  assertEqual(m.state.project.charts[0].cells.slice(0, 3), [OUTSIDE, OUTSIDE, 2]);
  await raf(); await raf();
  const dpr = canvas.width / parseFloat(canvas.style.width);
  const cp = Array.from(canvas.getContext('2d').getImageData(Math.floor(2 * dpr), Math.floor(2 * dpr), 1, 1).data);
  assertEqual(cp[3], 255, 'chart draws the OUTSIDE cell');
  const knit = m.root.querySelector('.knit-canvas');
  const kd = knit.width / parseFloat(knit.style.width);
  const sw = parseFloat(knit.style.width) / 3; // 3 cols, one copy (무늬 반복 1번)
  const kp = knit.getContext('2d').getImageData(Math.floor(sw * 0.5 * kd), Math.floor(sw * 0.375 * kd), 1, 1).data;
  assertEqual(kp[3], 0, 'knit leaves OUTSIDE transparent');
  // back to a group: the 차트 밖 button is released
  m.root.querySelectorAll('.paint-tap input')[1].click();
  assertEqual(m.root.querySelector('.paint-outside').getAttribute('aria-pressed'), 'false');
  cancelColorWork(); m.done();
});

// ---------------- M1: [hidden] wins over display:flex ----------------
test('[hidden] beats display:flex: no tab bar for one chart, no empty paint bar', () => {
  const m = mount(renderColor);
  const tabs = m.root.querySelector('.tabs');
  assert(tabs.hidden, 'tabs hidden');
  assertEqual(getComputedStyle(tabs).display, 'none');
  const bars = [...m.root.querySelectorAll('.actions')].filter(b => b.hidden);
  assert(bars.length > 0 && bars.every(b => getComputedStyle(b).display === 'none'), 'hidden paint bar takes no space');
  cancelColorWork(); m.done();
  const m2 = mount(renderColor, { project: fixture(2) });
  assertEqual(getComputedStyle(m2.root.querySelector('.tabs')).display, 'flex', 'two charts: tabs shown');
  cancelColorWork(); m2.done();
});

// ---------------- I3 + I5: region step ----------------
function pdfSource() {
  const pal = ['#c0392b', '#2e86c1', '#27ae60', '#f1c40f', '#ffffff'];
  const { canvas } = makeChartCanvas({ cols: 24, rows: 34, pitch: 9.6, palette: pal, cells: randomCells(24, 34, 5, 7), page: { w: 600, h: 800 } });
  const pdf = { pageCount: 2, renderPage: async () => { const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height; c.getContext('2d').drawImage(canvas, 0, 0); return c; } };
  return { kind: 'pdf', pdf, pageIndex: 0 };
}
const ds = root => ({ rect: root.dataset.rect, cols: root.dataset.cols, rows: root.dataset.rows });

test('region: 이전 from the legend keeps the hand-fixed counts and rect; 차트 하나 더 starts fresh', async () => {
  releaseRegionCache();
  const source = pdfSource();
  const m = mount(renderRegion, { project: newProject('새 도안'), source });
  assert(await until(() => m.root.dataset.cols), 'rect stage');
  const fresh = ds(m.root);
  assertEqual([fresh.cols, fresh.rows], ['24', '34'], 'suggested counts');
  assert(!byText(m.root, '배색으로 돌아가기'), 'no way back to colour without charts');
  const input = m.root.querySelector('[aria-label="가로 칸 수"]');
  input.value = '23'; input.dispatchEvent(new Event('input'));
  byText(m.root, '다음').click();
  assertEqual(m.log.went.at(-1), 'legend');
  assertEqual(m.state.region.cols, 23);
  // 이전 (legend -> region)
  cancelRegionWork(); delete m.root.dataset.cols;
  renderRegion(m.root, m.app);
  assert(await until(() => m.root.dataset.cols), 'rect stage again');
  assertEqual(ds(m.root), { ...fresh, cols: '23' }, 'counts and rect restored');
  // a new chart (state.region cleared by the colour step) gets a fresh suggestion
  m.state.region = null;
  cancelRegionWork(); delete m.root.dataset.cols;
  renderRegion(m.root, m.app);
  assert(await until(() => m.root.dataset.cols), 'rect stage third time');
  assertEqual(ds(m.root), fresh, 'fresh suggestion');
  cancelRegionWork(); releaseRegionCache(); m.done();
});

test('region and legend: 배색으로 돌아가기 when the project has charts, keeping project and source', async () => {
  releaseRegionCache();
  const source = pdfSource(), project = fixture(1);
  const m = mount(renderRegion, { project, source });
  assert(await until(() => m.root.dataset.cols), 'rect stage');
  const back = byText(m.root, '배색으로 돌아가기');
  assert(back, 'button shown');
  const u0 = m.log.updates;
  back.click();
  assertEqual(m.log.went.at(-1), 'color');
  assert(m.state.project === project && m.state.source === source, 'project and source untouched');
  assertEqual(m.log.updates, u0, 'no project update');
  cancelRegionWork(); releaseRegionCache(); m.done();

  const img = new ImageData(30, 20); img.data.fill(255);
  const l = mount(renderLegend, { project, source, region: { img, rect: { x: 0, y: 0, w: 30, h: 20 }, cols: 3, rows: 2 } });
  const lb = byText(l.root, '배색으로 돌아가기');
  assert(lb, 'legend shows it too');
  lb.click();
  assertEqual(l.log.went.at(-1), 'color');
  assert(l.state.project === project && l.state.source === source && l.state.region === null, 'project/source kept, region freed');
  cancelLegendWork(); l.done();
  const l2 = mount(renderLegend, { project: newProject('새'), region: { img, rect: { x: 0, y: 0, w: 30, h: 20 }, cols: 3, rows: 2 } });
  assert(!byText(l2.root, '배색으로 돌아가기'), 'first chart: no way back to colour');
  cancelLegendWork(); l2.done();
});

// ---------------- I6: rename / delete ----------------
test('이전 프로젝트: rename inline, delete after a Korean confirm; 44px targets', () => {
  const a = { ...fixture(1), name: '봄 스웨터', updatedAt: 2 }, b = { ...fixture(1), name: '모자', updatedAt: 1 };
  const m = mount(renderOpen, { project: null, projects: [a, b] });
  const rows = () => [...m.root.querySelectorAll('.project-row')];
  assertEqual(rows().length, 2);
  for (const btn of rows()[0].querySelectorAll('button')) assert(btn.getBoundingClientRect().height >= 44, 'target ' + btn.textContent);
  assert(m.root.scrollWidth <= 375, 'fits 375px: ' + m.root.scrollWidth);
  byText(rows()[0], '이름 바꾸기').click();
  const input = rows()[0].querySelector('input');
  assertEqual(input.value, '봄 스웨터');
  input.value = '가을 스웨터';
  byText(rows()[0], '저장').click();
  assertEqual(m.state.projects.find(p => p.id === a.id).name, '가을 스웨터');
  assert(m.root.textContent.includes('가을 스웨터'), 'list redrawn');
  const row = rows().find(r => r.dataset.id === b.id);
  byText(row, '삭제').click();
  const cur = rows().find(r => r.dataset.id === b.id);
  assert(cur.textContent.includes('‘모자’ 배색을 지울까요? 되돌릴 수 없어요.'), 'confirm text');
  assertEqual(m.state.projects.length, 2, 'nothing deleted before confirming');
  byText(cur, '취소').click();
  assertEqual(m.state.projects.length, 2);
  byText(rows().find(r => r.dataset.id === b.id), '삭제').click();
  byText(rows().find(r => r.dataset.id === b.id), '지우기').click();
  assertEqual(m.state.projects.map(p => p.id), [a.id]);
  assertEqual(rows().length, 1);
  cancelOpenWork(); m.done();
});

test('app: rename and delete are saved to localStorage (delete at once)', async () => {
  const app = await import('../src/ui/app.js');
  const saved = localStorage.getItem(STORAGE_KEY);
  try {
    const a = fixture(1), b = fixture(1);
    app.state.projects = [a, b]; app.state.project = b;
    app.renameProjectById(a.id, '새 이름');
    app.flushSave();
    assertEqual(loadProjects().find(p => p.id === a.id).name, '새 이름');
    app.deleteProjectById(b.id);
    assertEqual(loadProjects().map(p => p.id), [a.id], 'deleted without waiting for the debounce');
    assertEqual(app.state.project, null, 'open project cleared');
  } finally {
    if (saved === null) localStorage.removeItem(STORAGE_KEY); else localStorage.setItem(STORAGE_KEY, saved);
    app.state.projects = []; app.state.project = null;
  }
});

// ---------------- I7: drag and drop ----------------
function dropEvent(type, files) {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(f);
  return new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true });
}
test('open step: dropping an image takes the file-picker path; hint shows while dragging; detached on leave', async () => {
  const c = document.createElement('canvas'); c.width = 40; c.height = 30;
  c.getContext('2d').fillRect(0, 0, 40, 30);
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  const file = new File([blob], '사진.png', { type: 'image/png' });
  const m = mount(renderOpen, { project: null });
  const cover = m.root.querySelector('.drop-cover');
  const over = dropEvent('dragover', [file]);
  window.dispatchEvent(over);
  assert(over.defaultPrevented, 'dragover accepted');
  assert(!cover.hidden, 'drop hint visible while dragging');
  const drop = dropEvent('drop', [file]);
  window.dispatchEvent(drop);
  assert(drop.defaultPrevented, 'browser does not navigate to the file');
  assert(cover.hidden, 'hint gone after drop');
  assert(await until(() => m.log.went.includes('region')), 'opened like the file input');
  assertEqual(m.state.source.kind, 'image');
  assertEqual(m.state.project.name, '사진');
  cancelOpenWork();
  const later = dropEvent('drop', [file]);
  window.dispatchEvent(later);
  assert(!later.defaultPrevented, 'listeners removed after leaving the open step');
  m.done();
});
