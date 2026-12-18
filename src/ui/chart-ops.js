// Pure helpers for the legend and color steps (unit-tested; no DOM). Every function returns a new
// project and keeps it loadable: names are strings, cells.length stays cols*rows, values stay in range.
import { rgbToHex, deltaE } from '../core/color.js';
import { OTHER, resolveAsBackground, mergeGroups, CLUSTER_MERGE_DE } from '../core/classify.js';
import { defaultRect } from './region-math.js';
import { chartRepeat, REPEAT_CHOICES } from '../core/project.js';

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

// ---------------- canvas size limit ----------------
// iOS Safari leaves a canvas blank above 16,777,216 backing pixels (4096²); stay a little under that.
export const CANVAS_MAX_PIXELS = 16_000_000;
const backing = (wCss, hCss, dpr) => Math.round(wCss * dpr) * Math.round(hCss * dpr);

// Largest whole cell size (css px) whose chart canvas (cols·cell·dpr × rows·cell·dpr) fits under `limit`.
export function maxCellPx(cols, rows, dpr = 1, limit = CANVAS_MAX_PIXELS) {
  let c = Math.floor(Math.sqrt(limit / Math.max(1, cols * rows)) / dpr);
  while (c > 1 && backing(cols * c, rows * c, dpr) > limit) c--;
  return Math.max(1, c);
}

// Knit preview css size for a stitch width and a repeat count (same geometry as render/knit.js).
export function knitSize(cols, rows, stitchW, repeat = 1) {
  return { w: cols * repeat * stitchW, h: rows * stitchW * 0.75 };
}

// Largest stitch width (multiple of 0.5 css px) whose knit canvas fits under `limit`.
export function maxStitchW(cols, rows, dpr = 1, limit = CANVAS_MAX_PIXELS, repeat = 1) {
  const { w, h } = knitSize(cols, rows, 1, repeat);
  let s = Math.floor(Math.sqrt(limit / Math.max(1e-9, w * h)) / dpr * 2) / 2;
  while (s > 0.5 && backing(w * s, h * s, dpr) > limit) s -= 0.5;
  return Math.max(0.5, s);
}

// ---------------- knit repeat (무늬 반복) ----------------
export const KNIT_STITCH_MIN = 6, KNIT_STITCH_MAX = 12; // on-screen preview stitch width range (css px)
export const EXPORT_STITCH = 12; // exported PNG: fixed stitch width at scale 1, the same on every device

// Largest repeat count the canvases take at their normal size: the preview at its smallest stitch on this screen
// and the export at EXPORT_STITCH both stay under the limit without shrinking. 1 is always allowed (a single
// copy that is already too big shrinks its stitch as before).
export function maxKnitRepeat(cols, rows, dpr = 1, limit = CANVAS_MAX_PIXELS) {
  for (let r = REPEAT_CHOICES[REPEAT_CHOICES.length - 1]; r > 1; r--) {
    if (maxStitchW(cols, rows, 1, limit, r) >= EXPORT_STITCH && maxStitchW(cols, rows, dpr, limit, r) >= KNIT_STITCH_MIN) return r;
  }
  return 1;
}

// The repeat actually drawn: the chart's setting, silently lowered to what fits. Preview and export both use it.
export function knitRepeatFor(chart, dpr = 1, limit = CANVAS_MAX_PIXELS) {
  return Math.min(chartRepeat(chart), maxKnitRepeat(chart.cols, chart.rows, dpr, limit));
}

// On-screen preview: fit `repeat` copies into `avail` css px within the stitch range, under the canvas limit.
export function knitPreviewPlan(chart, avail, dpr = 1, limit = CANVAS_MAX_PIXELS) {
  const repeat = knitRepeatFor(chart, dpr, limit);
  const fit = clamp(Math.floor((avail || 340) / (chart.cols * repeat) * 2) / 2, KNIT_STITCH_MIN, KNIT_STITCH_MAX);
  const stitchW = Math.min(fit, maxStitchW(chart.cols, chart.rows, dpr, limit, repeat));
  return { repeat, stitchW, ...knitSize(chart.cols, chart.rows, stitchW, repeat) };
}

// Exported PNG (scale 1): same repeat as the preview on this screen, at EXPORT_STITCH unless even one copy is too big.
export function knitExportPlan(chart, dpr = 1, limit = CANVAS_MAX_PIXELS) {
  const repeat = knitRepeatFor(chart, dpr, limit);
  const stitchW = Math.min(EXPORT_STITCH, maxStitchW(chart.cols, chart.rows, 1, limit, repeat));
  return { repeat, stitchW, ...knitSize(chart.cols, chart.rows, stitchW, repeat) };
}

// Backing-store scale for a wCss×hCss canvas: the screen's dpr, lowered only when the canvas would be too big.
export function safeDpr(wCss, hCss, dpr = 1, limit = CANVAS_MAX_PIXELS) {
  if (backing(wCss, hCss, dpr) <= limit) return dpr;
  let d = Math.sqrt(limit / Math.max(1e-9, wCss * hCss));
  while (d > 0.01 && backing(wCss, hCss, d) > limit) d *= 0.99;
  return d;
}

// Adds a second chart analysed with its own new groups (legend or clustering) without breaking earlier
// charts: the new groups go after the existing ones and the chart's group indexes are shifted to match.
export function appendGroupsForChart(project, newGroups, cells) {
  const base = project.groups.length;
  const used = new Set(project.groups.map(g => g.id));
  let n = base;
  const added = newGroups.map((g, k) => {
    while (used.has('g' + n)) n++;
    used.add('g' + n);
    const name = g.name === defaultGroupName(k) ? defaultGroupName(base + k) : g.name;
    return { ...g, id: 'g' + n, name };
  });
  return { groups: [...project.groups, ...added], cells: cells.map(v => (v >= 0 ? v + base : v)) };
}

// '범례 없음' on a later chart: a cluster within CLUSTER_MERGE_DE of an existing group's *source* (its colour in the
// pattern, not the colour the user picked) is that group's yarn, so its cells join that group instead of a duplicate
// group being appended. Only the unmatched clusters are appended (renumbered after the existing groups). Not used
// for a chart's own legend: decision #10 keeps those groups apart.
export function reuseOrAppendGroups(project, newGroups, cells, maxDeltaE = CLUSTER_MERGE_DE) {
  const target = newGroups.map(g => {
    let best = -1, bestD = maxDeltaE;
    project.groups.forEach((e, i) => { const d = deltaE(g.source, e.source); if (d < bestD) { bestD = d; best = i; } });
    return best;
  });
  const fresh = newGroups.filter((_, k) => target[k] < 0)
    .map((g, k) => ({ ...g, name: g.name === defaultGroupName(newGroups.indexOf(g)) ? defaultGroupName(k) : g.name }));
  const freshIdx = new Map(); let n = 0;
  newGroups.forEach((_, k) => { if (target[k] < 0) freshIdx.set(k, n++); });
  const appended = appendGroupsForChart(project, fresh, cells.map(v => (v >= 0 && target[v] < 0 ? freshIdx.get(v) : v)));
  // appendGroupsForChart shifted the fresh indices; put the reused ones (still the original k) back on their groups.
  return { groups: appended.groups, cells: appended.cells.map((v, i) => (cells[i] >= 0 && target[cells[i]] >= 0 ? target[cells[i]] : v)) };
}
