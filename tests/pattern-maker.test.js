// Making a pattern by hand: the 새 도안 만들기 / 빈 차트 더하기 forms on the open step, and the fill and resize tools of
// the colour step.
import { test, assert, assertEqual } from './harness.js';
import { newProject, addChart } from '../src/core/project.js';
import { OTHER, OUTSIDE } from '../src/core/classify.js';
import { newMadeProject } from '../src/core/draw-ops.js';
import { makeGroups, maxKnitRepeat } from '../src/ui/chart-ops.js';
import { renderOpen, cancelOpenWork } from '../src/ui/step-open.js';
import { SIZE_ERROR, NEW_PATTERN_LABEL, BLANK_CHART_LABEL, NEW_PATTERN_NAME } from '../src/ui/pattern-form.js';
import { renderColor, cancelColorWork, TOOL_BRUSH, TOOL_FILL, RESIZE_LABEL, UNDO_LABEL } from '../src/ui/step-color.js';

if (!document.querySelector('link[data-app-css]')) {
  const link = document.createElement('link');
  link.rel = 'stylesheet'; link.href = '../styles.css'; link.dataset.appCss = '';
  await new Promise(r => { link.onload = link.onerror = r; document.head.append(link); });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const raf = () => new Promise(r => requestAnimationFrame(() => r()));
const until = async (cond, ms = 3000) => { const t = performance.now(); while (!cond()) { if (performance.now() - t > ms) return false; await sleep(10); } return true; };
const byText = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent.includes(t));
const exact = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent === t);
const shown = b => !!b && !b.closest('[hidden]');

function mount(render, { project = null, extra = {} } = {}) {
  const state = { projects: project ? [project] : [], project, source: null, region: null, attachTo: null, startPaint: false, ...extra };
  const log = { updates: 0, went: [], error: '' };
  const app = {
    state, showError(m) { log.error = m || ''; }, goTo: s => { log.went.push(s); }, startOver() { log.went.push('open'); },
    update(fn) {
      log.updates++;
      const n = fn(state.project); state.project = n;
      const i = state.projects.findIndex(p => p.id === n.id);
      if (i >= 0) state.projects[i] = n; else state.projects.unshift(n);
      return n;
    },
    renameProject() {}, deleteProject() {},
  };
  const root = document.createElement('section');
  root.style.width = '375px';
  document.body.append(root);
  render(root, app);
  return { root, state, log, done() { cancelOpenWork(); cancelColorWork(); root.remove(); } };
}
async function withDpr(dpr, fn) {
  const own = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true, writable: true });
  try { return await fn(); } finally {
    if (own) Object.defineProperty(window, 'devicePixelRatio', own); else delete window.devicePixelRatio;
  }
}

// ---------------- open step ----------------
function submitForm(root, { name, cols, rows }) {
  const form = root.querySelector('.pattern-form');
  const [n, c, r] = form.querySelectorAll('input');
  if (name !== undefined) n.value = name;
  c.value = cols; r.value = rows;
  form.querySelector('button[type=submit]').click();
}

test('maker: 새 도안 만들기 makes a 2-group project with one blank chart and opens colour in paint mode', () => {
  const unsaved = newProject('빈 작업');
  const m = mount(renderOpen, { project: unsaved });
  assert(!m.root.querySelector('.pattern-form'), 'form closed at first');
  byText(m.root, NEW_PATTERN_LABEL).click();
  const inputs = [...m.root.querySelectorAll('.pattern-form input')];
  assertEqual(inputs.map(i => i.value), [NEW_PATTERN_NAME, '40', '40'], 'defaults');
  assertEqual(inputs.slice(1).map(i => i.inputMode), ['numeric', 'numeric']);
  submitForm(m.root, { name: '  ', cols: '12', rows: '8' });
  const p = m.state.project;
  assertEqual(p.name, NEW_PATTERN_NAME, 'a blank name falls back');
  assertEqual([p.groups.length, p.charts.length, p.charts[0].cols, p.charts[0].rows], [2, 1, 12, 8]);
  assertEqual(m.state.projects.map(q => q.id), [p.id], 'empty unsaved project dropped');
  assertEqual([m.state.source, m.state.attachTo, m.state.startPaint], [null, null, true]);
  assertEqual(m.log.went, ['color']);
  m.done();
});

test('maker: the form closes on a second press and on 취소', () => {
  const m = mount(renderOpen);
  const b = byText(m.root, NEW_PATTERN_LABEL);
  b.click(); assertEqual(b.getAttribute('aria-expanded'), 'true');
  b.click(); assert(!m.root.querySelector('.pattern-form'), 'closed by the button');
  b.click(); exact(m.root, '취소').click();
  assert(!m.root.querySelector('.pattern-form'), 'closed by 취소');
  assertEqual(b.getAttribute('aria-expanded'), 'false');
  m.done();
});

test('maker: 새 도안 만들기 lets go of a PDF that was open on the screen', () => {
  const m = mount(renderOpen);
  let destroyed = 0;
  // after mount: rendering the open step releases the source by itself
  m.state.source = { kind: 'pdf', pdf: { pageCount: 1, destroy() { destroyed++; } }, pageIndex: null };
  byText(m.root, NEW_PATTERN_LABEL).click();
  submitForm(m.root, { cols: '12', rows: '8' });
  assertEqual([m.state.source, destroyed], [null, 1]);
  m.done();
});

test('maker: a size outside 2-200 makes nothing and says why', () => {
  const m = mount(renderOpen);
  byText(m.root, NEW_PATTERN_LABEL).click();
  const err = m.root.querySelector('.pattern-form [role=alert]');
  assert(err.hidden, 'no message at first');
  for (const bad of ['', '3.5', '1', '201', 'abc']) {
    for (const size of [{ cols: bad, rows: '8' }, { cols: '8', rows: bad }]) {
      err.hidden = true;
      submitForm(m.root, size);
      assert(!err.hidden && err.textContent === SIZE_ERROR, 'message for ' + JSON.stringify(size));
    }
  }
  assertEqual([m.log.went.length, m.log.updates, m.state.startPaint], [0, 0, false]);
  m.done();
});

test('maker: 빈 차트 더하기 adds a blank chart to the project and keeps its groups', () => {
  const p = newMadeProject('스웨터', 4, 4);
  const m = mount(renderOpen, { project: p, extra: { attachTo: p.id } });
  assert(!byText(m.root, NEW_PATTERN_LABEL), 'no new pattern in 차트 더하기 mode');
  byText(m.root, BLANK_CHART_LABEL).click();
  assertEqual(m.root.querySelector('.pattern-form input').value, '차트 2');
  submitForm(m.root, { cols: '5', rows: '5' });
  const q = m.state.project;
  assertEqual([q.id, q.charts.length, q.charts[1].name, q.charts[1].cells.length], [p.id, 2, '차트 2', 25]);
  assertEqual(q.activeChartId, q.charts[1].id);
  assert(q.groups === p.groups, 'groups untouched');
  assertEqual([m.state.attachTo, m.state.startPaint, m.log.went], [null, true, ['color']]);
  m.done();
});

test('maker: 빈 차트 더하기 lets go of a PDF that was opened in 차트 더하기 mode', () => {
  const p = newMadeProject('스웨터', 4, 4);
  const m = mount(renderOpen, { project: p, extra: { attachTo: p.id } });
  let destroyed = 0;
  m.state.source = { kind: 'pdf', pdf: { pageCount: 1, destroy() { destroyed++; } }, pageIndex: null };
  byText(m.root, BLANK_CHART_LABEL).click();
  submitForm(m.root, { cols: '5', rows: '5' });
  assertEqual([m.state.source, destroyed, m.state.project.charts.length], [null, 1, 2]);
  m.done();
});

// ---------------- colour step ----------------
const ptr = (type, x, y) => new PointerEvent(type, { pointerId: 13, pointerType: 'mouse', clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 });
const cellSize = m => parseFloat(m.root.querySelector('.chart-canvas').style.width) / m.chart().cols;
function press(m, c, r, types = ['pointerdown', 'pointerup']) {
  const canvas = m.root.querySelector('.chart-canvas'), box = canvas.getBoundingClientRect(), cell = cellSize(m);
  for (const t of types) canvas.dispatchEvent(ptr(t, box.left + cell * (c + 0.5), box.top + cell * (r + 0.5)));
}
function mountColor(project, extra = { startPaint: true }) {
  const m = mount(renderColor, { project, extra });
  m.chart = () => m.state.project.charts.find(c => c.id === m.state.project.activeChartId);
  m.sizeText = () => m.root.querySelector('.resize-size').textContent;
  m.resize = (edge, n, action) => {
    if (!shown(m.root.querySelector('.resize-panel'))) byText(m.root, RESIZE_LABEL).click();
    exact(m.root, edge).click();
    const input = m.root.querySelector('.resize-count');
    input.value = n; input.dispatchEvent(new Event('input', { bubbles: true }));
    exact(m.root, action).click();
  };
  m.message = () => { const p = m.root.querySelector('.resize-ask'); return p.hidden ? '' : p.textContent; };
  m.undo = () => byText(m.root, UNDO_LABEL).click();
  return m;
}
async function savesImage(m) {
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {};
  try {
    byText(m.root, '이미지로 저장').click();
    // exportImage turns a throw into an error message, so look at both
    return await until(() => !m.root.querySelector('.export-panel').hidden || m.log.error) && m.log.error === '';
  } finally { HTMLAnchorElement.prototype.click = click; }
}

test('maker: colour opens in paint mode once, on 무늬색', () => {
  const m = mountColor(newMadeProject('a', 6, 6));
  assertEqual(byText(m.root, '칸 칠하기').getAttribute('aria-pressed'), 'true');
  assertEqual(m.state.startPaint, false, 'used up');
  assertEqual([...m.root.querySelectorAll('.paint-tap input')].map(r => r.checked), [false, true]);
  assertEqual(exact(m.root, TOOL_BRUSH).getAttribute('aria-pressed'), 'true', 'brush by default');
  m.done();
  const m2 = mountColor(newMadeProject('b', 6, 6), {});
  assertEqual(byText(m2.root, '칸 칠하기').getAttribute('aria-pressed'), 'false', 'view mode without startPaint');
  m2.done();
});

test('maker: 채우기 fills the connected cells in one update and one undo step', () => {
  const m = mountColor(newMadeProject('a', 6, 6));
  exact(m.root, TOOL_FILL).click();
  assertEqual(exact(m.root, TOOL_FILL).getAttribute('aria-pressed'), 'true');
  press(m, 2, 3);
  assertEqual(m.chart().cells, new Array(36).fill(1));
  assertEqual(m.log.updates, 1);
  press(m, 2, 3);
  assertEqual(m.log.updates, 1, 'filling with the same group does nothing');
  m.undo();
  assertEqual(m.chart().cells, new Array(36).fill(0));
  assert(byText(m.root, UNDO_LABEL).disabled, 'it was one step');
  m.done();
});

test('maker: a chart that is all 차트 밖 (by filling, then by removing cells) still knits and saves', async () => {
  const start = newMadeProject('a', 6, 6);
  // one background column left at the right: removing it leaves only 차트 밖
  const cells = start.charts[0].cells.map((_, i) => (i % 6 === 5 ? 0 : OUTSIDE));
  const almost = { ...start, charts: [{ ...start.charts[0], cells }] };
  const cases = [
    [start, m => { byText(m.root, '차트 밖').click(); exact(m.root, TOOL_FILL).click(); press(m, 0, 0); }, 36],
    [almost, m => m.resize('오른쪽', '1', '빼기'), 30],
  ];
  for (const [project, act, n] of cases) {
    const m = mountColor(project);
    const knit = m.root.querySelector('.knit-canvas');
    knit.width = 1;
    act(m);
    assertEqual(m.chart().cells, new Array(n).fill(OUTSIDE));
    await raf(); await raf();
    assert(knit.width > 1, 'knit drawn');
    assert(await savesImage(m), 'image saved: ' + m.log.error);
    m.done();
  }
});

test('maker: 크기 바꾸기 on 6x6: two columns at the right, and back', () => {
  const m = mountColor(newMadeProject('a', 6, 6));
  m.resize('오른쪽', '2', '더하기');
  assertEqual([m.chart().cols, m.chart().cells.length, m.sizeText()], [8, 48, '8코 × 6단']);
  m.undo();
  assertEqual([m.chart().cols, m.chart().cells.length, m.sizeText()], [6, 36, '6코 × 6단']);
  m.done();
});

test('maker: 크기 바꾸기 adds columns; undo brings the size, the text and the cell size back', () => {
  const m = mountColor(newMadeProject('a', 20, 6));
  const before = cellSize(m);
  const toggle = byText(m.root, RESIZE_LABEL);
  assertEqual(toggle.getAttribute('aria-expanded'), 'false');
  m.resize('오른쪽', '10', '더하기');
  assertEqual(toggle.getAttribute('aria-expanded'), 'true');
  assertEqual([m.chart().cols, m.chart().rows, m.chart().cells.length], [30, 6, 180]);
  assertEqual(m.sizeText(), '30코 × 6단');
  assert(cellSize(m) < before, 'refitted to the new width');
  m.undo();
  assertEqual([m.chart().cols, m.chart().rows, m.chart().cells.length], [20, 6, 120]);
  assertEqual(m.sizeText(), '20코 × 6단');
  assertEqual(cellSize(m), before, 'refitted on undo');
  m.done();
});

test('maker: zoom limit and 무늬 반복 choices follow a resize and its undo', () => withDpr(3, async () => {
  assertEqual([maxKnitRepeat(200, 100, 3), maxKnitRepeat(200, 120, 3)], [3, 2], 'the two sizes differ');
  const m = mountColor(newMadeProject('a', 200, 100));
  const off = () => [m.root.querySelector('[data-repeat="3"]').disabled, m.root.querySelector('[aria-label="차트 확대"]').disabled];
  assertEqual(off(), [false, false]);
  m.resize('아래', '20', '더하기');
  assertEqual(off(), [true, true], 'bigger');
  m.undo();
  assertEqual(off(), [false, false], 'undone');
  m.done();
}));

test('maker: 기타 칸 keep their colour when cells are added or removed at the left and top', () => {
  const groups = makeGroups([{ rgb: [250, 250, 250], name: '' }]);
  const cells = new Array(16).fill(0); cells[10] = OTHER; // column 2, row 2
  const m = mountColor(addChart({ ...newProject('a'), groups }, { name: '차트 1', cols: 4, rows: 4, cells, otherColors: { 10: [1, 2, 3] } }), {});
  const other = () => { const c = m.chart(), i = c.cells.indexOf(OTHER); return [i % c.cols, Math.floor(i / c.cols), c.otherColors]; };
  m.resize('왼쪽', '1', '더하기');
  assertEqual(other(), [3, 2, { 13: [1, 2, 3] }]);
  m.resize('위', '2', '빼기');
  assertEqual(other(), [3, 0, { 3: [1, 2, 3] }]);
  m.undo(); m.undo();
  assertEqual(other(), [2, 2, { 10: [1, 2, 3] }], 'undo restores the keys');
  m.done();
});

test('maker: removing painted cells asks first; anything that changes the question cancels it', () => {
  let p = newMadeProject('a', 6, 6);
  p = addChart(p, { ...p.charts[0], name: '차트 2' });
  p = { ...p, activeChartId: p.charts[0].id };
  const m = mountColor(p);
  press(m, 5, 2);
  m.resize('오른쪽', '1', '빼기');
  assertEqual(m.chart().cols, 6, 'not yet');
  assert(m.message().includes('무늬가 있는 칸이 함께 지워져요'), 'asks');
  exact(m.root, '취소').click();
  assertEqual([m.chart().cols, m.message()], [6, '']);
  m.resize('오른쪽', '1', '빼기');
  exact(m.root, '왼쪽').click();
  assertEqual(m.message(), '', 'another edge');
  m.resize('오른쪽', '1', '빼기');
  m.root.querySelectorAll('.tab')[1].click();
  assertEqual(m.message(), '', 'another chart');
  m.root.querySelectorAll('.tab')[0].click();
  m.resize('오른쪽', '1', '빼기');
  exact(m.root, '지우기').click();
  assertEqual([m.chart().cols, m.sizeText(), m.message()], [5, '5코 × 6단', '']);
  m.root.querySelectorAll('.tab')[1].click();
  assertEqual(m.sizeText(), '6코 × 6단', 'size of the shown chart');
  m.done();
});

test('maker: a resize past the limits, or by a bad number, changes nothing', () => {
  const m = mountColor(newMadeProject('a', 6, 6));
  press(m, 0, 0);
  const u = m.log.updates;
  m.resize('오른쪽', '500', '더하기');
  assert(m.message().includes('2~200칸'), 'limit message');
  m.resize('오른쪽', '5', '빼기'); // would also lose the painted cell: the limit comes first
  assert(m.message().includes('2~200칸') && !exact(m.root, '지우기'), 'no question for an impossible size');
  for (const bad of ['', '0', '1.5', '-1', 'abc']) {
    m.resize('오른쪽', bad, '더하기');
    assert(m.message() !== '', 'message for ' + JSON.stringify(bad));
  }
  assertEqual([m.chart().cols, m.log.updates], [6, u]);
  m.done();
});

test('maker: a brush stroke does not wipe the 10-cell lines', () => {
  for (const outside of [false, true]) {
    const m = mountColor(newMadeProject('a', 12, 12));
    // light colours, so only the line can be dark
    if (outside) byText(m.root, '차트 밖').click(); else m.root.querySelectorAll('.paint-tap input')[0].click();
    press(m, 9, 5, ['pointerdown']);
    const canvas = m.root.querySelector('.chart-canvas'), k = canvas.width / parseFloat(canvas.style.width), cell = cellSize(m);
    // painted cell's own side of the line, before pointerup redraws the whole chart
    const red = x => canvas.getContext('2d').getImageData(Math.floor(x * k), Math.floor((5.3) * cell * k), 1, 1).data[0];
    assert(red(10 * cell - 0.5) < 150, `line kept (차트 밖: ${outside}): ${red(10 * cell - 0.5)}`);
    assert(red(9.3 * cell) > 150, 'the cell itself is light');
    press(m, 9, 5, ['pointerup']);
    m.done();
  }
});
