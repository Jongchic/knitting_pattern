// Undo/redo for the colour step (pure, unit-tested). In memory only: never stored.
// A step is a snapshot of what the colour step can change: the groups and each chart (by id, with its cells and
// its 무늬 반복 count). Projects are updated immutably, so a snapshot holds references, not copies.

import { chartRepeat } from '../core/project.js';

export const HISTORY_CAP = 100;
export const COALESCE_MS = 500; // a colour picker drag: input events closer than this are one step

// Stack of "before" snapshots. push(snap, key): a push with the same key as the previous one, within
// coalesceMs of it, extends that step instead of adding one (seal() ends that). Any push clears redo.
export function createHistory({ cap = HISTORY_CAP, coalesceMs = COALESCE_MS, now = () => Date.now() } = {}) {
  let undo = [], redo = [], lastKey = null, lastAt = 0;
  let stepUndo = null; // what the open keyed step replaced: { redo, dropped } (for revertIfUnchanged)
  return {
    push(snap, key = null) {
      const t = now();
      if (key !== null && key === lastKey && t - lastAt <= coalesceMs) { lastAt = t; return false; }
      undo.push(snap);
      const dropped = undo.length > cap ? undo.shift() : undefined;
      stepUndo = { redo, dropped };
      redo = [];
      lastKey = key; lastAt = t;
      return true;
    },
    seal() { lastKey = null; },
    // An open keyed step (a picker drag) that has come back to where it began is no step at all: drop it and give
    // back the redo stack it cleared. same(a, b) compares snapshots.
    revertIfUnchanged(current, same) {
      if (lastKey === null || !undo.length || !same(undo[undo.length - 1], current)) return false;
      undo.pop();
      if (stepUndo.dropped !== undefined) undo.unshift(stepUndo.dropped);
      redo = stepUndo.redo;
      lastKey = null;
      return true;
    },
    // current: snapshot of the state now. Returns the snapshot to restore, or null.
    undo(current) {
      if (!undo.length) return null;
      lastKey = null;
      redo.push(current);
      return undo.pop();
    },
    redo(current) {
      if (!redo.length) return null;
      lastKey = null;
      undo.push(current);
      return redo.pop();
    },
    clear() { undo = []; redo = []; lastKey = null; },
    get canUndo() { return undo.length > 0; },
    get canRedo() { return redo.length > 0; },
    get size() { return undo.length; },
  };
}

export function snapshotOf(project) {
  return { groups: project.groups, charts: project.charts };
}

const sameChart = (a, b) => {
  if (a === b) return true;
  // cols/rows too: a resize can keep the same cells in another shape.
  if (a.id !== b.id || a.cols !== b.cols || a.rows !== b.rows) return false;
  if (a.cells.length !== b.cells.length || chartRepeat(a) !== chartRepeat(b)) return false;
  for (let i = 0; i < a.cells.length; i++) if (a.cells[i] !== b.cells[i]) return false;
  return JSON.stringify(a.otherColors || {}) === JSON.stringify(b.otherColors || {});
};

// True when two snapshots show the same groups and cells (a no-op edit is not an undo step).
export function sameSnapshot(a, b) {
  if (a.charts.length !== b.charts.length) return false;
  if (a.groups !== b.groups && JSON.stringify(a.groups) !== JSON.stringify(b.groups)) return false;
  return a.charts.every((c, i) => sameChart(c, b.charts[i]));
}

// The project with `snap` restored. Charts are matched by id: a chart missing from the snapshot is kept as is,
// a snapshot chart no longer in the project is not brought back. If the active chart did not change but another
// one did, that chart becomes active so the user sees what was undone.
export function restoreSnapshot(project, snap) {
  const byId = new Map(snap.charts.map(c => [c.id, c]));
  const charts = project.charts.map(c => byId.get(c.id) || c);
  const changed = charts.filter((c, i) => !sameChart(c, project.charts[i])).map(c => c.id);
  let activeChartId = project.activeChartId;
  if (changed.length && !changed.includes(activeChartId)) activeChartId = changed[0];
  return { ...project, groups: snap.groups, charts, activeChartId, updatedAt: Date.now() };
}
