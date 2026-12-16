import { test, assert, assertEqual } from './harness.js';
import { hexToRgb } from '../src/core/color.js';
import {
  OTHER, OUTSIDE, OTHER_DELTA_E,
  classifyCells, clusterGroups, resolveAsBackground, mergeGroups, dominantGroup,
} from '../src/core/classify.js';

const G = (hex, i) => ({ id: 'g' + i, name: '그룹 ' + (i + 1), source: hexToRgb(hex), color: hex });
const chartOf = (cols, rows, cells, otherColors = {}) => ({ id: 'c', name: 'c', cols, rows, cells, otherColors });

test('constants', () => {
  assertEqual([OTHER, OUTSIDE, OTHER_DELTA_E], [-1, -2, 25]);
});
test('nearest group', () => assertEqual(
  classifyCells([[250, 250, 250], [90, 90, 90]], [G('#ffffff', 0), G('#5f5f5f', 1)]).cells, [0, 1]));
test('close grays go to nearest group', () => assertEqual(
  classifyCells([[214, 214, 214], [246, 246, 246]], [G('#d6d6d6', 0), G('#ffffff', 1)]).cells, [0, 1]));
test('far color becomes OTHER', () => {
  const r = classifyCells([[230, 120, 40]], [G('#ffffff', 0), G('#000000', 1)]);
  assertEqual(r.cells, [OTHER]);
  assertEqual(r.otherColors[0], [230, 120, 40]);
});
test('classifyCells with no groups yields all OTHER', () => {
  const r = classifyCells([[1, 2, 3]], []);
  assertEqual(r.cells, [OTHER]);
  assertEqual(r.otherColors[0], [1, 2, 3]);
});

const mkCols = () => [
  ...Array(60).fill([250, 250, 250]),
  ...Array(30).fill([30, 40, 110]),
  ...Array(9).fill([40, 150, 60]),
  ...Array(1).fill([230, 120, 40]),
];
test('cluster fallback finds 3 groups and drops rare', () => {
  const g = clusterGroups(mkCols());
  assertEqual(g.length, 3);
  assertEqual(g.map(x => x.name), ['그룹 1', '그룹 2', '그룹 3']);
  assertEqual(g[0].source, [250, 250, 250]);
  assertEqual(g[0].color, '#fafafa');
  assertEqual(g.map(x => x.id), ['g0', 'g1', 'g2']);
});
test('cluster orders by count and averages members', () => {
  const cols = [...Array(3).fill([0, 0, 0]), ...Array(5).fill([255, 255, 255]), [4, 4, 4]];
  const g = clusterGroups(cols, 12, 0);
  assertEqual(g.length, 2);
  assertEqual(g[0].source, [255, 255, 255]);
  assertEqual(g[1].source, [1, 1, 1]); // mean of 3x0 and 1x4 = 1
});
test('clusterGroups empty input', () => assertEqual(clusterGroups([]), []));

test('resolveAsBackground uses neighbor majority', () => {
  const ch = chartOf(3, 3, [0, 0, 1, 0, OTHER, 1, 1, 1, 1], { 4: [9, 9, 9] });
  // neighbors of 4: up 0, left 0, right 1, down 1 -> tie -> lowest index 0
  const r = resolveAsBackground(ch, 4);
  assertEqual(r.cells[4], 0);
  assertEqual(r.otherColors, {});
  assertEqual(ch.cells[4], OTHER); // input untouched
  assertEqual(ch.otherColors, { 4: [9, 9, 9] });
});
test('resolveAsBackground majority wins over lowest index', () => {
  const ch = chartOf(3, 3, [1, 0, 1, 1, OTHER, 0, 0, 0, 0]);
  assertEqual(resolveAsBackground(ch, 4).cells[4], 0);
});
test('resolveAsBackground ignores OTHER/OUTSIDE neighbors and respects edges', () => {
  // cell 0 (corner): right = OTHER, down = 1
  const ch = chartOf(2, 2, [OTHER, OTHER, 1, 0]);
  assertEqual(resolveAsBackground(ch, 0).cells[0], 1);
  // row wrap must not count: cell 1 (right edge) not neighbor of cell 2
  const ch2 = chartOf(2, 2, [1, OTHER, 0, OTHER]);
  assertEqual(resolveAsBackground(ch2, 1).cells[1], 1); // only left neighbor counts; no wrap to cell 2
});
test('resolveAsBackground no neighbors falls back to chart dominant', () => {
  const ch = chartOf(3, 1, [2, OTHER, OUTSIDE].concat([]), {});
  const ch2 = chartOf(4, 1, [1, OUTSIDE, OTHER, OUTSIDE]);
  assertEqual(resolveAsBackground(ch2, 2).cells[2], 1);
  assert(ch.cells.length === 3);
});
test('resolveAsBackground with no group cells leaves cell unchanged', () => {
  const ch = chartOf(2, 1, [OTHER, OUTSIDE], { 0: [1, 2, 3] });
  const r = resolveAsBackground(ch, 0);
  assertEqual(r.cells, [OTHER, OUTSIDE]);
  assertEqual(r.otherColors, { 0: [1, 2, 3] });
});

const projOf = (cells, extra = []) => ({
  id: 'p', name: 'p', activeChartId: 'c', updatedAt: 1,
  groups: [G('#ffffff', 0), G('#000000', 1), G('#ff0000', 2)],
  charts: [chartOf(cells.length, 1, cells), ...extra],
});
test('mergeGroups reindexes', () => {
  const proj = projOf([0, 1, 2]);
  const p = mergeGroups(proj, 0, 1);
  assertEqual(p.charts[0].cells, [0, 0, 1]);
  assertEqual(p.groups.length, 2);
  assertEqual(p.groups.map(g => g.id), ['g0', 'g2']);
  assertEqual(proj.charts[0].cells, [0, 1, 2]); // untouched
  assertEqual(proj.groups.length, 3);
});
test('mergeGroups when keepIdx > dropIdx shifts keep', () => {
  const p = mergeGroups(projOf([0, 1, 2]), 2, 0);
  assertEqual(p.charts[0].cells, [1, 0, 1]);
  assertEqual(p.groups.map(g => g.id), ['g1', 'g2']);
});
test('mergeGroups leaves OTHER/OUTSIDE and covers all charts', () => {
  const p = mergeGroups(projOf([OTHER, 1, OUTSIDE], [chartOf(2, 1, [1, 2])]), 0, 1);
  assertEqual(p.charts[0].cells, [OTHER, 0, OUTSIDE]);
  assertEqual(p.charts[1].cells, [0, 1]);
});

test('dominantGroup', () => {
  assertEqual(dominantGroup(chartOf(5, 1, [2, 2, 1, OTHER, OTHER])), 2);
  assertEqual(dominantGroup(chartOf(4, 1, [1, 0, 1, 0])), 0); // tie -> lowest
  assertEqual(dominantGroup(chartOf(2, 1, [OTHER, OUTSIDE])), 0); // none -> 0
});
