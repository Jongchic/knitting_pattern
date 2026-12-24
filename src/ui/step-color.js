// "Color" step: pick a yarn colour per group and see the chart and the knitted-fabric preview.
// Only the project (groups + cell indexes) is ever stored; canvases are redrawn from it.
import { setGroupColor, resetColors, addGroup, setChartRepeat, REPEAT_CHOICES, setPhotoPalette } from '../core/project.js';
import { extractPhotoPalette } from '../core/photo-palette.js';
import { applyPreset, PRESETS } from '../core/presets.js';
import { drawChart, drawOutsideCell, drawBoldLines } from '../render/chart.js';
import { drawKnit, exportPng } from '../render/knit.js';
import { OUTSIDE } from '../core/classify.js';
import { fillCells, resizeProjectChart } from '../core/draw-ops.js';
import {
  setCells, mergeProjectGroups, renameGroup, countCells, bresenhamCells, sanitizeFilename, fitSize,
  maxCellPx, safeDpr, maxKnitRepeat, knitPreviewPlan, knitExportPlan,
} from './chart-ops.js';
import { el, button } from './util.js';
import { createPhotoPicker } from './photo-picker.js';
import { createResizePanel } from './resize-panel.js';
import { createHistory, snapshotOf, sameSnapshot, restoreSnapshot } from './history.js';

const NEW_GROUP_COLORS = ['#e0a030', '#4a8f6a', '#8a5fb0', '#d0607a'];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const screenDpr = () => globalThis.devicePixelRatio || 1;
const CELL_MIN = 4, CELL_MAX = 40;
export const EXPORT_ERROR = '이미지를 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.';
export const LONG_PRESS_HINT = '이미지를 길게 눌러 저장하세요.';
export const REPEAT_LABEL = '무늬 반복';
export const PHOTO_FALLBACK_MSG = '불러올 도안 사진이 없어서 기본 예시 색으로 칠했어요. 도안 파일을 열어 둔 작업에서는 사진에서 색을 뽑을 수 있어요.';
export const PHOTO_REPICK = '사진 다시 고르기';
export const photoFewerMsg = n => `사진에서 ${n}색만 찾아서 일부 그룹이 같은 색으로 칠해졌어요. 사진을 다시 골라 보세요.`;
export const REVIEW_LABEL = '기타 칸 정리';
export const TOOL_BRUSH = '붓';
export const TOOL_FILL = '채우기';
export { RESIZE_LABEL } from './resize-panel.js';
export const GRAY_LABEL = '흑백으로 보기';
export const GRAY_EXPORT_HINT = '흑백 보기는 화면에서만 적용돼요. 저장한 이미지는 컬러예요.';

let token = 0;
let rootRef = null;
let cleanups = [];
let flushPending = null;

// Undo/redo of colour-step edits: in memory only, for one project. `tip` is the project as the colour step last
// left it; if the project changed elsewhere (a chart added, another project opened) the history is dropped, so an
// undo can never bring back an old set of charts.
const edits = createHistory(); // named to avoid shadowing window.history
let historyOwner = null; // { id, tip }
export function clearColorHistory() { edits.clear(); historyOwner = null; }
export const UNDO_LABEL = '되돌리기';
export const REDO_LABEL = '다시 하기';
// Ctrl/Cmd+Z undo; Ctrl/Cmd+Shift+Z and Ctrl+Y redo. Returns 'undo' | 'redo' | null.
export function historyKey(e) {
  if (e.altKey || !(e.ctrlKey || e.metaKey)) return null;
  // e.key decides when it is a Latin letter (QWERTZ: key 'y' sits on code KeyZ); otherwise (a Korean layout gives
  // 'ㅋ' / 'ㅛ') fall back to the physical key
  let k = String(e.key || '').toLowerCase();
  if (!/^[a-z]$/.test(k)) k = e.code === 'KeyZ' ? 'z' : e.code === 'KeyY' ? 'y' : k;
  if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (k === 'y' && e.ctrlKey && !e.shiftKey) return 'redo';
  return null;
}
const NON_TEXT_INPUTS = new Set(['color', 'checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'image']);
const typesText = t => !!t && (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT'
  || (t.tagName === 'INPUT' && !NON_TEXT_INPUTS.has(t.type)));

// Applies unsaved colour edits, stops animation frames and listeners, frees canvases.
// app.goTo calls this when leaving 'color'.
export function cancelColorWork() {
  flushPending?.(); flushPending = null;
  token++;
  for (const c of cleanups) c();
  cleanups = [];
  rootRef?.replaceChildren();
  rootRef = null;
}

export const KNIT_IDLE_MS = 150; // knit preview redraw delay while a colour picker is being dragged

export function renderColor(root, app) {
  const { state, goTo, update, showError } = app;
  const { startOver } = app;
  cancelColorWork();
  state.attachTo = null; // arriving at colour ends 차트 더하기 mode
  const startPaint = !!state.startPaint;
  state.startPaint = false;
  rootRef = root;
  const my = ++token;
  showError('');
  root.replaceChildren();
  if (!state.project) { goTo('open'); return; }
  if (!state.project.groups.length || !state.project.charts.length) {
    // drawKnit cannot draw without groups: never reach it
    root.append(el('p', { textContent: '아직 분석한 차트가 없어요. 처음으로 돌아가 도안을 열어 주세요.' }),
      button('처음으로', '', startOver));
    return;
  }

  const P = () => state.project;
  if (!historyOwner || historyOwner.id !== P().id || historyOwner.tip !== P()) edits.clear();
  historyOwner = { id: P().id, tip: P() };
  const chartOf = () => P().charts.find(c => c.id === P().activeChartId) || P().charts[0];
  let mode = startPaint ? 'paint' : 'view'; // 'view' | 'paint' | 'merge'
  let paintGroup = startPaint ? 1 : 0; // group index, or OUTSIDE ("차트 밖"); syncMode keeps it in range
  let tool = TOOL_BRUSH;     // paint mode: TOOL_BRUSH | TOOL_FILL
  let fingerPaints = true;   // paint mode: a finger paints (true) or scrolls (false)
  let cellPx = 0;            // chart cell size in css px
  let mergeSel = [];
  let mergeAsk = false;
  let rows = [];             // group row controls
  let chartDpr = 1;          // backing-store scale the chart canvas was last drawn with
  let gray = false;          // 흑백으로 보기: view only (never stored, not an undo step); resets when leaving the step

  // ---------------- frame scheduling: colour edits and redraws coalesce into one frame ----------------
  const pendingColors = new Map();
  const dirty = { chart: false, knit: false };
  let raf = 0;
  const flushColors = () => {
    if (!pendingColors.size) return;
    const entries = [...pendingColors]; pendingColors.clear();
    // one colour picker drag (until a pause of COALESCE_MS, blur or another edit) is one undo step
    commit(p => entries.reduce((q, [i, hex]) => setGroupColor(q, i, hex), p), 'color:' + entries.map(e => e[0]).join(','));
  };
  // The knit preview is the slow part (~40ms on a 139x97 chart): while a colour picker is dragged only the chart
  // is redrawn each frame; the knit follows on 'change' or once the picker has been still for KNIT_IDLE_MS.
  let knitTimer = 0;
  const knitLater = () => {
    clearTimeout(knitTimer);
    knitTimer = setTimeout(() => { knitTimer = 0; if (my === token) schedule(false, true); }, KNIT_IDLE_MS);
  };
  flushPending = () => {
    flushColors();
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    clearTimeout(knitTimer); knitTimer = 0;
  };
  function frame() {
    raf = 0;
    if (my !== token) return;
    flushColors();
    if (dirty.chart) drawChartNow();
    if (dirty.knit) drawKnitNow();
    dirty.chart = dirty.knit = false;
  }
  const schedule = (chart, knit) => {
    dirty.chart ||= chart; dirty.knit ||= knit;
    if (!raf) raf = requestAnimationFrame(frame);
  };
  const drawNowSync = () => {
    dirty.chart = dirty.knit = true;
    if (raf) cancelAnimationFrame(raf);
    clearTimeout(knitTimer); knitTimer = 0;
    frame();
  };
  cleanups.push(() => { if (raf) cancelAnimationFrame(raf); raf = 0; clearTimeout(knitTimer); knitTimer = 0; });

  // ---------------- undo / redo ----------------
  // Every project edit in this step goes through commit(): one undo step each (key: coalesce, see flushColors).
  function commit(mutator, key = null) {
    const before = P(), next = mutator(before);
    if (next === before || sameSnapshot(snapshotOf(before), snapshotOf(next))) return false;
    edits.push(snapshotOf(before), key);
    update(() => next);
    historyOwner.tip = P();
    closeExport(); // the saved image no longer matches
    if (key !== null) edits.revertIfUnchanged(snapshotOf(P()), sameSnapshot); // a drag back to the start colour
    syncHistory();
    return true;
  }
  function stepHistory(dir) {
    if (stroke) return; // mid-stroke: the stroke is not a step yet
    flushColors();
    edits.seal();
    const cur = snapshotOf(P());
    const snap = dir === 'undo' ? edits.undo(cur) : edits.redo(cur);
    if (!snap) { syncHistory(); return; }
    const prev = chartOf();
    update(p => restoreSnapshot(p, snap));
    historyOwner.tip = P();
    closeExport();
    mergeSel = []; mergeAsk = false;
    buildTabs(); buildGroups();
    const now = chartOf();
    if (now.id !== prev.id || now.cols !== prev.cols || now.rows !== prev.rows) fitChart();
    drawNowSync();
    syncHistory();
  }
  const undoBtn = button(UNDO_LABEL, '', () => stepHistory('undo'));
  const redoBtn = button(REDO_LABEL, '', () => stepHistory('redo'));
  undoBtn.setAttribute('aria-keyshortcuts', 'Control+Z Meta+Z');
  redoBtn.setAttribute('aria-keyshortcuts', 'Control+Shift+Z Meta+Shift+Z Control+Y');
  function syncHistory() {
    undoBtn.disabled = !edits.canUndo;
    redoBtn.disabled = !edits.canRedo;
  }
  const onKey = e => {
    const which = historyKey(e);
    if (!which || typesText(e.target)) return; // a text field keeps its own undo
    e.preventDefault();
    stepHistory(which);
  };
  document.addEventListener('keydown', onKey);
  cleanups.push(() => document.removeEventListener('keydown', onKey));

  // ---------------- layout ----------------
  const top = el('div', { className: 'color-top' }, el('h2', { textContent: P().name }));
  const topActions = el('div', { className: 'actions' });
  top.append(topActions);
  const tabs = el('div', { className: 'tabs', role: 'tablist' });
  const presetBox = el('div', { className: 'actions presets' });
  const photoBox = el('div', { className: 'photo-box', hidden: true });
  const groupList = el('ul', { className: 'group-list' });
  const toolbar = el('div', { className: 'actions' });
  const mergeBar = el('div', { className: 'inline-notice', hidden: true });
  const paintBar = el('div', { className: 'actions', hidden: true });
  const chartScroll = el('div', { className: 'chart-scroll' });
  const chartCanvas = el('canvas', { className: 'chart-canvas' });
  chartScroll.append(chartCanvas);
  const knitScroll = el('div', { className: 'knit-scroll' });
  const knitCanvas = el('canvas', { className: 'knit-canvas' });
  knitScroll.append(knitCanvas);
  const zoomRow = el('div', { className: 'zoom-row' });
  const resizePanel = createResizePanel({
    getChart: () => chartOf(),
    onApply(edge, delta) {
      if (stroke) return; // its cell indexes belong to the old size
      flushColors();
      if (!commit(p => resizeProjectChart(p, chartOf().id, edge, delta))) return;
      fitChart(); syncGroups(); syncRepeat(); drawNowSync();
      resizePanel.sync();
    },
  });
  const chartBox = el('section', { className: 'view-box' },
    el('div', { className: 'stage-head' }, el('h2', { textContent: '차트 보기' }), zoomRow), chartScroll, resizePanel.host);
  // 무늬 반복: copies of the chart side by side in the knit preview and the saved image (per chart, an undo step)
  const repeatLabel = el('span', { className: 'repeat-label', id: 'knit-repeat-label', textContent: REPEAT_LABEL });
  const repeatSeg = el('div', { className: 'seg repeat-seg', role: 'group' });
  repeatSeg.setAttribute('aria-labelledby', repeatLabel.id);
  const repeatBtns = REPEAT_CHOICES.map(n => {
    const b = button(`${n}번`, 'seg-btn', () => {
      flushColors();
      if (commit(p => setChartRepeat(p, chartOf().id, n))) schedule(false, true);
      syncRepeat();
    });
    b.dataset.repeat = String(n);
    repeatSeg.append(b);
    return b;
  });
  const knitBox = el('section', { className: 'view-box' },
    el('div', { className: 'stage-head' }, el('h2', { textContent: '편물 보기' })), knitScroll,
    el('div', { className: 'repeat-row' }, repeatLabel, repeatSeg));
  const views = el('div', { className: 'views' }, chartBox, knitBox);
  // 기타 칸 정리: back to the review of cells that matched no group (only shown while the chart has some)
  const reviewBtn = button('', '', () => {
    flushPending?.();
    state.reviewChartId = chartOf().id;
    goTo('legend');
  });
  const reviewRow = el('div', { className: 'actions' }, reviewBtn);
  const grayBtn = button(GRAY_LABEL, '', () => {
    gray = !gray;
    views.classList.toggle('gray', gray);
    grayBtn.setAttribute('aria-pressed', String(gray));
  });
  grayBtn.setAttribute('aria-pressed', 'false');
  const viewRow = el('div', { className: 'actions' }, grayBtn);
  const saveRow = el('div', { className: 'actions' },
    button('이미지로 저장', 'primary', exportImage));
  const exportPanel = el('div', { className: 'export-panel', hidden: true });
  // pinned to the bottom of the screen: reachable with a thumb wherever the page is scrolled
  const historyBar = el('div', { className: 'actions history-bar sticky-bar' }, undoBtn, redoBtn);
  root.append(top, tabs,
    el('h2', { textContent: '빠른 배색' }), presetBox, photoBox,
    el('h2', { textContent: '그룹 색' }), groupList, toolbar, mergeBar, paintBar, reviewRow,
    viewRow, views, saveRow, exportPanel, historyBar);
  cleanups.push(() => {
    chartCanvas.width = chartCanvas.height = 0; knitCanvas.width = knitCanvas.height = 0;
  });

  // ---------------- top bar: more charts, start over ----------------
  // With the pattern file still open: pick a page and go straight to the region. A reopened project has no
  // file (only analysis results are stored): 차트 더하기 mode asks for the file again on the open step.
  const src = state.source;
  if (!src) {
    topActions.append(button('차트 하나 더', '', () => {
      flushPending?.();
      state.region = null;
      state.attachTo = P().id;
      goTo('open');
    }));
  } else {
    let pageSel = null;
    if (src.kind === 'pdf') {
      pageSel = el('select', { className: 'page-select' });
      pageSel.setAttribute('aria-label', '추가할 차트가 있는 쪽');
      for (let i = 0; i < src.pdf.pageCount; i++) pageSel.append(el('option', { value: String(i), textContent: `${i + 1}쪽` }));
      pageSel.value = String(src.pageIndex ?? 0);
      topActions.append(pageSel);
    }
    topActions.append(button('차트 하나 더', '', () => {
      flushPending?.();
      state.region = null; // a new chart starts from a fresh suggestion
      if (pageSel && Number(pageSel.value) !== src.pageIndex) state.source = { kind: 'pdf', pdf: src.pdf, pageIndex: Number(pageSel.value) };
      goTo('region');
    }));
  }
  topActions.append(button('처음으로', '', startOver));

  // ---------------- tabs ----------------
  function buildTabs() {
    tabs.replaceChildren();
    tabs.hidden = P().charts.length < 2;
    P().charts.forEach(ch => {
      const b = button(ch.name, 'tab', () => {
        if (ch.id === chartOf().id) return;
        update(p => ({ ...p, activeChartId: ch.id })); // a view change, not an undo step
        historyOwner.tip = P();
        closeExport(); // the saved image was of the other chart
        buildTabs(); fitChart(); syncGroups(); drawNowSync();
      });
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(ch.id === chartOf().id));
      tabs.append(b);
    });
    resizePanel.sync(); // tabs are rebuilt whenever another chart, or another version of it, is shown
  }

  // ---------------- presets ----------------
  const applyColors = colors => { flushColors(); commit(p => applyPreset(p, { colors })); syncGroups(); schedule(true, true); };
  for (const preset of PRESETS) {
    if (preset.photo) { presetBox.append(button(preset.name, '', photoExample)); continue; }
    presetBox.append(button(preset.name, '', () => { closePhoto(); applyColors(preset.colors); }));
  }
  // shown once colours were picked and the pattern file is still open (a reopened project has no file)
  const repickBtn = button(PHOTO_REPICK, '', () => openPhoto());
  presetBox.append(repickBtn);
  presetBox.append(button('원래 차트 색', '', () => { closePhoto(); flushColors(); commit(p => resetColors(p)); syncGroups(); schedule(true, true); }));
  const syncRepick = () => { repickBtn.hidden = !(state.source && P().photoPalette); };
  syncRepick();

  // ---------------- 도안 사진 배색 예시 ----------------
  // Colours picked from the pattern photo are kept with the project; without them and without an open file the
  // old fixed example colours are used (and the user is told so).
  let picker = null;
  function closePhoto(msg = '') {
    picker?.dispose(); picker = null;
    photoBox.replaceChildren();
    if (msg) photoBox.append(el('p', { className: 'inline-notice', textContent: msg }));
    photoBox.hidden = !msg;
  }
  cleanups.push(() => closePhoto());
  const fewerMsg = hexes => (hexes.length < P().groups.length ? photoFewerMsg(hexes.length) : '');
  function photoExample() {
    const saved = P().photoPalette;
    if (saved) { closePhoto(fewerMsg(saved)); applyColors(saved); return; }
    if (state.source) { openPhoto(); return; }
    closePhoto(PHOTO_FALLBACK_MSG);
    applyColors(PRESETS.find(p => p.photo).colors);
  }
  function openPhoto() {
    if (!state.source) return;
    closePhoto();
    picker = createPhotoPicker({
      source: state.source,
      onClose: () => closePhoto(),
      onApply(img, rect) {
        const hexes = extractPhotoPalette(img, rect, P().groups.length);
        if (!hexes.length) return;
        flushColors();
        // kept with the project but not an undo step: undo brings the old colours back, the picked ones stay
        update(p => setPhotoPalette(p, hexes));
        historyOwner.tip = P();
        closePhoto(fewerMsg(hexes));
        applyColors(hexes);
        syncRepick();
      },
    });
    photoBox.append(picker.host);
    photoBox.hidden = false;
  }

  // ---------------- groups ----------------
  function buildGroups() {
    groupList.replaceChildren(); rows = [];
    P().groups.forEach((g, i) => {
      const merge = el('input', { type: 'checkbox' });
      merge.setAttribute('aria-label', `${g.name} 합치기에 고르기`);
      merge.addEventListener('change', () => {
        mergeSel = mergeSel.filter(x => x !== i);
        if (merge.checked) { mergeSel.push(i); if (mergeSel.length > 2) mergeSel.shift(); }
        mergeAsk = false;
        syncMode();
      });
      const color = el('input', { type: 'color', className: 'color-input', value: g.color });
      color.setAttribute('aria-label', `${g.name} 색`);
      color.addEventListener('input', () => { pendingColors.set(i, color.value); schedule(true, false); knitLater(); });
      // no seal on 'change': WebKit may fire it on every move. A drag ends with a 500ms pause, blur or another edit.
      color.addEventListener('change', () => { pendingColors.set(i, color.value); drawNowSync(); });
      color.addEventListener('blur', () => { flushColors(); edits.seal(); });
      const name = el('input', { type: 'text', className: 'gname', value: g.name, maxLength: 20 });
      name.setAttribute('aria-label', `그룹 ${i + 1} 이름`);
      name.addEventListener('change', () => {
        commit(p => renameGroup(p, i, name.value));
        name.value = P().groups[i].name;
      });
      const count = el('span', { className: 'gcount' });
      const paint = el('input', { type: 'radio', name: 'paint-group' });
      paint.setAttribute('aria-label', `${g.name}으로 칠하기`);
      paint.addEventListener('change', () => { if (paint.checked) { paintGroup = i; syncMode(); } });
      const mergeWrap = el('label', { className: 'tap merge-tap' }, merge);
      const paintWrap = el('label', { className: 'tap paint-tap' }, paint);
      const li = el('li', { className: 'group-row' }, mergeWrap, color, name, count, paintWrap);
      groupList.append(li);
      rows.push({ li, merge, color, name, count, paint, mergeWrap, paintWrap });
    });
    syncGroups(); syncMode();
  }

  // Refresh values in place (never rebuild while a colour picker is open).
  function syncGroups() {
    const groups = P().groups, c = countCells(chartOf(), groups.length);
    // groups are shared by all charts: faded only when no chart uses it (hiding or removing it would break 새 그룹,
    // which starts empty, and the other charts' cell indexes)
    const used = new Array(groups.length).fill(0);
    for (const ch of P().charts) countCells(ch, groups.length).groups.forEach((n, i) => { used[i] += n; });
    rows.forEach((r, i) => {
      if (document.activeElement !== r.color) r.color.value = groups[i].color;
      if (document.activeElement !== r.name) r.name.value = groups[i].name;
      r.count.textContent = `${c.groups[i]}칸`;
      r.li.classList.toggle('empty', used[i] === 0);
      r.li.title = used[i] === 0 ? '아직 어느 차트에도 이 그룹의 칸이 없어요' : '';
    });
    reviewRow.hidden = c.other === 0;
    reviewBtn.textContent = `${REVIEW_LABEL} (${c.other}칸)`;
  }

  function syncMode() {
    if (paintGroup !== OUTSIDE) paintGroup = clamp(paintGroup, 0, P().groups.length - 1);
    rows.forEach((r, i) => {
      r.mergeWrap.hidden = mode !== 'merge';
      r.paintWrap.hidden = mode !== 'paint';
      r.merge.checked = mergeSel.includes(i);
      r.paint.checked = i === paintGroup;
    });
    toolbar.replaceChildren();
    const tb = (text, m) => {
      const b = button(text, '', () => {
        mode = mode === m ? 'view' : m; mergeSel = []; mergeAsk = false; syncMode();
      });
      b.setAttribute('aria-pressed', String(mode === m));
      return b;
    };
    toolbar.append(tb('칸 칠하기', 'paint'), tb('그룹 합치기', 'merge'), button('새 그룹', '', onNewGroup));
    paintBar.hidden = mode !== 'paint';
    paintBar.replaceChildren();
    if (mode === 'paint') {
      paintBar.append(el('p', { className: 'hint', textContent: '칠할 그룹(또는 ‘차트 밖’)을 고르고 차트의 칸을 누르거나 끌어 보세요. ‘차트 밖’ 칸은 편물 보기에 그려지지 않아요.' }));
      const ob = el('button', { type: 'button', className: 'btn paint-outside' }, el('span', { className: 'chip outside' }), '차트 밖');
      ob.setAttribute('aria-pressed', String(paintGroup === OUTSIDE));
      ob.setAttribute('aria-label', '차트 밖으로 칠하기');
      ob.addEventListener('click', () => { paintGroup = paintGroup === OUTSIDE ? 0 : OUTSIDE; syncMode(); });
      const toolSeg = el('div', { className: 'seg tool-seg', role: 'group' });
      toolSeg.setAttribute('aria-label', '칠하는 도구');
      for (const t of [TOOL_BRUSH, TOOL_FILL]) {
        const b = button(t, 'seg-btn', () => { tool = t; syncMode(); });
        b.setAttribute('aria-pressed', String(tool === t));
        toolSeg.append(b);
      }
      paintBar.append(toolSeg, ob);
      const fb = button(fingerPaints ? '손가락: 칠하기' : '손가락: 옮기기', '', () => { fingerPaints = !fingerPaints; syncMode(); });
      fb.setAttribute('aria-pressed', String(fingerPaints));
      paintBar.append(fb);
    }
    chartCanvas.style.touchAction = mode === 'paint' && fingerPaints ? 'none' : 'auto';
    chartScroll.dataset.mode = mode;
    // merge confirmation
    mergeBar.hidden = mode !== 'merge';
    mergeBar.replaceChildren();
    if (mode === 'merge') {
      if (mergeSel.length < 2) {
        mergeBar.append('합칠 그룹 두 개를 골라 주세요.');
      } else {
        const [a, b] = [...mergeSel].sort((x, y) => x - y), g = P().groups;
        if (!mergeAsk) {
          mergeBar.append(button(`‘${g[a].name}’와 ‘${g[b].name}’ 합치기`, 'primary', () => { mergeAsk = true; syncMode(); }));
        } else {
          mergeBar.append(`‘${g[b].name}’의 칸이 모두 ‘${g[a].name}’로 바뀌어요. 잘못 합쳤으면 ‘${UNDO_LABEL}’를 누르세요. `,
            button('합치기', 'primary', () => {
              flushColors();
              commit(p => mergeProjectGroups(p, a, b));
              mode = 'view'; mergeSel = []; mergeAsk = false;
              buildGroups(); schedule(true, true);
            }),
            button('취소', '', () => { mergeAsk = false; syncMode(); }));
        }
      }
    }
  }

  function onNewGroup() {
    flushColors();
    commit(p => addGroup(p, NEW_GROUP_COLORS[p.groups.length % NEW_GROUP_COLORS.length]));
    paintGroup = P().groups.length - 1;
    buildGroups();
  }

  // ---------------- drawing ----------------
  // Canvas sizes are capped so the backing store stays under the iOS Safari limit (see chart-ops CANVAS_MAX_PIXELS):
  // the zoom stops at maxCellPx, and safeDpr lowers the scale only if even the smallest size would not fit.
  const cellCap = () => { const ch = chartOf(); return clamp(maxCellPx(ch.cols, ch.rows, screenDpr()), CELL_MIN, CELL_MAX); };
  function fitChart() { cellPx = Math.min(fitSize(chartScroll.clientWidth, chartOf().cols, 8, 20), cellCap()); syncZoom(); }
  function drawChartNow() {
    const ch = chartOf();
    cellPx = Math.min(cellPx, cellCap()); syncZoom();
    chartDpr = safeDpr(ch.cols * cellPx, ch.rows * cellPx, screenDpr());
    drawChart(chartCanvas, ch, P().groups, { cell: cellPx, dpr: chartDpr });
  }
  function drawKnitNow() {
    const ch = chartOf(), dpr = screenDpr();
    const k = knitPreviewPlan(ch, knitScroll.clientWidth, dpr);
    // groups is non-empty here (checked above)
    drawKnit(knitCanvas, ch, P().groups, { stitchW: k.stitchW, repeat: k.repeat, dpr: safeDpr(k.w, k.h, dpr) });
    syncRepeat();
  }
  // Pressed: the repeat drawn (the chart's setting, lowered if it would not fit). Choices that would not fit are off.
  function syncRepeat() {
    const ch = chartOf(), dpr = screenDpr();
    const shown = knitPreviewPlan(ch, knitScroll.clientWidth, dpr).repeat, max = maxKnitRepeat(ch.cols, ch.rows, dpr);
    for (const b of repeatBtns) {
      const n = Number(b.dataset.repeat);
      b.setAttribute('aria-pressed', String(n === shown));
      b.disabled = n > max;
    }
  }
  // Exported PNG: drawn offscreen at a fixed scale on an opaque background, so it looks the same on every phone.
  // Phones: share sheet if the browser can share files, else a download; in-app browsers (KakaoTalk) may do
  // neither, so the image is also shown below with a long-press hint.
  let exportUrl = null;
  const closeExport = () => {
    if (exportUrl) URL.revokeObjectURL(exportUrl);
    exportUrl = null;
    exportPanel.replaceChildren(); exportPanel.hidden = true;
  };
  cleanups.push(closeExport);
  let exporting = false;
  async function exportImage() {
    if (exporting) return;
    exporting = true;
    showError('');
    flushColors();
    const ch = chartOf();
    const k = knitExportPlan(ch, screenDpr()); // the same repeat as the preview on this screen
    const off = document.createElement('canvas');
    let res = { blob: null };
    try {
      drawKnit(off, ch, P().groups, { stitchW: k.stitchW, repeat: k.repeat, dpr: safeDpr(k.w, k.h, 1), background: '#ffffff' });
      res = await exportPng(off, sanitizeFilename(P().name) + '-편물.png');
    } catch { res = { blob: null }; } finally { off.width = off.height = 0; exporting = false; }
    if (my !== token) return;
    if (!res.blob) { showError(EXPORT_ERROR); return; }
    closeExport();
    exportUrl = URL.createObjectURL(res.blob);
    const img = el('img', { src: exportUrl, alt: `${P().name} 편물 미리보기` });
    const close = button('닫기', 'small', closeExport);
    close.setAttribute('aria-label', '저장 이미지 닫기');
    exportPanel.append(
      el('div', { className: 'stage-head' }, el('h2', { textContent: '저장할 이미지' }), close),
      el('p', { className: 'hint', textContent: `저장이 안 되었으면 ${LONG_PRESS_HINT}` }), img);
    if (gray) exportPanel.insertBefore(el('p', { className: 'hint', textContent: GRAY_EXPORT_HINT }), img);
    exportPanel.hidden = false;
    exportPanel.dataset.how = res.how;
    exportPanel.scrollIntoView?.({ block: 'nearest' });
  }
  const zoomBtns = {};
  for (const [key, label, f, text] of [['out', '차트 축소', 0.8, '−'], ['in', '차트 확대', 1.25, '+']]) {
    const b = button(text, 'small', () => {
      cellPx = clamp(Math.round(cellPx * f), CELL_MIN, cellCap());
      syncZoom();
      schedule(true, false);
    });
    b.setAttribute('aria-label', label);
    zoomBtns[key] = b;
    zoomRow.append(b);
  }
  function syncZoom() {
    zoomBtns.in.disabled = cellPx >= cellCap();
    zoomBtns.out.disabled = cellPx <= CELL_MIN;
  }

  // ---------------- painting (pointer events) ----------------
  // During a drag only the touched cells are filled on the chart canvas; the project is updated once on
  // pointerup, and the knit preview is redrawn once then.
  let stroke = null; // { id, last, cells: Set<number> }
  const cellAt = e => {
    const ch = chartOf(), r = chartCanvas.getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left) / cellPx), y = Math.floor((e.clientY - r.top) / cellPx);
    return x < 0 || y < 0 || x >= ch.cols || y >= ch.rows ? -1 : y * ch.cols + x;
  };
  function paintCellFast(i) {
    const ch = chartOf();
    const ctx = chartCanvas.getContext('2d'), dpr = chartDpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const c = i % ch.cols, r = Math.floor(i / ch.cols), x = c * cellPx, y = r * cellPx;
    if (paintGroup === OUTSIDE) drawOutsideCell(ctx, x, y, cellPx);
    else {
      ctx.fillStyle = P().groups[paintGroup].color; ctx.fillRect(x, y, cellPx, cellPx);
      ctx.strokeStyle = '#999999'; ctx.lineWidth = 0.5; ctx.strokeRect(x + 0.25, y + 0.25, cellPx - 0.5, cellPx - 0.5);
    }
    drawBoldLines(ctx, ch.cols, ch.rows, cellPx, { c0: c, r0: r, c1: c + 1, r1: r + 1 }); // the fill covered them
  }
  function fillAt(i) {
    const ch = chartOf();
    if (i < 0 || ch.cells[i] === paintGroup) return;
    flushColors();
    commit(p => setCells(p, ch.id, fillCells(ch, i), paintGroup));
    syncGroups();
    schedule(true, true);
  }
  function strokeTo(i) {
    if (i < 0 || !stroke) return;
    const ch = chartOf();
    for (const j of bresenhamCells(stroke.last < 0 ? i : stroke.last, i, ch.cols)) {
      if (!stroke.cells.has(j)) { stroke.cells.add(j); paintCellFast(j); }
    }
    stroke.last = i;
  }
  chartCanvas.addEventListener('pointerdown', e => {
    // 손가락: 옮기기 frees a finger to scroll; a mouse drag never scrolls, so the mouse always paints
    if (mode !== 'paint' || (e.pointerType === 'mouse' ? e.button !== 0 : !fingerPaints)) return;
    e.preventDefault();
    if (tool === TOOL_FILL) { fillAt(cellAt(e)); return; }
    try { chartCanvas.setPointerCapture(e.pointerId); } catch { /* synthetic pointer ids */ }
    stroke = { id: e.pointerId, last: -1, cells: new Set() };
    strokeTo(cellAt(e));
  });
  chartCanvas.addEventListener('pointermove', e => {
    if (stroke && e.pointerId === stroke.id) { e.preventDefault(); strokeTo(cellAt(e)); }
  });
  const endStroke = e => {
    if (!stroke || e.pointerId !== stroke.id) return;
    const s = stroke; stroke = null;
    if (!s.cells.size) return;
    flushColors();
    commit(p => setCells(p, chartOf().id, [...s.cells], paintGroup)); // one update (and one undo step) per stroke
    syncGroups();
    schedule(true, true);
  };
  chartCanvas.addEventListener('pointerup', endStroke);
  chartCanvas.addEventListener('pointercancel', endStroke);

  // ---------------- go ----------------
  buildTabs();
  buildGroups();
  fitChart();
  drawNowSync();
  syncHistory();
  root.dataset.charts = String(P().charts.length);
}
