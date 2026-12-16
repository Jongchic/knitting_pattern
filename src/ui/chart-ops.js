// Pure helpers for the legend and color steps (unit-tested; no DOM). Every function returns a new
// project and keeps it loadable: names are strings, cells.length stays cols*rows, values stay in range.
import { rgbToHex, deltaE } from '../core/color.js';
import { OTHER, resolveAsBackground, mergeGroups } from '../core/classify.js';
import { defaultRect } from './region-math.js';

const touch = p => ({ ...p, updatedAt: Date.now() });
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clampByte = v => clamp(Math.round(v), 0, 255);

export const defaultGroupName = i => '그룹 ' + (i + 1);

// items: [{ rgb, name }]; an empty name becomes "그룹 N".
export function makeGroups(items) {
  return items.map(({ rgb, name }, i) => {
    const source = rgb.map(clampByte);
    return { id: 'g' + i, name: String(name ?? '').trim() || defaultGroupName(i), source, color: rgbToHex(source) };
  });
}

export function renameGroup(project, idx, name) {
  if (!Number.isInteger(idx) || idx < 0 || idx >= project.groups.length) return project;
  const clean = String(name ?? '').trim() || defaultGroupName(idx);
  return touch({ ...project, groups: project.groups.map((g, i) => (i === idx ? { ...g, name: clean } : g)) });
}

// Paint many cells at once (one project update per user action). Indexes outside the chart are skipped, so the
// cells array can never grow (a longer array makes loadProjects drop the whole project).
export function setCells(project, chartId, indices, value) {
  if (!Number.isInteger(value) || value < -2 || value >= project.groups.length) return project;
  return touch({
    ...project,
    charts: project.charts.map(ch => {
      if (ch.id !== chartId) return ch;
      const cells = ch.cells.slice();
      const otherColors = { ...ch.otherColors };
      for (const i of indices) {
        if (!Number.isInteger(i) || i < 0 || i >= cells.length) continue;
        cells[i] = value;
        if (value !== OTHER) delete otherColors[i];
      }
      return { ...ch, cells, otherColors };
    }),
  });
}

// "무늬 아님": each given OTHER cell takes the group around it.
export function resolveCellsAsBackground(project, chartId, indices) {
  return touch({
    ...project,
    charts: project.charts.map(ch => {
      if (ch.id !== chartId) return ch;
      let cur = ch;
      for (const i of indices) {
        if (Number.isInteger(i) && i >= 0 && i < cur.cells.length && cur.cells[i] === OTHER) cur = resolveAsBackground(cur, i);
      }
      return cur;
    }),
  });
}

export function mergeProjectGroups(project, keepIdx, dropIdx) {
  const n = project.groups.length;
  const ok = i => Number.isInteger(i) && i >= 0 && i < n;
  if (!ok(keepIdx) || !ok(dropIdx) || keepIdx === dropIdx) return project;
  return touch(mergeGroups(project, keepIdx, dropIdx));
}

// OTHER cells grouped by similar color (greedy), biggest first. rgb = rounded mean.
export function groupOtherCells(chart, tol = 12) {
  const clusters = [];
  for (let i = 0; i < chart.cells.length; i++) {
    if (chart.cells[i] !== OTHER) continue;
    const c = chart.otherColors[i] || [136, 136, 136];
    let best = null, bestD = Infinity;
    for (const k of clusters) {
      const d = deltaE(c, k.center);
      if (d <= tol && d < bestD) { bestD = d; best = k; }
    }
    if (!best) { best = { indices: [], sum: [0, 0, 0], center: c.slice() }; clusters.push(best); }
    best.indices.push(i);
    for (let j = 0; j < 3; j++) best.sum[j] += c[j];
    best.center = best.sum.map(v => v / best.indices.length);
  }
  return clusters
    .sort((a, b) => b.indices.length - a.indices.length)
    .map(k => ({ indices: k.indices, rgb: k.center.map(Math.round) }));
}

export function countCells(chart, nGroups) {
  const groups = new Array(nGroups).fill(0);
  let other = 0, outside = 0;
  for (const v of chart.cells) {
    if (v >= 0) groups[v]++; else if (v === OTHER) other++; else outside++;
  }
  return { groups, other, outside };
}

// Cell indexes on the line between two cells, both ends included (fast drags skip cells).
export function bresenhamCells(a, b, cols) {
  let x = a % cols, y = Math.floor(a / cols);
  const x1 = b % cols, y1 = Math.floor(b / cols);
  const dx = Math.abs(x1 - x), dy = -Math.abs(y1 - y), sx = x < x1 ? 1 : -1, sy = y < y1 ? 1 : -1;
  let err = dx + dy;
  const out = [];
  for (;;) {
    out.push(y * cols + x);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return out;
}

// Starting legend rect: the biggest free band around the chart (legends sit beside or under it).
export function suggestLegendRect(W, H, chart) {
  const bands = [
    { x: 0, y: chart.y + chart.h, w: W, h: H - chart.y - chart.h },
    { x: 0, y: 0, w: W, h: chart.y },
    { x: chart.x + chart.w, y: 0, w: W - chart.x - chart.w, h: H },
    { x: 0, y: 0, w: chart.x, h: H },
  ].filter(b => b.w >= 40 && b.h >= 40);
  if (!bands.length) return defaultRect(W, H);
  const b = bands.reduce((m, c) => (c.w * c.h > m.w * m.h ? c : m));
  const pad = Math.min(4, Math.floor(Math.min(b.w, b.h) / 4));
  return { x: Math.round(b.x + pad), y: Math.round(b.y + pad), w: Math.round(b.w - 2 * pad), h: Math.round(b.h - 2 * pad) };
}

export function sanitizeFilename(name) {
  return String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim() || '배색';
}

// Pixel size per cell so `cols` cells fit in `avail` css px, within [lo, hi]. Unmeasured (0) width -> 340.
export function fitSize(avail, cols, lo, hi) {
  return clamp(Math.floor((avail || 340) / Math.max(1, cols)), lo, hi);
}
