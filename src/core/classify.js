import { deltaE, rgbToHex } from './color.js';

export const OTHER = -1, OUTSIDE = -2, OTHER_DELTA_E = 25;

// Each cell goes to its nearest group; only then is the threshold applied.
export function classifyCells(colors, groups, threshold = OTHER_DELTA_E) {
  const cells = new Array(colors.length);
  const otherColors = {};
  for (let i = 0; i < colors.length; i++) {
    let best = -1, bestD = Infinity;
    for (let g = 0; g < groups.length; g++) {
      const d = deltaE(colors[i], groups[g].source);
      if (d < bestD) { bestD = d; best = g; }
    }
    if (best >= 0 && bestD <= threshold) {
      cells[i] = best;
    } else {
      cells[i] = OTHER;
      otherColors[i] = colors[i].slice();
    }
  }
  return { cells, otherColors };
}

// Greedy clustering for charts without a legend.
// Cells (or clusters) closer than this are one colour when grouping a chart without a legend.
export const CLUSTER_MERGE_DE = 12;

export function clusterGroups(colors, mergeDeltaE = CLUSTER_MERGE_DE, minShare = 0.01) {
  const clusters = []; // { sum: [r,g,b], n, center: [r,g,b] }
  for (const c of colors) {
    let best = null, bestD = Infinity;
    for (const k of clusters) {
      const d = deltaE(c, k.center);
      if (d <= mergeDeltaE && d < bestD) { bestD = d; best = k; }
    }
    if (!best) {
      best = { sum: [0, 0, 0], n: 0, center: c.slice() };
      clusters.push(best);
    }
    best.n++;
    for (let j = 0; j < 3; j++) best.sum[j] += c[j];
    best.center = best.sum.map(v => v / best.n);
  }
  const total = colors.length;
  // Stable sort keeps first-seen order on equal counts.
  // "<=" so that exactly minShare (e.g. 1 of 100 cells at 1%) is dropped, per the plan's example.
  return clusters
    .filter(k => k.n / total > minShare)
    .sort((a, b) => b.n - a.n)
    .map((k, i) => {
      const source = k.center.map(Math.round);
      return { id: 'g' + i, name: '그룹 ' + (i + 1), source, color: rgbToHex(source) };
    });
}

// Most common group among given cell values (ignores OTHER/OUTSIDE); ties -> lowest index; none -> -1.
function mostCommon(values) {
  const counts = new Map();
  for (const v of values) if (v >= 0) counts.set(v, (counts.get(v) || 0) + 1);
  let best = -1, bestN = 0;
  for (const [g, n] of counts) {
    if (n > bestN || (n === bestN && g < best)) { best = g; bestN = n; }
  }
  return best;
}

export function dominantGroup(chart) {
  const g = mostCommon(chart.cells);
  return g < 0 ? 0 : g;
}

export function resolveAsBackground(chart, index) {
  const { cols, rows, cells } = chart;
  const x = index % cols, y = Math.floor(index / cols);
  const neighbors = [];
  if (y > 0) neighbors.push(cells[index - cols]);
  if (y < rows - 1) neighbors.push(cells[index + cols]);
  if (x > 0) neighbors.push(cells[index - 1]);
  if (x < cols - 1) neighbors.push(cells[index + 1]);
  let g = mostCommon(neighbors);
  if (g < 0) g = mostCommon(cells);
  if (g < 0) return { ...chart, cells: cells.slice(), otherColors: { ...chart.otherColors } };
  const newCells = cells.slice();
  newCells[index] = g;
  const otherColors = { ...chart.otherColors };
  delete otherColors[index];
  return { ...chart, cells: newCells, otherColors };
}

export function mergeGroups(project, keepIdx, dropIdx) {
  if (keepIdx === dropIdx) return project;
  const remap = v => {
    if (v < 0) return v;
    if (v === dropIdx) v = keepIdx;
    return v > dropIdx ? v - 1 : v;
  };
  return {
    ...project,
    groups: project.groups.filter((_, i) => i !== dropIdx),
    charts: project.charts.map(ch => ({ ...ch, cells: ch.cells.map(remap) })),
  };
}
