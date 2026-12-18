// UI checks for the 2026-12-18 wave: small fixes from docs/decisions.md ('미뤄 둔 작은 문제'), 기타 칸 정리 from the
// colour step, and the 흑백 view.
import { test, assert, assertEqual } from './harness.js';
import { newProject, addChart, addGroup } from '../src/core/project.js';
import { classifyCells, OTHER } from '../src/core/classify.js';
import { makeGroups } from '../src/ui/chart-ops.js';
import { renderColor, cancelColorWork, REVIEW_LABEL, GRAY_LABEL, GRAY_EXPORT_HINT } from '../src/ui/step-color.js';
import { renderLegend, cancelLegendWork } from '../src/ui/step-legend.js';
import { applyPreset, PRESETS } from '../src/core/presets.js';
import { showNotice } from '../src/ui/app.js';
import { watchTouch } from '../src/ui/util.js';

if (!document.querySelector('link[data-app-css]')) {
  const link = document.createElement('link');
  link.rel = 'stylesheet'; link.href = '../styles.css'; link.dataset.appCss = '';
  await new Promise(r => { link.onload = link.onerror = r; document.head.append(link); });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const byText = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent.includes(t));
const shown = b => !!b && !b.closest('[hidden]');
const until = async (cond, ms = 3000) => { const t = performance.now(); while (!cond()) { if (performance.now() - t > ms) return false; await sleep(10); } return true; };

// 3x2 chart; the green cell matches no group (OTHER) unless `clean`.
function fixture({ nCharts = 1, clean = false } = {}) {
  const groups = makeGroups([{ rgb: [250, 250, 250], name: '' }, { rgb: [200, 40, 40], name: '' }, { rgb: [30, 60, 200], name: '' }]);
  let p = { ...newProject('프로젝트'), groups };
  const odd = clean ? [200, 40, 40] : [10, 200, 10];
  const colors = [[250, 250, 250], [200, 40, 40], [30, 60, 200], [250, 250, 250], odd, [200, 40, 40]];
  for (let i = 0; i < nCharts; i++) p = addChart(p, { name: '차트 ' + (i + 1), cols: 3, rows: 2, ...classifyCells(colors, groups) });
  return p;
}
function mount(render, { project = fixture(), source = null, region = null, extra = {} } = {}) {
  const state = { projects: [project], project, source, region, ...extra };
  const log = { updates: 0, went: [], error: '' };
  const app = {
    state, showError(m) { log.error = m || ''; }, goTo: s => { log.went.push(s); }, startOver() { log.went.push('open'); },
    update(fn) { log.updates++; const n = fn(state.project); state.project = n; state.projects = [n]; return n; },
  };
  const root = document.createElement('section');
  root.style.width = '375px';
  document.body.append(root);
  render(root, app);
  return { root, state, app, log, done() { root.remove(); } };
}

// ---------------- small fixes ----------------
test('notice (저장 실패 안내) can be closed', () => {
  let el = document.getElementById('notice'), made = false;
  if (!el) { el = document.createElement('div'); el.id = 'notice'; el.hidden = true; document.body.append(el); made = true; }
  showNotice('저장 안 됨');
  assert(!el.hidden && el.textContent.includes('저장 안 됨'), 'shown');
  const close = el.querySelector('button');
  assert(close, 'close button');
  close.click();
  assert(el.hidden, 'closed');
  if (made) el.remove();
});

test('저장할 이미지 panel closes once the colours change (it would show old colours)', async () => {
  const m = mount(renderColor, { project: fixture({ clean: true }) });
  const panel = m.root.querySelector('.export-panel');
  byText(m.root, '이미지로 저장').click();
  assert(await until(() => !panel.hidden), 'panel shown');
  byText(m.root, '숲').click();
  assert(panel.hidden && !panel.querySelector('img'), 'closed after a preset');
  byText(m.root, '이미지로 저장').click();
  assert(await until(() => !panel.hidden), 'shown again');
  byText(m.root, '되돌리기').click();
  assert(panel.hidden, 'closed after undo');
  cancelColorWork(); m.done();
});

const ptr = (type, x, y, pointerType) => new PointerEvent(type, { pointerId: 11, pointerType, clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 });
function stroke(canvas, pointerType) {
  const r = canvas.getBoundingClientRect(), cell = r.width / 3;
  canvas.dispatchEvent(ptr('pointerdown', r.left + cell * 0.5, r.top + cell * 0.5, pointerType));
  canvas.dispatchEvent(ptr('pointerup', r.left + cell * 0.5, r.top + cell * 0.5, pointerType));
}
test('손가락: 옮기기 stops finger painting only; a mouse still paints', () => {
  const m = mount(renderColor, { project: fixture({ clean: true }) });
  byText(m.root, '칸 칠하기').click();
  m.root.querySelectorAll('.paint-tap input')[2].click();
  byText(m.root, '손가락: 칠하기').click();
  assert(byText(m.root, '손가락: 옮기기'), 'move mode');
  const canvas = m.root.querySelector('.chart-canvas');
  stroke(canvas, 'touch');
  assertEqual(m.state.project.charts[0].cells[0], 0, 'a finger scrolls, no paint');
  stroke(canvas, 'mouse');
  assertEqual(m.state.project.charts[0].cells[0], 2, 'the mouse paints');
  cancelColorWork(); m.done();
});

test('저장할 이미지 panel also closes on a chart tab change (it showed the other chart)', async () => {
  const m = mount(renderColor, { project: fixture({ nCharts: 2, clean: true }) });
  const panel = m.root.querySelector('.export-panel');
  byText(m.root, '이미지로 저장').click();
  assert(await until(() => !panel.hidden), 'panel shown');
  [...m.root.querySelectorAll('.tab')].find(t => t.getAttribute('aria-selected') === 'false').click();
  assert(panel.hidden, 'closed after switching charts');
  cancelColorWork(); m.done();
});

test('open step page order: watchTouch notes a tap or a scroll until stopped', () => {
  const grid = document.createElement('div');
  const w = watchTouch([[grid, 'pointerdown'], [grid, 'scroll']]);
  assert(!w.touched, 'untouched at first (then chart pages move to the front once)');
  grid.dispatchEvent(new Event('scroll'));
  assert(w.touched, 'a scroll counts (the order is then left alone)');
  const w2 = watchTouch([[grid, 'pointerdown']]);
  grid.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  assert(w2.touched, 'a tap counts');
  const w3 = watchTouch([[grid, 'pointerdown']]);
  w3.stop();
  grid.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  assert(!w3.touched, 'nothing counts after stop');
  w.stop(); w2.stop();
});

test('quick colours (빠른 배색) update the modified time', async () => {
  const p = { ...fixture(), updatedAt: 1 };
  assert(applyPreset(p, PRESETS[1]).updatedAt > 1, 'touched');
});

test('index.html names an icon, so the browser does not ask for /favicon.ico', async () => {
  const html = await (await fetch('../index.html')).text();
  assert(/<link rel="icon"/.test(html), 'icon link');
});

// ---------------- groups with no cells ----------------
test('a group with no cells in any chart is shown faded; one used by another chart is not', () => {
  let p = fixture({ nCharts: 2, clean: true });
  p = addGroup(p, '#e0a030');                         // new group: no cells anywhere
  const c2 = p.charts[1];
  p = { ...p, charts: [p.charts[0], { ...c2, cells: c2.cells.map((v, i) => (i === 0 ? 3 : v)) }] }; // ...now one in chart 2
  p = addGroup(p, '#4a8f6a');                         // and another, empty
  const m = mount(renderColor, { project: p });
  const rows = [...m.root.querySelectorAll('.group-row')];
  assertEqual(rows.map(r => r.classList.contains('empty')), [false, false, false, false, true]);
  assert(rows[4].querySelector('.gcount').textContent.includes('0칸'), 'still listed with its count');
  assert(!rows[4].querySelector('.color-input').disabled, 'colour can still be picked');
  cancelColorWork(); m.done();
});

// ---------------- 기타 칸 정리 from the colour step ----------------
test('colour step: 기타 칸 정리 shows only when the shown chart has unmatched cells', () => {
  const m = mount(renderColor, { project: fixture({ clean: true }) });
  assert(!shown(byText(m.root, REVIEW_LABEL)), 'no button without unmatched cells');
  cancelColorWork(); m.done();
  const m2 = mount(renderColor);
  const b = byText(m2.root, REVIEW_LABEL);
  assert(shown(b) && b.textContent.includes('1칸'), 'button with the count');
  b.click();
  assertEqual(m2.log.went, ['legend']);
  assertEqual(m2.state.reviewChartId, m2.state.project.charts[0].id);
  cancelColorWork(); m2.done();
});

test('legend step opened for 기타 칸 정리: review only (no region, no 범례 다시 지정), back to colour', () => {
  const p = fixture();
  const m = mount(renderLegend, { project: p, extra: { reviewChartId: p.charts[0].id } });
  assertEqual(m.log.went, [], 'not sent away for lack of a region');
  assertEqual(m.root.dataset.other, '1');
  assert(!byText(m.root, '범례 다시 지정'), 'no legend redo without the page');
  assert(m.state.reviewChartId == null, 'request used up');
  const canvas = m.root.querySelector('.chart-canvas');
  const r = canvas.getBoundingClientRect(), cell = r.width / 3;
  canvas.dispatchEvent(new MouseEvent('click', { clientX: r.left + cell * 1.5, clientY: r.top + cell * 1.5, bubbles: true }));
  byText(m.root, '에 넣기').click();
  assertEqual(m.state.project.charts[0].cells.includes(OTHER), false, 'resolved');
  assertEqual(m.root.dataset.other, '0');
  byText(m.root, '배색으로').click();
  assertEqual(m.log.went, ['color']);
  cancelLegendWork(); m.done();
});

test('review zoom: + and − change the cell size; taps still hit the right cell', () => {
  const p = fixture();
  const m = mount(renderLegend, { project: p, extra: { reviewChartId: p.charts[0].id } });
  const canvas = m.root.querySelector('.chart-canvas');
  const w0 = parseFloat(canvas.style.width);
  m.root.querySelector('[aria-label="차트 확대"]').click();
  const w1 = parseFloat(m.root.querySelector('.chart-canvas').style.width);
  assert(w1 > w0, `zoomed in ${w0} -> ${w1}`);
  m.root.querySelector('[aria-label="차트 축소"]').click();
  m.root.querySelector('[aria-label="차트 축소"]').click();
  const w2 = parseFloat(m.root.querySelector('.chart-canvas').style.width);
  assert(w2 < w1, `zoomed out ${w1} -> ${w2}`);
  const c = m.root.querySelector('.chart-canvas'), r = c.getBoundingClientRect(), cell = r.width / 3;
  c.dispatchEvent(new MouseEvent('click', { clientX: r.left + cell * 1.5, clientY: r.top + cell * 1.5, bubbles: true }));
  assert(m.root.querySelector('.review-actions').textContent.includes('1칸'), 'the unmatched cell is selected');
  cancelLegendWork(); m.done();
});

test('coming back from 기타 칸 정리 with changes drops the colour undo history (like 차트 하나 더)', () => {
  const m = mount(renderColor);
  byText(m.root, '숲').click();
  assert(!byText(m.root, '되돌리기').disabled, 'one step to undo');
  byText(m.root, REVIEW_LABEL).click();
  cancelColorWork();
  // what the review did: the unmatched cell went into a group
  m.app.update(p => ({ ...p, charts: p.charts.map(c => ({ ...c, cells: c.cells.map(v => (v === OTHER ? 0 : v)) })) }));
  m.root.replaceChildren();
  renderColor(m.root, m.app);
  assert(byText(m.root, '되돌리기').disabled, 'history dropped');
  assert(!shown(byText(m.root, REVIEW_LABEL)), 'nothing left to sort');
  cancelColorWork(); m.done();
});

// ---------------- 흑백 대비 보기 ----------------
test('흑백으로 보기: chart and knit go grey, swatches stay in colour, the project is not touched', () => {
  const m = mount(renderColor, { project: fixture({ clean: true }) });
  const before = m.state.project, u0 = m.log.updates;
  const b = byText(m.root, GRAY_LABEL);
  assertEqual(b.getAttribute('aria-pressed'), 'false');
  b.click();
  assertEqual(byText(m.root, GRAY_LABEL).getAttribute('aria-pressed'), 'true');
  const f = el => getComputedStyle(el).filter;
  assert(f(m.root.querySelector('.chart-canvas')).includes('grayscale'), 'chart grey');
  assert(f(m.root.querySelector('.knit-canvas')).includes('grayscale'), 'knit grey');
  assert(!f(m.root.querySelector('.color-input')).includes('grayscale'), 'swatch in colour');
  assertEqual(m.log.updates, u0, 'no project update');
  assert(m.state.project === before, 'project untouched');
  assert(byText(m.root, '되돌리기').disabled, 'not an undo step');
  byText(m.root, GRAY_LABEL).click();
  assert(!f(m.root.querySelector('.chart-canvas')).includes('grayscale'), 'back to colour');
  cancelColorWork(); m.done();
});

test('흑백 보기 while saving an image: the saved image is in colour and says so', async () => {
  const m = mount(renderColor, { project: fixture({ clean: true }) });
  byText(m.root, GRAY_LABEL).click();
  byText(m.root, '이미지로 저장').click();
  const panel = m.root.querySelector('.export-panel');
  assert(await until(() => !panel.hidden), 'panel shown');
  assert(panel.textContent.includes(GRAY_EXPORT_HINT), 'colour note');
  assert(!getComputedStyle(panel.querySelector('img')).filter.includes('grayscale'), 'image shown in colour');
  cancelColorWork(); m.done();
});

test('index.html shows a reload notice instead of a blank page when the app modules fail to load', async () => {
  const html = await (await fetch('../index.html')).text();
  const code = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  assert(code.includes("import('./src/ui/app.js')"), 'loads the app with a catchable import()');
  const box = document.createElement('div'); box.id = 'error'; box.hidden = true;
  const prev = document.getElementById('error'); if (prev) prev.id = 'error-saved';
  document.body.append(box);
  const origErr = console.error; console.error = () => {};
  try {
    // same code, pointed at a module that cannot load
    new Function(code.replace("'./src/ui/app.js'", "'./no-such-module-for-test.js'"))();
    for (let i = 0; i < 100 && box.hidden; i++) await new Promise(r => setTimeout(r, 20));
    assert(!box.hidden, 'notice shown');
    assert(box.textContent.includes('새로고침'), box.textContent);
  } finally {
    console.error = origErr; box.remove(); if (prev) prev.id = 'error';
  }
});
