import { test, assert, assertEqual } from './harness.js';
import { createHistory, snapshotOf, sameSnapshot, restoreSnapshot, HISTORY_CAP } from '../src/ui/history.js';
import { newProject, addChart } from '../src/core/project.js';
import { classifyCells, OUTSIDE } from '../src/core/classify.js';
import { makeGroups } from '../src/ui/chart-ops.js';
import { renderColor, cancelColorWork, clearColorHistory, historyKey, UNDO_LABEL, REDO_LABEL } from '../src/ui/step-color.js';

if (!document.querySelector('link[data-app-css]')) { // the 44px check needs the app's CSS
  const link = document.createElement('link');
  link.rel = 'stylesheet'; link.href = '../styles.css'; link.dataset.appCss = '';
  await new Promise(r => { link.onload = link.onerror = r; document.head.append(link); });
}

const raf = () => new Promise(r => requestAnimationFrame(() => r()));

// ---- pure stack ---------------------------------------------------------------------------------------
test('history: push, undo, redo walk one step at a time', () => {
  const h = createHistory();
  assert(!h.canUndo && !h.canRedo, 'empty');
  h.push('a'); h.push('b');
  assertEqual(h.undo('c'), 'b');
  assertEqual(h.undo('b'), 'a');
  assertEqual(h.undo('a'), null, 'nothing left');
  assert(h.canRedo, 'redo available');
  assertEqual(h.redo('a'), 'b');
  assertEqual(h.redo('b'), 'c');
  assertEqual(h.redo('c'), null);
});

test('history: a new change after undo clears redo', () => {
  const h = createHistory();
  h.push('a'); h.push('b');
  h.undo('c');
  assert(h.canRedo, 'redo before');
  h.push('b2');
  assert(!h.canRedo, 'redo cleared');
  assertEqual(h.undo('x'), 'b2');
});

test('history: same key within the coalesce window is one step; seal or a pause ends it', () => {
  let t = 0;
  const h = createHistory({ coalesceMs: 500, now: () => t });
  assertEqual(h.push('s0', 'color:1'), true);
  t = 200; assertEqual(h.push('s1', 'color:1'), false);
  t = 650; assertEqual(h.push('s2', 'color:1'), false, 'window slides with each event');
  t = 1200; assertEqual(h.push('s3', 'color:1'), true, 'pause > 500ms starts a new step');
  h.seal();
  t = 1300; assertEqual(h.push('s4', 'color:1'), true, 'after change (seal) a new step');
  t = 1400; assertEqual(h.push('s5', 'color:2'), true, 'another key');
  assertEqual(h.push('s6'), true, 'no key never coalesces');
  assertEqual(h.size, 5);
  assertEqual(h.undo('now'), 's6');
  assertEqual(h.undo('s6'), 's5');
  assertEqual(h.undo('s5'), 's4');
  assertEqual(h.undo('s4'), 's3');
  assertEqual(h.undo('s3'), 's0', 'the first drag restores to before it began');
});

test('history: a keyed step back where it began is dropped and gives redo back', () => {
  let t = 0;
  const h = createHistory({ now: () => t });
  h.push('a'); h.push('b'); h.undo('c'); // redo holds 'c'
  const same = (x, y) => x === y;
  h.push('b', 'color:0'); t = 100; h.push('b1', 'color:0');
  assert(!h.canRedo, 'a change clears redo');
  assertEqual(h.revertIfUnchanged('b2', same), false, 'still different: kept');
  assertEqual(h.revertIfUnchanged('b', same), true, 'back at the start: dropped');
  assert(h.canRedo, 'redo given back');
  assertEqual(h.size, 1);
  h.push('x'); assertEqual(h.revertIfUnchanged('x', same), false, 'only for an open keyed step');
});

test('history: capped at 100 steps (oldest dropped), clear empties both stacks', () => {
  const h = createHistory();
  for (let i = 0; i < HISTORY_CAP + 20; i++) h.push(i);
  assertEqual(h.size, HISTORY_CAP);
  let last = null, n = 0;
  for (let s; (s = h.undo('x')) !== null; n++) last = s;
  assertEqual(n, HISTORY_CAP);
  assertEqual(last, 20, 'oldest kept step');
  h.clear();
  assert(!h.canUndo && !h.canRedo, 'cleared');
});

// ---- snapshots ----------------------------------------------------------------------------------------
test('history: a chart that only changed shape is a different snapshot', () => {
  const chart = (cols, rows) => ({ id: 'c', name: 'c', cols, rows, cells: [0, 0, 0, 0, 0, 0], otherColors: {} });
  const snap = c => ({ groups: [], charts: [c] });
  assert(!sameSnapshot(snap(chart(2, 3)), snap(chart(3, 2))), 'cols/rows differ');
  assert(sameSnapshot(snap(chart(2, 3)), snap(chart(2, 3))), 'same shape and cells');
});

function fixture(nCharts = 1) {
  const groups = makeGroups([{ rgb: [250, 250, 250], name: '' }, { rgb: [200, 40, 40], name: '' }, { rgb: [30, 60, 200], name: '' }]);
  let p = { ...newProject('프로젝트'), groups };
  const colors = [[250, 250, 250], [200, 40, 40], [30, 60, 200], [250, 250, 250], [10, 200, 10], [200, 40, 40]];
  for (let i = 0; i < nCharts; i++) p = addChart(p, { name: '차트 ' + (i + 1), cols: 3, rows: 2, ...classifyCells(colors, groups) });
  return p;
}

test('restoreSnapshot: never brings back a removed chart, keeps charts it does not know, switches to the changed chart', () => {
  const p = fixture(2);
  const [c1, c2] = p.charts;
  const snap = snapshotOf(p);
  const painted = { ...p, charts: [c1, { ...c2, cells: c2.cells.map(() => 0) }], activeChartId: c1.id };
  const back = restoreSnapshot(painted, snap);
  assertEqual(back.charts[1].cells, c2.cells, 'cells restored');
  assertEqual(back.activeChartId, c2.id, 'shows the chart that changed');
  const removed = { ...painted, charts: [c1] };
  assertEqual(restoreSnapshot(removed, snap).charts.map(c => c.id), [c1.id], 'no resurrection');
  assert(sameSnapshot(snap, snapshotOf({ ...p, groups: p.groups.map(g => ({ ...g })) })), 'equal content is the same');
  assert(!sameSnapshot(snap, snapshotOf(painted)), 'paint differs');
});

test('historyKey: Ctrl/Cmd+Z undo, Shift+Z and Ctrl+Y redo, plain keys ignored', () => {
  const k = (key, o = {}) => historyKey({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });
  assertEqual(k('z', { ctrlKey: true }), 'undo');
  assertEqual(k('z', { metaKey: true }), 'undo');
  assertEqual(k('Z', { ctrlKey: true, shiftKey: true }), 'redo');
  assertEqual(k('z', { metaKey: true, shiftKey: true }), 'redo');
  assertEqual(k('y', { ctrlKey: true }), 'redo');
  assertEqual(k('z'), null);
  assertEqual(k('z', { ctrlKey: true, altKey: true }), null);
  assertEqual(k('a', { ctrlKey: true }), null);
  assertEqual(k('ㅋ', { ctrlKey: true, code: 'KeyZ' }), 'undo', 'Korean layout');
  assertEqual(k('ㅋ', { metaKey: true, shiftKey: true, code: 'KeyZ' }), 'redo');
  assertEqual(k('ㅛ', { ctrlKey: true, code: 'KeyY' }), 'redo');
  assertEqual(k('y', { ctrlKey: true, code: 'KeyZ' }), 'redo', 'QWERTZ Ctrl+Y redoes');
  assertEqual(k('z', { ctrlKey: true, code: 'KeyY' }), 'undo', 'QWERTZ Ctrl+Z undoes');
  assertEqual(k('a', { ctrlKey: true, code: 'KeyZ' }), null, 'AZERTY Ctrl+A is not undo');
});

// ---- colour step ----------------------------------------------------------------------------------------
function mount(project) {
  const state = { projects: [project], project, source: null, region: null };
  const app = {
    state, showError() {}, goTo() {}, startOver() {},
    update(fn) { const n = fn(state.project); state.project = n; state.projects = [n]; return n; },
  };
  const root = document.createElement('div');
  document.body.append(root);
  renderColor(root, app);
  return { root, state, P: () => state.project };
}
const byText = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent === t);
const ptr = (type, x, y) => new PointerEvent(type, { pointerId: 9, clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 });
const done = m => { cancelColorWork(); m.root.remove(); clearColorHistory(); };

test('colour step undo/redo: colour, paint, merge step back and forth; buttons disable at the ends', async () => {
  const m = mount(fixture(1));
  const undo = byText(m.root, UNDO_LABEL), redo = byText(m.root, REDO_LABEL);
  assert(undo && redo, 'buttons');
  assert(undo.disabled && redo.disabled, 'nothing to undo or redo yet');
  const s0 = m.P();
  // 1. colour
  const input = m.root.querySelector('.color-input');
  input.value = '#123456'; input.dispatchEvent(new Event('input')); await raf();
  input.dispatchEvent(new Event('change'));
  const s1 = m.P();
  assertEqual(s1.groups[0].color, '#123456');
  assert(!undo.disabled, 'undo enabled');
  // 2. paint
  byText(m.root, '칸 칠하기').click();
  const canvas = m.root.querySelector('.chart-canvas');
  const r = canvas.getBoundingClientRect(), cell = r.width / 3;
  canvas.dispatchEvent(ptr('pointerdown', r.left + cell * 1.5, r.top + cell * 0.5));
  canvas.dispatchEvent(ptr('pointerup', r.left + cell * 1.5, r.top + cell * 0.5));
  const s2 = m.P();
  assert(s2.charts[0].cells[1] !== s1.charts[0].cells[1], 'painted');
  byText(m.root, '칸 칠하기').click();
  // 3. merge groups 0 + 2
  byText(m.root, '그룹 합치기').click();
  const boxes = m.root.querySelectorAll('.merge-tap input');
  boxes[0].checked = true; boxes[0].dispatchEvent(new Event('change'));
  boxes[2].checked = true; boxes[2].dispatchEvent(new Event('change'));
  [...m.root.querySelectorAll('button')].find(b => b.textContent.includes('’와 ‘')).click();
  byText(m.root, '합치기').click();
  const s3 = m.P();
  assertEqual(s3.groups.length, 2);

  const same = (a, b, msg) => assertEqual(snapshotOf(a), snapshotOf(b), msg);
  undo.click(); same(m.P(), s2, 'undo merge');
  assertEqual(m.root.querySelectorAll('.group-row').length, 3, 'group list redrawn');
  undo.click(); same(m.P(), s1, 'undo paint');
  undo.click(); same(m.P(), s0, 'undo colour');
  assertEqual(m.root.querySelector('.color-input').value, s0.groups[0].color, 'swatch redrawn');
  assert(undo.disabled && !redo.disabled, 'at the start');
  redo.click(); same(m.P(), s1, 'redo colour');
  redo.click(); same(m.P(), s2, 'redo paint');
  redo.click(); same(m.P(), s3, 'redo merge');
  assert(redo.disabled && !undo.disabled, 'at the end');
  done(m);
});

test('colour step undo: a picker drag is one step; presets, 원래 차트 색, new group, rename, 차트 밖 are steps', async () => {
  const m = mount(fixture(1));
  const undo = byText(m.root, UNDO_LABEL);
  const s0 = m.P();
  const input = m.root.querySelector('.color-input');
  for (const c of ['#111111', '#222222', '#333333']) { input.value = c; input.dispatchEvent(new Event('input')); await raf(); }
  input.dispatchEvent(new Event('change'));
  assertEqual(m.P().groups[0].color, '#333333');
  const s1 = m.P();
  byText(m.root, '숲').click();
  const s2 = m.P();
  byText(m.root, '원래 차트 색').click();
  const s3 = m.P();
  byText(m.root, '새 그룹').click();
  const s4 = m.P();
  assertEqual(s4.groups.length, 4);
  const name = m.root.querySelectorAll('.gname')[1];
  name.value = '빨강'; name.dispatchEvent(new Event('change'));
  const s5 = m.P();
  assertEqual(s5.groups[1].name, '빨강');
  byText(m.root, '칸 칠하기').click();
  m.root.querySelector('.paint-outside').click();
  const canvas = m.root.querySelector('.chart-canvas');
  const r = canvas.getBoundingClientRect(), cell = r.width / 3;
  canvas.dispatchEvent(ptr('pointerdown', r.left + cell * 0.5, r.top + cell * 1.5));
  canvas.dispatchEvent(ptr('pointerup', r.left + cell * 0.5, r.top + cell * 1.5));
  assertEqual(m.P().charts[0].cells[3], OUTSIDE);
  for (const [want, msg] of [[s5, '차트 밖'], [s4, 'rename'], [s3, 'new group'], [s2, '원래 차트 색'], [s1, 'preset'], [s0, 'whole drag']]) {
    undo.click();
    assertEqual(snapshotOf(m.P()), snapshotOf(want), msg);
  }
  assert(undo.disabled, 'six steps in all');
  done(m);
});

test('colour step undo: WebKit-style input+change on every move is still one step; blur ends it', async () => {
  const m = mount(fixture(1));
  const undo = byText(m.root, UNDO_LABEL);
  const s0 = m.P();
  const input = m.root.querySelector('.color-input');
  for (let i = 0; i < 15; i++) {
    input.value = '#' + (0x102030 + i * 0x010101).toString(16);
    input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change'));
    await raf();
  }
  const s1 = m.P();
  assert(s1.groups[0].color !== s0.groups[0].color, 'changed');
  input.dispatchEvent(new Event('blur'));
  input.value = '#abcdef'; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change'));
  undo.click();
  assertEqual(snapshotOf(m.P()), snapshotOf(s1), 'after blur a new drag is a new step');
  undo.click();
  assertEqual(snapshotOf(m.P()), snapshotOf(s0), '15 moves were one step');
  assert(undo.disabled, 'two steps in all');
  done(m);
});

test('colour step undo: a drag that ends on the starting colour leaves no step and keeps redo', async () => {
  const m = mount(fixture(1));
  const undo = byText(m.root, UNDO_LABEL), redo = byText(m.root, REDO_LABEL);
  byText(m.root, '숲').click(); undo.click();
  assert(!redo.disabled && undo.disabled, 'redo available');
  const input = m.root.querySelector('.color-input');
  const start = input.value;
  for (const c of ['#000000', '#444444', start]) { input.value = c; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change')); await raf(); }
  assertEqual(m.P().groups[0].color, start);
  assert(undo.disabled, 'no step');
  assert(!redo.disabled, 'redo kept');
  done(m);
});

test('colour step undo: tab switches are not steps; undoing chart 2 while on chart 1 shows chart 2', () => {
  const m = mount(fixture(2));
  const [c1, c2] = m.P().charts;
  const undo = byText(m.root, UNDO_LABEL);
  const tab = name => [...m.root.querySelectorAll('.tab')].find(b => b.textContent === name);
  tab('차트 2').click();
  assert(undo.disabled, 'switching tabs is not a step');
  byText(m.root, '칸 칠하기').click();
  const canvas = m.root.querySelector('.chart-canvas');
  const r = canvas.getBoundingClientRect(), cell = r.width / 3;
  canvas.dispatchEvent(ptr('pointerdown', r.left + cell * 1.5, r.top + cell * 0.5));
  canvas.dispatchEvent(ptr('pointerup', r.left + cell * 1.5, r.top + cell * 0.5));
  assert(m.P().charts[1].cells[1] !== c2.cells[1], 'painted chart 2');
  tab('차트 1').click();
  undo.click();
  assertEqual(m.P().charts[1].cells, c2.cells, 'chart 2 restored');
  assertEqual(m.P().charts[0].cells, c1.cells, 'chart 1 untouched');
  assertEqual(m.P().activeChartId, c2.id, 'switched to chart 2');
  assertEqual(m.root.querySelector('.tab[aria-selected="true"]').textContent, '차트 2', 'tab follows');
  done(m);
});

test('colour step keys: Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, but not while typing a group name', () => {
  const m = mount(fixture(1));
  const s0 = m.P();
  byText(m.root, '숲').click();
  const s1 = m.P();
  const key = (target, o) => target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...o }));
  const name = m.root.querySelector('.gname');
  key(name, { key: 'z', ctrlKey: true });
  assertEqual(m.P(), s1, 'text field keeps its own undo');
  key(document.body, { key: 'z', ctrlKey: true });
  assertEqual(snapshotOf(m.P()), snapshotOf(s0), 'Ctrl+Z');
  key(document.body, { key: 'Z', ctrlKey: true, shiftKey: true });
  assertEqual(snapshotOf(m.P()), snapshotOf(s1), 'Ctrl+Shift+Z');
  key(document.body, { key: 'z', metaKey: true });
  key(document.body, { key: 'y', ctrlKey: true });
  assertEqual(snapshotOf(m.P()), snapshotOf(s1), 'Ctrl+Y');
  cancelColorWork();
  const before = m.P();
  key(document.body, { key: 'z', ctrlKey: true });
  assertEqual(m.P(), before, 'listener removed when leaving the step');
  m.root.remove(); clearColorHistory();
});

test('colour step history: kept on return to the same project, dropped for another project or a changed one', () => {
  const p = fixture(1);
  let m = mount(p);
  byText(m.root, '숲').click();
  cancelColorWork(); m.root.remove();
  // back from the region step without changes: same project object
  const state = m.state;
  m = mount(state.project);
  assert(!byText(m.root, UNDO_LABEL).disabled, 'kept');
  cancelColorWork(); m.root.remove();
  // a chart was added elsewhere: the project changed outside the colour step
  const grown = addChart(state.project, { ...state.project.charts[0], name: '차트 2' });
  m = mount(grown);
  assert(byText(m.root, UNDO_LABEL).disabled, 'dropped after an outside change');
  byText(m.root, '숲').click();
  cancelColorWork(); m.root.remove();
  m = mount(fixture(1));
  assert(byText(m.root, UNDO_LABEL).disabled, 'another project starts empty');
  byText(m.root, '숲').click();
  const again = m.P();
  cancelColorWork(); m.root.remove();
  clearColorHistory(); // 처음으로
  m = mount(again);
  assert(byText(m.root, UNDO_LABEL).disabled, 'cleared by 처음으로');
  done(m);
});

test('colour step: undo and redo buttons are at least 44px tall', () => {
  const m = mount(fixture(1));
  for (const t of [UNDO_LABEL, REDO_LABEL]) {
    const b = byText(m.root, t);
    assert(b.getBoundingClientRect().height >= 44, `${t} ${b.getBoundingClientRect().height}px`);
  }
  done(m);
});
