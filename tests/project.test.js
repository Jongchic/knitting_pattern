import { test, assert, assertEqual } from './harness.js';
import { hexToRgb } from '../src/core/color.js';
import { OTHER, mergeGroups, resolveAsBackground } from '../src/core/classify.js';
import {
  STORAGE_KEY, newProject, addChart, setGroupColor, resetColors, setCell, addGroup,
  saveProjects, loadProjects, renameProject, removeProject, PROJECT_NAME_MAX, setPhotoPalette,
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
test('saved JSON drops non-allow-listed fields (images)', () => {
  const s = memStorage(), p = sample();
  const dirty = {
    ...p, image: 'data:image/png;base64,AAAA',
    groups: p.groups.map(g => ({ ...g, thumb: 'data:image/png;base64,BBBB' })),
    charts: p.charts.map(c => ({ ...c, sourceDataUrl: 'data:image/png;base64,CCCC' })),
  };
  assert(saveProjects([dirty], s));
  assert(!/data:image|base64/.test(s.getItem(STORAGE_KEY)), 'no image data stored');
  assertEqual(loadProjects(s), [p]);
});
test('addChart keeps only allow-listed chart fields', () => {
  const p = addChart(newProject('x'), { name: 'a', cols: 1, rows: 1, cells: [0], otherColors: {}, image: 'data:image/png;base64,Z' });
  assert(!('image' in p.charts[0]), 'image stripped');
});

const withThrowingLocalStorage = fn => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } });
  try { return fn(); } finally {
    if (desc) Object.defineProperty(globalThis, 'localStorage', desc); else delete globalThis.localStorage;
  }
};
test('default localStorage access that throws is handled', () => {
  withThrowingLocalStorage(() => {
    assertEqual(saveProjects([sample()]), false);
    assertEqual(loadProjects(), []);
  });
});

const storeRaw = v => memStorage({ [STORAGE_KEY]: JSON.stringify(v) });
const mutate = fn => { const p = JSON.parse(JSON.stringify(sample())); fn(p); return p; };
const malformed = {
  'group without source': p => { delete p.groups[0].source; },
  'group source out of range': p => { p.groups[0].source = [300, 0, 0]; },
  'group bad color': p => { p.groups[0].color = 'red'; },
  'null group': p => { p.groups[0] = null; },
  'null chart': p => { p.charts[0] = null; },
  'chart without cells': p => { delete p.charts[0].cells; },
  'cells wrong length': p => { p.charts[0].cells = [0, 1]; },
  'non-integer cols': p => { p.charts[0].cols = 1.5; },
  'cell beyond groups': p => { p.charts[0].cells[0] = 5; },
  'cell below OUTSIDE': p => { p.charts[0].cells[0] = -3; },
  'non-integer cell': p => { p.charts[0].cells[0] = 0.5; },
  'otherColors not object': p => { p.charts[0].otherColors = 'x'; },
  'id not string': p => { p.id = 7; },
};
for (const [name, fn] of Object.entries(malformed)) {
  test('loadProjects drops malformed project: ' + name, () => {
    assertEqual(loadProjects(storeRaw([mutate(fn)])), []);
  });
}
test('loadProjects drops bad entries but keeps good ones', () => {
  const good = JSON.parse(JSON.stringify(sample()));
  assertEqual(loadProjects(storeRaw([null, 5, mutate(malformed['null chart']), good])), [good]);
});
test('loadProjects repairs dangling activeChartId', () => {
  const p = mutate(q => { q.activeChartId = 'nope'; });
  assertEqual(loadProjects(storeRaw([p]))[0].activeChartId, p.charts[0].id);
  const e = mutate(q => { q.charts = []; q.activeChartId = 'nope'; });
  assertEqual(loadProjects(storeRaw([e]))[0].activeChartId, null);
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

test('renameProject trims, caps the length, keeps the old name when blank; immutable', () => {
  const p = sample();
  const q = renameProject(p, '  봄 스웨터  ');
  assertEqual([q.name, p.name], ['봄 스웨터', '테스트']);
  assert(q.updatedAt >= p.updatedAt, 'touched');
  assertEqual(renameProject(p, '   '), p, 'blank keeps the project');
  assertEqual(renameProject(p, '테스트'), p, 'same name: no change');
  assertEqual(renameProject(p, 'x'.repeat(100)).name.length, PROJECT_NAME_MAX);
  assertEqual(renameProject(p, null), p);
});

test('removeProject drops only that id; unknown id returns the same list', () => {
  const a = sample(), b = sample();
  const list = [a, b];
  assertEqual(removeProject(list, a.id).map(p => p.id), [b.id]);
  assertEqual(list.length, 2, 'not mutated');
  assert(removeProject(list, 'nope') === list, 'same array');
  const st = memStorage();
  saveProjects(removeProject(list, b.id), st);
  assertEqual(loadProjects(st).map(p => p.id), [a.id], 'saved list survives a reload');
});

// 도안 사진 배색 예시: the colours picked from the pattern photo are kept with the project (hex strings only).
test('photoPalette round-trips through save/load', () => {
  const s = memStorage();
  const p = setPhotoPalette(sample(), ['#f0eadc', '#c6423a']);
  assertEqual(p.photoPalette, ['#f0eadc', '#c6423a']);
  assert(saveProjects([p], s));
  assertEqual(loadProjects(s)[0].photoPalette, ['#f0eadc', '#c6423a']);
});
test('setPhotoPalette with [] removes the field', () => {
  const p = setPhotoPalette(setPhotoPalette(sample(), ['#000000']), []);
  assert(!('photoPalette' in p), 'field removed');
});
test('old save without photoPalette still loads', () => {
  const s = memStorage();
  saveProjects([sample()], s);
  const [q] = loadProjects(s);
  assertEqual(q.photoPalette, undefined);
});
test('invalid photoPalette is dropped, project kept', () => {
  for (const bad of [['red'], Array(13).fill('#000000'), '#000000', []]) {
    const raw = JSON.parse(JSON.stringify(sample()));
    raw.photoPalette = bad;
    const got = loadProjects(memStorage({ [STORAGE_KEY]: JSON.stringify([raw]) }));
    assertEqual(got.length, 1, JSON.stringify(bad));
    assertEqual(got[0].photoPalette, undefined, JSON.stringify(bad));
  }
});
