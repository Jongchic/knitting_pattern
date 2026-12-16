import { test, assert, assertEqual } from './harness.js';
import { newProject, addChart, saveProjects, loadProjects } from '../src/core/project.js';
import { classifyCells } from '../src/core/classify.js';
import { makeGroups } from '../src/ui/chart-ops.js';
import { renderColor, cancelColorWork } from '../src/ui/step-color.js';

const raf = () => new Promise(r => requestAnimationFrame(() => r()));
const memStorage = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; };

function fixture(nCharts = 1) {
  const groups = makeGroups([{ rgb: [250, 250, 250], name: '' }, { rgb: [200, 40, 40], name: '' }, { rgb: [30, 60, 200], name: '' }]);
  let p = { ...newProject('프로젝트'), groups };
  const colors = [[250, 250, 250], [200, 40, 40], [30, 60, 200], [250, 250, 250], [10, 200, 10], [200, 40, 40]];
  for (let i = 0; i < nCharts; i++) p = addChart(p, { name: '차트 ' + (i + 1), cols: 3, rows: 2, ...classifyCells(colors, groups) });
  return p;
}
function mount(project) {
  const state = { projects: [project], project, source: null, region: null };
  let updates = 0, went = null;
  const app = {
    state, showError() {}, goTo: s => { went = s; },
    update(fn) { updates++; const n = fn(state.project); state.project = n; state.projects = [n]; return n; },
  };
  const root = document.createElement('div');
  renderColor(root, app);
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
