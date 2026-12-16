import { test, assert, assertEqual } from './harness.js';
import { hexToRgb } from '../src/core/color.js';
import { OTHER, mergeGroups, resolveAsBackground } from '../src/core/classify.js';
import {
  STORAGE_KEY, newProject, addChart, setGroupColor, resetColors, setCell, addGroup,
  saveProjects, loadProjects,
} from '../src/core/project.js';
import { PRESETS, applyPreset } from '../src/core/presets.js';

const memStorage = (init = {}) => {
  const m = { ...init };
  return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } };
};
const G = (hex, i) => ({ id: 'g' + i, name: '그룹 ' + (i + 1), source: hexToRgb(hex), color: hex });
const sample = () => {
  let p = newProject('테스트');
  p = { ...p, groups: [G('#000000', 0), G('#ffffff', 1)] };
  return addChart(p, { name: 'A', cols: 2, rows: 2, cells: [0, 1, 1, OTHER], otherColors: { 3: [200, 100, 50] } });
};

test('newProject shape', () => {
  const p = newProject('x');
  assertEqual([p.name, p.groups, p.charts, p.activeChartId], ['x', [], [], null]);
  assert(typeof p.id === 'string' && p.id.length > 0 && typeof p.updatedAt === 'number', 'id/updatedAt');
});
test('addChart assigns unique id, activates it, does not mutate', () => {
  const p0 = newProject('x');
  const p1 = addChart(p0, { name: 'a', cols: 1, rows: 1, cells: [0], otherColors: {} });
  const p2 = addChart(p1, { name: 'b', cols: 1, rows: 1, cells: [0], otherColors: {} });
  assertEqual(p0.charts.length, 0);
  assertEqual(p2.charts.length, 2);
  assert(p2.charts[0].id !== p2.charts[1].id, 'unique ids');
  assertEqual(p2.activeChartId, p2.charts[1].id);
});
test('setGroupColor / resetColors', () => {
  const p = sample();
  const q = setGroupColor(p, 0, '#123456');
  assertEqual(q.groups[0].color, '#123456');
  assertEqual(p.groups[0].color, '#000000');
  assertEqual(resetColors(q).groups[0].color, '#000000');
});
test('setCell is immutable and clears otherColors', () => {
  const p = sample(), id = p.charts[0].id;
  const q = setCell(p, id, 3, 1);
  assertEqual(q.charts[0].cells, [0, 1, 1, 1]);
  assertEqual(q.charts[0].otherColors, {});
  assertEqual(p.charts[0].cells, [0, 1, 1, OTHER]);
  assertEqual(p.charts[0].otherColors, { 3: [200, 100, 50] });
});
test('addGroup appends group with unique id', () => {
  const p = sample();
  const q = addGroup(p, '#ff0000');
  assertEqual(q.groups.length, 3);
  assertEqual(q.groups[2].color, '#ff0000');
  assertEqual(q.groups[2].source, [255, 0, 0]);
  assert(!p.groups.some(g => g.id === q.groups[2].id), 'unique id');
  assertEqual(p.groups.length, 2);
});
test('shape works with classify mergeGroups/resolveAsBackground', () => {
  const p = sample();
  const m = mergeGroups(p, 0, 1);
  assertEqual(m.groups.length, 1);
  assertEqual(m.charts[0].cells, [0, 0, 0, OTHER]);
  assertEqual(resolveAsBackground(p.charts[0], 3).cells[3], 1);
});

test('save/load roundtrip', () => {
  const s = memStorage(), p = sample();
  assert(saveProjects([p], s));
  assertEqual(loadProjects(s), [p]);
});
test('saveProjects returns false on quota error', () =>
  assertEqual(saveProjects([sample()], { setItem() { throw new DOMException('x', 'QuotaExceededError'); } }), false));
test('loadProjects tolerates garbage', () => {
  assertEqual(loadProjects(memStorage({ [STORAGE_KEY]: '{oops' })), []);
  assertEqual(loadProjects(memStorage({ [STORAGE_KEY]: '{"a":1}' })), []);
  assertEqual(loadProjects(memStorage()), []);
  assertEqual(loadProjects({ getItem() { throw new Error('denied'); } }), []);
});
test('saved JSON holds no image data', () => {
  const s = memStorage(); saveProjects([sample()], s);
  assert(!/data:image|ImageData/.test(s.getItem(STORAGE_KEY)), 'no images');
});

test('presets values', () => {
  assertEqual(PRESETS.map(p => p.name), ['도안 사진 배색 예시', '라일락·브라운', '숲']);
  assertEqual(PRESETS[0].colors, ['#f0eadc', '#a9c8de', '#8c7b6b', '#c6423a', '#4a4e78', '#2e2a26']);
  assertEqual(PRESETS[1].colors, ['#f2e9d7', '#c4b4da', '#d9823b', '#b08a5a', '#5a3d2e', '#2b211b']);
  assertEqual(PRESETS[2].colors, ['#eef0e2', '#c9d6a3', '#97a86b', '#6b7f4a', '#3f4f35', '#23291e']);
});
test('applyPreset maps by lightness', () => {
  const p = sample(); // group0 = black, group1 = white
  const q = applyPreset(p, PRESETS[0]);
  assertEqual(q.groups[1].color, PRESETS[0].colors[0]);
  assertEqual(q.groups[0].color, PRESETS[0].colors[1]);
  assertEqual(p.groups[0].color, '#000000');
  assertEqual(q.groups.map(g => g.source), p.groups.map(g => g.source));
});
test('applyPreset cycles when more than 6 groups', () => {
  let p = newProject('x');
  p = { ...p, groups: Array.from({ length: 8 }, (_, i) => G('#' + (i * 30).toString(16).padStart(2, '0').repeat(3), i)) };
  const q = applyPreset(p, PRESETS[2]);
  // lightest (index 7) -> colors[0]; 7th lightest (index 1) -> colors[0] again
  assertEqual(q.groups[7].color, PRESETS[2].colors[0]);
  assertEqual(q.groups[1].color, PRESETS[2].colors[0]);
  assertEqual(q.groups[0].color, PRESETS[2].colors[1]);
});
