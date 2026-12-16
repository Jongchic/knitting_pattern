import { loadProjects, saveProjects } from '../core/project.js';
import { createDebouncer } from './util.js';
import { renderOpen, cancelOpenWork } from './step-open.js';
import { renderRegion, cancelRegionWork, releaseRegionCache } from './step-region.js';

export const SAVE_DELAY = 500;
export const SAVE_FAIL_MSG = '이 기기에 저장하지 못했어요';

export const state = {
  projects: [],
  project: null,
  source: null, // { kind:'pdf', pdf, pageIndex } | { kind:'image', canvas }
  region: null, // { img: ImageData, rect, cols, rows } set by the region step
};

const STEPS = ['open', 'region', 'legend', 'color'];
let saveFailShown = false;

function showNotice(msg) {
  const el = document.getElementById('notice');
  el.textContent = msg;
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

export function showError(msg) {
  const el = document.getElementById('error');
  el.textContent = msg || '';
  el.hidden = !msg;
}

export function goTo(step) {
  if (!STEPS.includes(step)) throw new Error('unknown step: ' + step);
  if (step !== 'open') cancelOpenWork();
  if (step !== 'region') cancelRegionWork();
  if (step === 'open') releaseRegionCache();
  for (const s of STEPS) document.getElementById('step-' + s).hidden = s !== step;
  if (step === 'open') renderOpen(document.getElementById('step-open'), api);
  else if (step === 'region') renderRegion(document.getElementById('step-region'), api);
  else renderPlaceholder(document.getElementById('step-' + step), step);
  window.scrollTo(0, 0);
}

// Later tasks replace these with the real region/legend/color steps.
function renderPlaceholder(root, step) {
  root.replaceChildren();
  const p = document.createElement('p');
  p.textContent = `'${step}' 단계는 아직 준비 중이에요.`;
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'btn';
  back.textContent = '처음으로';
  back.addEventListener('click', () => goTo('open'));
  root.append(p, back);
}

const api = { state, goTo, update, showError };

export function init() {
  state.projects = loadProjects();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
  window.addEventListener('pagehide', flushSave);
  goTo('open');
}
