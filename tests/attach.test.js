// 차트 더하기 mode: adding a chart to a reopened project (no pattern file in memory) by re-picking the file.
import { test, assert, assertEqual } from './harness.js';
import { newProject, addChart } from '../src/core/project.js';
import { classifyCells } from '../src/core/classify.js';
import { makeGroups } from '../src/ui/chart-ops.js';
import { attachTarget, projectForPick, attachNotice } from '../src/ui/attach.js';
import { renderColor, cancelColorWork } from '../src/ui/step-color.js';
import { renderLegend, cancelLegendWork } from '../src/ui/step-legend.js';
import { renderOpen, cancelOpenWork } from '../src/ui/step-open.js';

if (!document.querySelector('link[data-app-css]')) {
  const link = document.createElement('link');
  link.rel = 'stylesheet'; link.href = '../styles.css'; link.dataset.appCss = '';
  await new Promise(r => { link.onload = link.onerror = r; document.head.append(link); });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (cond, ms = 3000) => { const t = performance.now(); while (!cond()) { if (performance.now() - t > ms) return false; await sleep(10); } return true; };
const byText = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent.includes(t));

function fixture(name = '봄 스웨터') {
  const groups = makeGroups([{ rgb: [250, 250, 250], name: '' }, { rgb: [200, 40, 40], name: '' }, { rgb: [30, 60, 200], name: '' }]);
  const colors = [[250, 250, 250], [200, 40, 40], [30, 60, 200], [250, 250, 250], [200, 40, 40], [200, 40, 40]];
  return addChart({ ...newProject(name), groups }, { name: '차트 1', cols: 3, rows: 2, ...classifyCells(colors, groups) });
}
function mount(render, { project = null, projects, source = null, region = null, attachTo = null } = {}) {
  const state = { projects: projects || (project ? [project] : []), project, source, region, attachTo };
  const log = { updates: 0, went: [], startOver: 0 };
  const app = {
    state, showError() {}, goTo: s => { log.went.push(s); },
    startOver() { log.startOver++; state.attachTo = null; log.went.push('open'); },
    update(fn) { log.updates++; const n = fn(state.project); state.project = n; const i = state.projects.findIndex(p => p.id === n.id); if (i >= 0) state.projects[i] = n; else state.projects.unshift(n); return n; },
    renameProject() {}, deleteProject() {},
  };
  const root = document.createElement('section');
  root.style.width = '375px';
  document.body.append(root);
  render(root, app);
  return { root, state, app, log, done() { root.remove(); } };
}
async function imageFile(name = '사진.png') {
  const c = document.createElement('canvas'); c.width = 40; c.height = 30;
  c.getContext('2d').fillRect(0, 0, 40, 30);
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  return new File([blob], name, { type: 'image/png' });
}
function pick(root, file) {
  const input = root.querySelector('input[type=file]');
  const dt = new DataTransfer(); dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change'));
}

// ---------------- pure helpers ----------------
test('attach: target only while the mode is on and the project still exists with charts', () => {
  const p = fixture(), empty = newProject('빈');
  assertEqual(attachTarget({ projects: [p], attachTo: null }), null, 'mode off');
  assertEqual(attachTarget({ projects: [p], attachTo: 'gone' }), null, 'deleted target');
  assertEqual(attachTarget({ projects: [p, empty], attachTo: empty.id }), null, 'target without charts');
  assert(attachTarget({ projects: [p], attachTo: p.id }) === p, 'live target');
});

test('attach: a picked file joins the target, otherwise makes a new project', () => {
  const p = fixture();
  const a = projectForPick({ projects: [p], attachTo: p.id }, '다른 파일');
  assert(a.project === p && !a.isNew, 'attached to the target');
  const b = projectForPick({ projects: [p], attachTo: null }, '새 도안');
  assert(b.isNew && b.project.id !== p.id && b.project.name === '새 도안' && b.project.charts.length === 0, 'new project');
  const c = projectForPick({ projects: [], attachTo: p.id }, '새 도안');
  assert(c.isNew, 'stale attachTo never re-used');
  assertEqual(attachNotice('봄 스웨터'), '‘봄 스웨터’에 차트를 더할 도안 파일을 골라 주세요');
});

// ---------------- colour step ----------------
test('color step: 차트 하나 더 shows without a file and turns on 차트 더하기 mode', () => {
  const p = fixture();
  const m = mount(renderColor, { project: p, attachTo: 'stale' });
  assertEqual(m.state.attachTo, null, 'arriving at colour ends the mode');
  const more = byText(m.root, '차트 하나 더');
  assert(more, 'button shown for a reopened project');
  assert(!m.root.querySelector('.page-select'), 'no page select without a file');
  more.click();
  assertEqual(m.state.attachTo, p.id);
  assertEqual(m.log.went.at(-1), 'open');
  cancelColorWork(); m.done();
});

test('color step: with the file still open, 차트 하나 더 goes straight to the region (no mode)', () => {
  const p = fixture();
  const source = { kind: 'image', canvas: document.createElement('canvas') };
  const m = mount(renderColor, { project: p, source });
  byText(m.root, '차트 하나 더').click();
  assertEqual(m.log.went.at(-1), 'region');
  assertEqual(m.state.attachTo, null);
  assert(m.state.source === source, 'source kept');
  cancelColorWork(); m.done();
});

test('color step: 처음으로 ends 차트 더하기 mode', () => {
  const m = mount(renderColor, { project: fixture() });
  m.state.attachTo = m.state.project.id;
  byText(m.root, '처음으로').click();
  assertEqual(m.log.startOver, 1);
  assertEqual(m.state.attachTo, null);
  cancelColorWork(); m.done();
});

// ---------------- open step ----------------
test('open step in 차트 더하기 mode: notice, no project list, 배색으로 돌아가기 leaves the project unchanged', () => {
  const p = fixture(), other = fixture('모자');
  const m = mount(renderOpen, { projects: [p, other], attachTo: p.id });
  assert(m.state.project === p, 'target becomes the open project');
  assert(m.root.textContent.includes('‘봄 스웨터’에 차트를 더할 도안 파일을 골라 주세요'), 'notice');
  assert(!m.root.querySelector('.projects'), 'no 이전 프로젝트 list');
  assert(byText(m.root, '도안 열기') && byText(m.root, '사진 찍기'), 'open buttons kept');
  const back = byText(m.root, '배색으로 돌아가기');
  assert(back, 'way back');
  assert(back.getBoundingClientRect().height >= 44, '44px target');
  assert(m.root.scrollWidth <= 375, 'fits 375px: ' + m.root.scrollWidth);
  back.click();
  assertEqual(m.log.went.at(-1), 'color');
  assertEqual(m.state.attachTo, null);
  assert(m.state.project === p && m.state.projects.length === 2 && m.log.updates === 0, 'project unchanged');
  cancelOpenWork(); m.done();
});

test('open step in 차트 더하기 mode: a long unbroken project name wraps within 375px', () => {
  const long = 'Fair_Isle_Yoke_Sweater_Pattern_v2_final_print_version_2026';
  const p = fixture(long);
  const m = mount(renderOpen, { projects: [p], attachTo: p.id });
  const h = m.root.querySelector('.attach-notice');
  assert(h.textContent.includes(long), 'name in notice');
  assert(h.scrollWidth <= h.clientWidth, `notice wraps: ${h.scrollWidth} > ${h.clientWidth}`);
  assert(m.root.scrollWidth <= 375, 'root fits 375px: ' + m.root.scrollWidth);
  assert(document.documentElement.scrollWidth <= Math.max(375, innerWidth), 'document not widened: ' + document.documentElement.scrollWidth);
  cancelOpenWork(); m.done();
});

test('open step in 차트 더하기 mode: a picked image keeps the target project (no new project)', async () => {
  const p = fixture();
  const m = mount(renderOpen, { projects: [p], attachTo: p.id });
  pick(m.root, await imageFile('다른 이름.png'));
  assert(await until(() => m.log.went.includes('region')), 'went to region');
  assert(m.state.project === p, 'same project');
  assertEqual(m.state.projects.length, 1, 'nothing created');
  assertEqual(m.log.updates, 0);
  assertEqual(m.state.source.kind, 'image');
  assertEqual(m.state.attachTo, p.id, 'mode stays on until the chart is added');
  cancelOpenWork(); m.done();
});

test('open step: a stale attach target falls back to a normal open that makes a new project', async () => {
  const p = fixture();
  const m = mount(renderOpen, { projects: [p], attachTo: 'deleted' });
  assertEqual(m.state.attachTo, null, 'mode dropped');
  assert(m.root.querySelector('.projects li'), 'project list shown');
  assert(!byText(m.root, '배색으로 돌아가기'), 'no way back to colour');
  pick(m.root, await imageFile('새 도안.png'));
  assert(await until(() => m.log.went.includes('region')), 'went to region');
  assert(m.state.project.id !== p.id && m.state.project.name === '새 도안', 'new project');
  assertEqual(m.state.projects.length, 2);
  cancelOpenWork(); m.done();
});

// ---------------- legend step ----------------
test('legend in 차트 더하기 mode: 기존 그룹 사용 by default; the chart is appended and the mode ends', () => {
  const p = fixture();
  const img = new ImageData(30, 20); img.data.fill(255);
  const source = { kind: 'image', canvas: document.createElement('canvas') };
  const m = mount(renderLegend, { project: p, projects: [p], source, attachTo: p.id,
    region: { img, rect: { x: 0, y: 0, w: 30, h: 20 }, cols: 3, rows: 2 } });
  const existing = byText(m.root, '기존 그룹 사용');
  assert(existing && existing.getAttribute('aria-pressed') === 'true', 'existing groups preselected');
  byText(m.root, '분석하기').click();
  assertEqual(m.state.attachTo, null, 'mode over');
  assertEqual(m.state.projects.length, 1, 'no new project');
  assertEqual(m.state.project.id, p.id);
  assertEqual(m.state.project.charts.length, 2, 'chart appended');
  assertEqual(m.state.project.groups.length, 3, 'groups shared');
  assertEqual(m.log.went.at(-1), 'color');
  cancelLegendWork(); m.done();
});

// ---------------- app ----------------
test('app: startOver ends 차트 더하기 mode', async () => {
  const app = await import('../src/ui/app.js');
  const ids = ['error', 'step-open', 'step-region', 'step-legend', 'step-color'];
  const made = ids.filter(id => !document.getElementById(id)).map(id => { const e = document.createElement('section'); e.id = id; e.hidden = true; document.body.append(e); return e; });
  try {
    app.state.projects = [fixture()]; app.state.attachTo = app.state.projects[0].id;
    app.startOver();
    assertEqual(app.state.attachTo, null);
    assert(!document.getElementById('step-open').hidden, 'open step shown');
  } finally {
    cancelOpenWork();
    for (const e of made) e.remove();
    app.state.projects = []; app.state.project = null; app.state.attachTo = null;
  }
});
