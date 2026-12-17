import { hexToRgb, rgbToHex } from './color.js';
import { PALETTE_MAX } from './photo-palette.js';

export const STORAGE_KEY = 'knit-colorwork:v1';

const uid = prefix => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const touch = p => ({ ...p, updatedAt: Date.now() });

export function newProject(name) {
  return { id: uid('p'), name, groups: [], charts: [], activeChartId: null, updatedAt: Date.now() };
}

export function addChart(project, chart) {
  const full = pickChart({ ...chart, id: uid('c') });
  return touch({ ...project, charts: [...project.charts, full], activeChartId: full.id });
}

export function setGroupColor(project, idx, hex) {
  return touch({ ...project, groups: project.groups.map((g, i) => (i === idx ? { ...g, color: hex } : g)) });
}

export function resetColors(project) {
  return touch({ ...project, groups: project.groups.map(g => ({ ...g, color: rgbToHex(g.source) })) });
}

// Painting a cell with a real group clears its "other" color record.
export function setCell(project, chartId, index, value) {
  return touch({
    ...project,
    charts: project.charts.map(ch => {
      if (ch.id !== chartId) return ch;
      const cells = ch.cells.slice();
      cells[index] = value;
      const otherColors = { ...ch.otherColors };
      if (value >= 0) delete otherColors[index];
      return { ...ch, cells, otherColors };
    }),
  });
}

// New group whose source and color are both hex; paint cells afterwards with setCell.
export function addGroup(project, hex) {
  const used = new Set(project.groups.map(g => g.id));
  let n = project.groups.length;
  while (used.has('g' + n)) n++;
  const group = { id: 'g' + n, name: '그룹 ' + (project.groups.length + 1), source: hexToRgb(hex), color: hex };
  return touch({ ...project, groups: [...project.groups, group] });
}

// How many times the knit preview (and the saved image) tiles a chart side by side. 1 = the chart once: a garment
// piece (a sweater front) must not come out as two; 2 or 3 suit small repeat motifs. Stored per chart.
export const REPEAT_CHOICES = [1, 2, 3];
export const chartRepeat = c => (REPEAT_CHOICES.includes(c?.repeat) ? c.repeat : 1);

export function setChartRepeat(project, chartId, n) {
  const repeat = REPEAT_CHOICES.includes(n) ? n : 1;
  const ch = project.charts.find(c => c.id === chartId);
  if (!ch || chartRepeat(ch) === repeat) return project;
  return touch({ ...project, charts: project.charts.map(c => (c.id === chartId ? { ...c, repeat } : c)) });
}

export const PROJECT_NAME_MAX = 60;

// Rename: trimmed, at most PROJECT_NAME_MAX chars; a blank name keeps the old one.
export function renameProject(project, name) {
  const clean = String(name ?? '').trim().slice(0, PROJECT_NAME_MAX);
  if (!clean || clean === project.name) return project;
  return touch({ ...project, name: clean });
}

// 도안 사진 배색 예시: colours picked from the pattern photo, kept so the example works after a reopen (the photo
// itself is never stored). An empty list removes them.
export function setPhotoPalette(project, hexes) {
  const { photoPalette, ...rest } = project;
  return touch(hexes.length ? { ...rest, photoPalette: hexes.slice() } : rest);
}

// The list without the project `id` (same array if it is not there).
export function removeProject(projects, id) {
  return projects.some(p => p.id === id) ? projects.filter(p => p.id !== id) : projects;
}

// Explicit allow-lists: only analysis results are persisted, never images.
const pickGroup = g => ({ id: g.id, name: g.name, source: g.source, color: g.color });
// repeat: anything but 1, 2 or 3 (older saves have none) becomes 1.
const pickChart = c => ({
  id: c.id, name: c.name, cols: c.cols, rows: c.rows, cells: c.cells, otherColors: c.otherColors, repeat: chartRepeat(c),
});
const HEX = /^#[0-9a-f]{6}$/i;
const validPalette = v => Array.isArray(v) && v.length > 0 && v.length <= PALETTE_MAX && v.every(h => typeof h === 'string' && HEX.test(h));
// photoPalette is optional; a bad one is dropped here rather than failing validProject, so the project survives.
const pickProject = p => ({
  id: p.id, name: p.name, groups: p.groups.map(pickGroup), charts: p.charts.map(pickChart),
  activeChartId: p.activeChartId, updatedAt: p.updatedAt,
  ...(validPalette(p.photoPalette) ? { photoPalette: p.photoPalette.slice() } : {}),
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = v => Number.isInteger(v);
const validGroup = g => isObj(g) && typeof g.id === 'string' && typeof g.name === 'string'
  && Array.isArray(g.source) && g.source.length === 3 && g.source.every(v => isInt(v) && v >= 0 && v <= 255)
  && typeof g.color === 'string' && /^#[0-9a-f]{6}$/i.test(g.color);
const validChart = (c, nGroups) => isObj(c) && typeof c.id === 'string' && typeof c.name === 'string'
  && isInt(c.cols) && c.cols > 0 && isInt(c.rows) && c.rows > 0
  && Array.isArray(c.cells) && c.cells.length === c.cols * c.rows
  && c.cells.every(v => isInt(v) && v >= -2 && v < nGroups)
  && isObj(c.otherColors);
const validProject = p => isObj(p) && typeof p.id === 'string' && typeof p.name === 'string'
  && Array.isArray(p.groups) && p.groups.every(validGroup)
  && Array.isArray(p.charts) && p.charts.every(c => validChart(c, p.groups.length));

// Returns true on success, false if storage is unavailable or full.
export function saveProjects(projects, storage) {
  try {
    storage ??= globalThis.localStorage;
    storage.setItem(STORAGE_KEY, JSON.stringify(projects.map(pickProject)));
    return true;
  } catch {
    return false;
  }
}

// Invalid projects are dropped; a dangling activeChartId is repaired.
export function loadProjects(storage) {
  try {
    storage ??= globalThis.localStorage;
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data.filter(validProject).map(p => {
      const q = pickProject(p);
      if (!q.charts.some(c => c.id === q.activeChartId)) q.activeChartId = q.charts[0]?.id ?? null;
      if (typeof q.updatedAt !== 'number') q.updatedAt = 0;
      return q;
    });
  } catch {
    return [];
  }
}
