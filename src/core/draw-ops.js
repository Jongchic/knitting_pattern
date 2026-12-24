// Drawing a pattern by hand: a blank grid, flood fill and resizing (pure, unit-tested).
import { OUTSIDE } from './classify.js';
import { newProject, addChart } from './project.js';

// Checked only when a chart is made or resized, not on load: analysed charts may be larger.
export const GRID_MIN = 2;
export const GRID_MAX = 200;

const inRange = n => n >= GRID_MIN && n <= GRID_MAX;

// Digits only: Number() would accept '1e2'.
export function parseGridSize(text) {
  const s = String(text).trim();
  return /^\d+$/.test(s) && inRange(Number(s)) ? Number(s) : null;
}

export const defaultGroups = () => [
  { id: 'g0', name: '바탕색', source: [240, 234, 220], color: '#f0eadc' },
  { id: 'g1', name: '무늬색', source: [74, 78, 120], color: '#4a4e78' },
];

export function blankChart(name, cols, rows) {
  return { name, cols, rows, cells: new Array(cols * rows).fill(0), otherColors: {} };
}

export function newMadeProject(name, cols, rows) {
  return addChart({ ...newProject(name), groups: defaultGroups() }, blankChart('차트 1', cols, rows));
}

// Cells connected to `index` through same-valued 4-neighbours. An explicit stack: 40,000 cells would overflow
// recursion.
export function fillCells(chart, index) {
  const { cols, cells } = chart;
  if (!Number.isInteger(index) || index < 0 || index >= cells.length) return [];
  const value = cells[index];
  const seen = new Uint8Array(cells.length);
  const stack = [index], out = [];
  const visit = i => { if (!seen[i] && cells[i] === value) { seen[i] = 1; stack.push(i); } };
  seen[index] = 1;
  while (stack.length) {
    const i = stack.pop();
    out.push(i);
    if (i % cols > 0) visit(i - 1);
    if (i % cols < cols - 1) visit(i + 1);
    if (i >= cols) visit(i - cols);
    if (i + cols < cells.length) visit(i + cols);
  }
  return out;
}

// Where the old grid sits in the new one: adding or removing at the left/top shifts every kept cell.
function placement(chart, edge, delta) {
  const horizontal = edge === 'left' || edge === 'right';
  return {
    cols: chart.cols + (horizontal ? delta : 0),
    rows: chart.rows + (horizontal ? 0 : delta),
    dc: edge === 'left' ? delta : 0,
    dr: edge === 'top' ? delta : 0,
  };
}

export function resizeChart(chart, edge, delta) {
  const { cols, rows, dc, dr } = placement(chart, edge, delta);
  if (!Number.isInteger(delta) || delta === 0 || !inRange(cols) || !inRange(rows)) return chart;
  const cells = new Array(cols * rows).fill(0);
  const otherColors = {};
  for (let i = 0; i < chart.cells.length; i++) {
    const c = i % chart.cols + dc, r = Math.floor(i / chart.cols) + dr;
    if (c < 0 || c >= cols || r < 0 || r >= rows) continue;
    const j = r * cols + c;
    cells[j] = chart.cells[i];
    if (chart.otherColors[i] !== undefined) otherColors[j] = chart.otherColors[i];
  }
  return { ...chart, cols, rows, cells, otherColors };
}

// Would removing cells throw away part of the pattern (anything but background or 차트 밖)?
export function resizeLoses(chart, edge, delta) {
  if (!(delta < 0)) return false;
  const { cols, rows, dc, dr } = placement(chart, edge, delta);
  return chart.cells.some((v, i) => {
    if (v === 0 || v === OUTSIDE) return false;
    const c = i % chart.cols + dc, r = Math.floor(i / chart.cols) + dr;
    return c < 0 || c >= cols || r < 0 || r >= rows;
  });
}

export function resizeProjectChart(project, chartId, edge, delta) {
  const chart = project.charts.find(c => c.id === chartId);
  const next = chart && resizeChart(chart, edge, delta);
  if (next === chart) return project;
  return { ...project, charts: project.charts.map(c => (c === chart ? next : c)), updatedAt: Date.now() };
}
