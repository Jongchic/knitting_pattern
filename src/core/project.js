import { hexToRgb, rgbToHex } from './color.js';

export const STORAGE_KEY = 'knit-colorwork:v1';

const uid = prefix => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const touch = p => ({ ...p, updatedAt: Date.now() });

export function newProject(name) {
  return { id: uid('p'), name, groups: [], charts: [], activeChartId: null, updatedAt: Date.now() };
}

export function addChart(project, chart) {
  const full = { ...chart, id: uid('c') };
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

// Returns true on success, false if storage is unavailable or full.
export function saveProjects(projects, storage = globalThis.localStorage) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(projects));
    return true;
  } catch {
    return false;
  }
}

export function loadProjects(storage = globalThis.localStorage) {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data.filter(p => p && Array.isArray(p.groups) && Array.isArray(p.charts)) : [];
  } catch {
    return [];
  }
}
