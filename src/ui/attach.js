// "차트 더하기" mode: a reopened project has no pattern file (only analysis results are stored), so the user
// re-picks the file and the new chart is appended to that project. state.attachTo holds the project id while
// the mode is on; it lives in app state only, never in storage. Pure helpers (unit-tested).
import { newProject } from '../core/project.js';

// The project a picked file should be attached to, or null (no mode, or the target was deleted / has no charts).
export function attachTarget(state) {
  if (!state.attachTo) return null;
  return state.projects.find(p => p.id === state.attachTo && p.charts.length > 0) || null;
}

// Decides which project a newly picked pattern file belongs to: the attach target, or a new project.
export function projectForPick(state, name) {
  const target = attachTarget(state);
  return target ? { project: target, isNew: false } : { project: newProject(name), isNew: true };
}

export const attachNotice = name => `‘${name}’에 차트를 더할 도안 파일을 골라 주세요`;
