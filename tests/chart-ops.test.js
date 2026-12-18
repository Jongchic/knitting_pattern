import { test, assert, assertEqual } from './harness.js';
import { rgbToHex } from '../src/core/color.js';
import { OTHER, OUTSIDE, classifyCells } from '../src/core/classify.js';
import { newProject, addChart, addGroup, setGroupColor, saveProjects, loadProjects } from '../src/core/project.js';
import { applyPreset, PRESETS } from '../src/core/presets.js';
import {
  makeGroups, setCells, resolveCellsAsBackground, groupOtherCells, countCells, bresenhamCells,
  suggestLegendRect, mergeProjectGroups, renameGroup, sanitizeFilename, fitSize,
  CANVAS_MAX_PIXELS, maxCellPx, knitSize, maxStitchW, safeDpr, appendGroupsForChart,
  reuseOrAppendGroups,
} from '../src/ui/chart-ops.js';

const memStorage = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; };
const RED = [200, 40, 40], BLUE = [30, 60, 200], WHITE = [250, 250, 250];

// Build a 2-chart project the way the legend step does.
function twoChartProject() {
  const groups = makeGroups([{ rgb: WHITE, name: '' }, { rgb: RED, name: '빨강' }, { rgb: BLUE, name: '  ' }]);
  const colors1 = [WHITE, RED, BLUE, RED, WHITE, [10, 200, 10]];
  const c1 = classifyCells(colors1, groups);
  const colors2 = [BLUE, BLUE, RED, WHITE];
  const c2 = classifyCells(colors2, groups);
  let p = { ...newProject('테스트 도안'), groups };
  p = addChart(p, { name: '차트 1', cols: 3, rows: 2, ...c1 });
  p = addChart(p, { name: '차트 2', cols: 2, rows: 2, ...c2 });
  return p;
}

test('makeGroups: default names, hex colors, ids', () => {
  const g = makeGroups([{ rgb: RED, name: '' }, { rgb: BLUE, name: ' 하늘 ' }]);
  assertEqual(g.map(x => x.name), ['그룹 1', '하늘']);
  assertEqual(g.map(x => x.id), ['g0', 'g1']);
  assertEqual(g[0].color, rgbToHex(RED));
  assertEqual(g[0].source, RED);
});

test('setCells ignores out-of-range indexes and invalid values (length never changes)', () => {
  const p = twoChartProject(), id = p.charts[0].id;
  const q = setCells(p, id, [0, 5, 6, 99, -1, 1.5], 1);
  assertEqual(q.charts[0].cells.length, 6);
  assertEqual(q.charts[0].cells[0], 1);
  assertEqual(q.charts[0].cells[5], 1);
  const bad = setCells(p, id, [0], 7);
  assert(bad === p, 'group index out of range leaves project alone');
  assert(setCells(p, id, [0], 0.5) === p, 'non-integer value');
});

test('setCells clears otherColors for group and OUTSIDE, keeps for OTHER; immutable', () => {
  const p = twoChartProject(), id = p.charts[0].id;
  assertEqual(p.charts[0].cells[5], OTHER);
  assert(p.charts[0].otherColors[5], 'other color recorded');
  const out = setCells(p, id, [5], OUTSIDE);
  assertEqual(out.charts[0].cells[5], OUTSIDE);
  assertEqual(out.charts[0].otherColors, {});
  const same = setCells(p, id, [5], OTHER);
  assert(same.charts[0].otherColors[5], 'still other');
  assertEqual(p.charts[0].cells[5], OTHER);
});

test('resolveCellsAsBackground turns OTHER cells into neighbours group', () => {
  const p = twoChartProject(), id = p.charts[0].id;
  const q = resolveCellsAsBackground(p, id, [5, 0]);
  assert(q.charts[0].cells[5] >= 0, 'resolved');
  assertEqual(q.charts[0].otherColors, {});
  assertEqual(q.charts[0].cells[0], 0, 'non-other cell untouched');
});

test('groupOtherCells clusters similar colors, biggest first', () => {
  const chart = { cols: 4, rows: 2, cells: [OTHER, OTHER, OTHER, 0, OTHER, OTHER, OUTSIDE, 1],
    otherColors: { 0: [200, 120, 40], 1: [202, 118, 42], 2: [20, 20, 20], 4: [200, 122, 38], 5: [21, 19, 22] } };
  const cl = groupOtherCells(chart);
  assertEqual(cl.length, 2);
  assertEqual(cl[0].indices, [0, 1, 4]);
  assertEqual(cl[1].indices, [2, 5]);
  assert(cl[0].rgb.every(Number.isInteger), 'integer mean');
});
test('groupOtherCells: no other cells -> []', () => {
  assertEqual(groupOtherCells({ cols: 1, rows: 1, cells: [0], otherColors: {} }), []);
});

test('countCells', () => {
  const p = twoChartProject();
  const c = countCells(p.charts[0], p.groups.length);
  assertEqual(c, { groups: [2, 2, 1], other: 1, outside: 0 });
});

test('mergeProjectGroups reindexes cells in every chart', () => {
  const p = twoChartProject(); // groups: 0 white, 1 red, 2 blue
  const before = p.charts.map(c => c.cells.slice());
  const q = mergeProjectGroups(p, 0, 1); // red -> white
  assertEqual(q.groups.length, 2);
  assertEqual(q.groups.map(g => g.name), ['그룹 1', '그룹 3']);
  const map = v => (v < 0 ? v : v === 1 ? 0 : v > 1 ? v - 1 : v);
  q.charts.forEach((c, i) => assertEqual(c.cells, before[i].map(map), 'chart ' + i));
  assert(q.charts.every(c => c.cells.every(v => v < q.groups.length)), 'in range');
  assertEqual(p.groups.length, 3, 'input not mutated');
  assert(mergeProjectGroups(p, 1, 1) === p && mergeProjectGroups(p, 0, 9) === p, 'invalid merge ignored');
});

test('renameGroup keeps a string name (falls back to default)', () => {
  const p = twoChartProject();
  assertEqual(renameGroup(p, 1, ' 장미 ').groups[1].name, '장미');
  assertEqual(renameGroup(p, 1, '   ').groups[1].name, '그룹 2');
  assertEqual(renameGroup(p, 7, 'x'), p);
});

test('built through the UI functions, project survives save -> load unchanged', () => {
  let p = twoChartProject();
  const id = p.charts[0].id;
  p = setGroupColor(p, 0, '#102030');
  p = applyPreset(p, PRESETS[0]);
  p = addGroup(p, '#e0a030');
  p = setCells(p, id, [5, 4], 3);
  p = resolveCellsAsBackground(p, p.charts[1].id, [0]);
  p = setCells(p, p.charts[1].id, [1], OUTSIDE);
  p = mergeProjectGroups(p, 0, 2);
  p = renameGroup(p, 0, '바탕');
  const st = memStorage();
  assert(saveProjects([p], st), 'saved');
  const back = loadProjects(st);
  assertEqual(back.length, 1, 'project not dropped');
  assertEqual(back[0], { id: p.id, name: p.name, groups: p.groups, charts: p.charts, activeChartId: p.activeChartId, updatedAt: p.updatedAt });
  back[0].charts.forEach(c => assertEqual(c.cells.length, c.cols * c.rows));
});

test('bresenhamCells walks a connected line of cells', () => {
  assertEqual(bresenhamCells(0, 0, 5), [0]);
  assertEqual(bresenhamCells(0, 3, 5), [0, 1, 2, 3]);
  assertEqual(bresenhamCells(3, 0, 5), [3, 2, 1, 0]);
  const d = bresenhamCells(0, 12, 5); // (0,0) -> (2,2)
  assertEqual(d[0], 0); assertEqual(d[d.length - 1], 12);
  assert(d.every((v, i) => i === 0 || Math.abs((v % 5) - (d[i - 1] % 5)) <= 1), 'steps of one cell');
});

test('suggestLegendRect picks the biggest free band outside the chart', () => {
  const r = suggestLegendRect(1000, 1400, { x: 100, y: 100, w: 800, h: 900 });
  assert(r.y >= 1000 && r.y + r.h <= 1400 && r.x >= 0 && r.x + r.w <= 1000, 'below the chart');
  const full = suggestLegendRect(1000, 1000, { x: 0, y: 0, w: 1000, h: 1000 });
  assert(full.w > 0 && full.h > 0 && full.x + full.w <= 1000, 'fallback rect inside page');
});

test('sanitizeFilename strips path characters', () => {
  assertEqual(sanitizeFilename('a/b:c*?.pdf'), 'abc.pdf');
  assertEqual(sanitizeFilename('  '), '배색');
});

test('fitSize clamps', () => {
  assertEqual(fitSize(343, 24, 8, 20), 14);
  assertEqual(fitSize(343, 140, 8, 20), 8);
  assertEqual(fitSize(2000, 10, 8, 20), 20);
  assertEqual(fitSize(0, 24, 8, 20), 14, 'unmeasured width falls back to 340');
});

const backingPx = (w, h, dpr) => Math.round(w * dpr) * Math.round(h * dpr);

test('maxCellPx keeps the chart canvas under the iOS limit (sample 2, 139x97)', () => {
  assert(CANVAS_MAX_PIXELS <= 16777216, 'limit under iOS 16.7MP');
  for (const dpr of [1, 2, 3, 2.625]) {
    const c = maxCellPx(139, 97, dpr);
    assert(backingPx(139 * c, 97 * c, dpr) <= CANVAS_MAX_PIXELS, `dpr ${dpr} cell ${c} fits`);
    assert(backingPx(139 * (c + 1), 97 * (c + 1), dpr) > CANVAS_MAX_PIXELS, `dpr ${dpr} cell ${c} is the largest`);
  }
  assertEqual([maxCellPx(139, 97, 2), maxCellPx(139, 97, 3)], [17, 11]);
  assertEqual(maxCellPx(2000, 2000, 3), 1, 'never below 1');
});

test('maxStitchW keeps the knit canvas under the limit, in 0.5 steps', () => {
  for (const [cols, rows] of [[139, 97], [24, 34], [400, 400]]) {
    for (const dpr of [1, 2, 3]) {
      const s = maxStitchW(cols, rows, dpr);
      assertEqual(s * 2, Math.round(s * 2), 'multiple of 0.5');
      const k = knitSize(cols, rows, s), k2 = knitSize(cols, rows, s + 0.5);
      assert(backingPx(k.w, k.h, dpr) <= CANVAS_MAX_PIXELS, `${cols}x${rows}@${dpr} fits`);
      if (s > 0.5) assert(backingPx(k2.w, k2.h, dpr) > CANVAS_MAX_PIXELS, `${cols}x${rows}@${dpr} largest`);
    }
  }
  assertEqual(knitSize(24, 34, 12), { w: 24 * 12, h: 34 * 9 }, 'one copy by default');
  assertEqual(knitSize(24, 34, 12, 3), { w: 24 * 3 * 12, h: 34 * 9 });
});

test('safeDpr keeps small canvases at the screen dpr and shrinks big ones under the limit', () => {
  assertEqual(safeDpr(400, 300, 3), 3);
  const d = safeDpr(139 * 40, 97 * 40, 3);
  assert(d < 3 && d > 0, 'lowered');
  assert(backingPx(139 * 40, 97 * 40, d) <= CANVAS_MAX_PIXELS, 'fits');
  assert(backingPx(139 * 40, 97 * 40, d * 1.02) > CANVAS_MAX_PIXELS * 0.98, 'not lowered much more than needed');
});

test('appendGroupsForChart keeps the first chart valid and shifts the new chart', () => {
  const p = twoChartProject();
  const fresh = makeGroups([{ rgb: [0, 200, 0], name: '' }, { rgb: [250, 200, 0], name: '노랑' }]);
  const { groups, cells } = appendGroupsForChart(p, fresh, [0, 1, OTHER, OUTSIDE, 1]);
  assertEqual(groups.slice(0, 3), p.groups, 'old groups untouched');
  assertEqual(groups.map(g => g.name).slice(3), ['그룹 4', '노랑']);
  assertEqual(new Set(groups.map(g => g.id)).size, 5, 'unique ids');
  assertEqual(cells, [3, 4, OTHER, OUTSIDE, 4]);
  const q = addChart({ ...p, groups }, { name: '차트 3', cols: 5, rows: 1, cells, otherColors: {} });
  const st = memStorage();
  saveProjects([q], st);
  const back = loadProjects(st);
  assertEqual(back.length, 1, 'loadable');
  assertEqual(back[0].charts[0].cells, p.charts[0].cells, 'first chart unchanged');
});

// '범례 없음' on a second chart: clusters matching an existing group reuse it instead of duplicating it.
test('reuseOrAppendGroups reuses an existing group for a matching cluster and appends only new colours', () => {
  const p = twoChartProject(); // groups: 그룹 1 (white), 빨강, 그룹 3 (blue)
  const fresh = makeGroups([{ rgb: [252, 248, 250], name: '' }, { rgb: [0, 200, 0], name: '' }, { rgb: [202, 42, 38], name: '' }]);
  const { groups, cells } = reuseOrAppendGroups(p, fresh, [0, 1, 2, OTHER, OUTSIDE, 1]);
  assertEqual(groups.slice(0, 3), p.groups, 'old groups untouched');
  assertEqual(groups.length, 4, 'only the green cluster is new');
  assertEqual(groups[3].name, '그룹 4', 'renumbered after the existing groups');
  assertEqual(groups[3].source, [0, 200, 0]);
  assertEqual(new Set(groups.map(g => g.id)).size, 4, 'unique ids');
  assertEqual(cells, [0, 3, 1, OTHER, OUTSIDE, 3], 'white -> 그룹 1, green -> new, red -> 빨강');
  const q = addChart({ ...p, groups }, { name: '차트 3', cols: 6, rows: 1, cells, otherColors: {} });
  assertEqual(q.charts[0].cells, p.charts[0].cells, 'first chart unchanged');
  assertEqual(q.charts[1].cells, p.charts[1].cells, 'second chart unchanged');
});

test('reuseOrAppendGroups matches on the original source colour, not a recoloured group colour', () => {
  let p = twoChartProject();
  p = setGroupColor(p, 1, '#00ff00'); // 빨강 recoloured green
  const fresh = makeGroups([{ rgb: [200, 40, 40], name: '' }, { rgb: [0, 255, 0], name: '' }]);
  const { groups, cells } = reuseOrAppendGroups(p, fresh, [0, 1]);
  assertEqual(cells[0], 1, 'red cluster joins 빨강 although it is shown green');
  assertEqual(groups.length, 4, 'green cluster is new');
  assertEqual(cells[1], 3);
});

test('reuseOrAppendGroups: two clusters near one group both join it; nothing matches -> plain append', () => {
  const p = twoChartProject();
  const near = makeGroups([{ rgb: [30, 60, 200], name: '' }, { rgb: [34, 64, 206], name: '' }]);
  const a = reuseOrAppendGroups(p, near, [0, 1, 0]);
  assertEqual(a.groups, p.groups, 'no new group');
  assertEqual(a.cells, [2, 2, 2]);
  const far = makeGroups([{ rgb: [0, 200, 0], name: '' }, { rgb: [250, 200, 0], name: '노랑' }]);
  assertEqual(reuseOrAppendGroups(p, far, [0, 1, OTHER]), appendGroupsForChart(p, far, [0, 1, OTHER]));
  assertEqual(reuseOrAppendGroups({ ...p, groups: [] }, far, [1, 0]), appendGroupsForChart({ ...p, groups: [] }, far, [1, 0]), 'first chart');
});
