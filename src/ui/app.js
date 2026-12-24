import { loadProjects, saveProjects, renameProject, removeProject } from '../core/project.js';
import { createDebouncer } from './util.js';
import { renderOpen, cancelOpenWork } from './step-open.js';
import { renderRegion, cancelRegionWork, releaseRegionCache } from './step-region.js';
import { renderLegend, cancelLegendWork } from './step-legend.js';
import { renderColor, cancelColorWork, clearColorHistory } from './step-color.js';

export const SAVE_DELAY = 500;
export const SAVE_FAIL_MSG = '이 기기에 저장하지 못했어요';

export const state = {
  projects: [],
  project: null,
  source: null, // { kind:'pdf', pdf, pageIndex } | { kind:'image', canvas }
  region: null, // { img: ImageData, rect, cols, rows } set by the region step
  attachTo: null, // project id while 차트 더하기 mode is on (see attach.js); app state only, never stored
  reviewChartId: null, // chart id: the legend step opens straight on 기타 칸 정리 (used up there); never stored
  startPaint: false, // the colour step opens with 칸 칠하기 on (a chart just made blank; used up there); never stored
};

const STEPS = ['open', 'region', 'legend', 'color'];
let saveFailShown = false;

// The notice stays until closed: it says saving failed, which matters until the user has read it.
export function showNotice(msg) {
  const el = document.getElementById('notice');
  const close = document.createElement('button');
  close.type = 'button'; close.className = 'btn small notice-close'; close.textContent = '닫기';
  close.setAttribute('aria-label', '안내 닫기');
  close.addEventListener('click', () => { el.hidden = true; });
  const text = document.createElement('span');
  text.textContent = msg;
  el.replaceChildren(text, close);
  el.hidden = false;
}

// Only projects that hold analysis results are persisted; a freshly opened file is not yet one.
function doSave() {
  const ok = saveProjects(state.projects.filter(p => p.charts.length > 0));
  if (!ok && !saveFailShown) { saveFailShown = true; showNotice(SAVE_FAIL_MSG); }
}
const saver = createDebouncer(doSave, SAVE_DELAY);

export function update(mutator) {
  const next = mutator(state.project);
  state.project = next;
  const i = state.projects.findIndex(p => p.id === next.id);
  if (i >= 0) state.projects[i] = next; else state.projects.unshift(next);
  saver.call();
  return next;
}

export function flushSave() { saver.flush(); }

// Project list edits from the open step (no project needs to be open).
export function renameProjectById(id, name) {
  const i = state.projects.findIndex(p => p.id === id);
  if (i < 0) return null;
  const next = renameProject(state.projects[i], name);
  if (next === state.projects[i]) return next;
  state.projects[i] = next;
  if (state.project?.id === id) state.project = next;
  saver.call();
  return next;
}
export function deleteProjectById(id) {
  state.projects = removeProject(state.projects, id);
  if (state.project?.id === id) { state.project = null; clearColorHistory(); }
  saver.call();
  saver.flush(); // a delete is saved at once
}

export function showError(msg) {
  const el = document.getElementById('error');
  el.textContent = msg || '';
  el.hidden = !msg;
}

export function goTo(step) {
  if (!STEPS.includes(step)) throw new Error('unknown step: ' + step);
  if (step !== 'open') cancelOpenWork();
  if (step !== 'region') cancelRegionWork();
  if (step !== 'legend') cancelLegendWork();
  if (step !== 'color') cancelColorWork();
  if (step === 'open') { releaseRegionCache(); state.region = null; } // drop the page images (~16MB each)
  for (const s of STEPS) document.getElementById('step-' + s).hidden = s !== step;
  if (step === 'open') renderOpen(document.getElementById('step-open'), api);
  else if (step === 'region') renderRegion(document.getElementById('step-region'), api);
  else if (step === 'legend') renderLegend(document.getElementById('step-legend'), api);
  else renderColor(document.getElementById('step-color'), api);
  window.scrollTo(0, 0);
}

// 처음으로 from any step: also ends 차트 더하기 mode, so the next open creates a new project, and drops undo history.
export function startOver() {
  state.attachTo = null;
  goTo('open'); // leaving colour applies pending colour edits first
  clearColorHistory();
}

const api = { state, goTo, update, showError, startOver, renameProject: renameProjectById, deleteProject: deleteProjectById };

export function init() {
  state.projects = loadProjects();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
  window.addEventListener('pagehide', flushSave);
  goTo('open');
}
