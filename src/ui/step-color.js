// "Color" step: pick a yarn colour per group and see the chart and the knitted-fabric preview.
// Only the project (groups + cell indexes) is ever stored; canvases are redrawn from it.
import { setGroupColor, resetColors, addGroup } from '../core/project.js';
import { applyPreset, PRESETS } from '../core/presets.js';
import { drawChart, drawOutsideCell } from '../render/chart.js';
import { drawKnit, knitRepeats, exportPng } from '../render/knit.js';
import { OUTSIDE } from '../core/classify.js';
import {
  setCells, mergeProjectGroups, renameGroup, countCells, bresenhamCells, sanitizeFilename, fitSize,
  maxCellPx, maxStitchW, knitSize, safeDpr,
} from './chart-ops.js';
import { el, button } from './util.js';

const NEW_GROUP_COLORS = ['#e0a030', '#4a8f6a', '#8a5fb0', '#d0607a'];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const screenDpr = () => globalThis.devicePixelRatio || 1;
const CELL_MIN = 4, CELL_MAX = 40;
const EXPORT_STITCH = 12; // exported PNG: fixed stitch width at scale 1, the same on every device
export const EXPORT_ERROR = '이미지를 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.';
export const LONG_PRESS_HINT = '이미지를 길게 눌러 저장하세요.';

let token = 0;
let rootRef = null;
let cleanups = [];
let flushPending = null;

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
  const startOver = app.startOver || (() => goTo('open'));
  cancelColorWork();
  state.attachTo = null; // arriving at colour ends 차트 더하기 mode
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
  const chartOf = () => P().charts.find(c => c.id === P().activeChartId) || P().charts[0];
  let mode = 'view';         // 'view' | 'paint' | 'merge'
  let paintGroup = 0;         // group index, or OUTSIDE ("차트 밖")
  let fingerPaints = true;   // paint mode: a finger paints (true) or scrolls (false)
  let cellPx = 0;            // chart cell size in css px
  let mergeSel = [];
  let mergeAsk = false;
  let rows = [];             // group row controls
  let chartDpr = 1;          // backing-store scale the chart canvas was last drawn with

  // ---------------- frame scheduling: colour edits and redraws coalesce into one frame ----------------
  const pendingColors = new Map();
  const dirty = { chart: false, knit: false };
  let raf = 0;
  const flushColors = () => {
    if (!pendingColors.size) return;
    const entries = [...pendingColors]; pendingColors.clear();
    update(p => entries.reduce((q, [i, hex]) => setGroupColor(q, i, hex), p));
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

  // ---------------- layout ----------------
  const top = el('div', { className: 'color-top' }, el('h2', { textContent: P().name }));
  const topActions = el('div', { className: 'actions' });
  top.append(topActions);
  const tabs = el('div', { className: 'tabs', role: 'tablist' });
  const presetBox = el('div', { className: 'actions presets' });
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
  const chartBox = el('section', { className: 'view-box' },
    el('div', { className: 'stage-head' }, el('h2', { textContent: '차트 보기' }), zoomRow), chartScroll);
  const knitBox = el('section', { className: 'view-box' },
    el('div', { className: 'stage-head' }, el('h2', { textContent: '편물 보기' })), knitScroll);
  const views = el('div', { className: 'views' }, chartBox, knitBox);
  const saveRow = el('div', { className: 'actions' },
    button('이미지로 저장', 'primary', exportImage));
  const exportPanel = el('div', { className: 'export-panel', hidden: true });
  root.append(top, tabs,
    el('h2', { textContent: '빠른 배색' }), presetBox,
    el('h2', { textContent: '그룹 색' }), groupList, toolbar, mergeBar, paintBar,
    views, saveRow, exportPanel);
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
        update(p => ({ ...p, activeChartId: ch.id }));
        buildTabs(); fitChart(); syncGroups(); drawNowSync();
      });
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(ch.id === chartOf().id));
      tabs.append(b);
    });
  }

  // ---------------- presets ----------------
  for (const preset of PRESETS) {
    presetBox.append(button(preset.name, '', () => { flushColors(); update(p => applyPreset(p, preset)); syncGroups(); schedule(true, true); }));
  }
  presetBox.append(button('원래 차트 색', '', () => { flushColors(); update(p => resetColors(p)); syncGroups(); schedule(true, true); }));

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
      color.addEventListener('change', () => { pendingColors.set(i, color.value); drawNowSync(); });
      const name = el('input', { type: 'text', className: 'gname', value: g.name, maxLength: 20 });
      name.setAttribute('aria-label', `그룹 ${i + 1} 이름`);
      name.addEventListener('change', () => {
        update(p => renameGroup(p, i, name.value));
        name.value = P().groups[i].name;
      });
      const count = el('span', { className: 'gcount' });
      const paint = el('input', { type: 'radio', name: 'paint-group' });
      paint.setAttribute('aria-label', `${g.name}으로 칠하기`);
      paint.addEventListener('change', () => { if (paint.checked) { paintGroup = i; syncMode(); } });
      const mergeWrap = el('label', { className: 'tap merge-tap' }, merge);
      const paintWrap = el('label', { className: 'tap paint-tap' }, paint);
      groupList.append(el('li', { className: 'group-row' }, mergeWrap, color, name, count, paintWrap));
      rows.push({ merge, color, name, count, paint, mergeWrap, paintWrap });
    });
    syncGroups(); syncMode();
  }

  // Refresh values in place (never rebuild while a colour picker is open).
  function syncGroups() {
    const groups = P().groups, c = countCells(chartOf(), groups.length);
    rows.forEach((r, i) => {
      if (document.activeElement !== r.color) r.color.value = groups[i].color;
      if (document.activeElement !== r.name) r.name.value = groups[i].name;
      r.count.textContent = `${c.groups[i]}칸`;
    });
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
      paintBar.append(ob);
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
          mergeBar.append(`‘${g[b].name}’의 칸이 모두 ‘${g[a].name}’로 바뀌고, 되돌릴 수 없어요. `,
            button('합치기', 'primary', () => {
              flushColors();
              update(p => mergeProjectGroups(p, a, b));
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
    update(p => addGroup(p, NEW_GROUP_COLORS[p.groups.length % NEW_GROUP_COLORS.length]));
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
    const avail = knitScroll.clientWidth || 340;
    const fit = clamp(Math.floor(avail / (ch.cols * knitRepeats(ch.cols)) * 2) / 2, 6, 12);
    const stitchW = Math.min(fit, maxStitchW(ch.cols, ch.rows, dpr));
    const k = knitSize(ch.cols, ch.rows, stitchW);
    drawKnit(knitCanvas, ch, P().groups, { stitchW, dpr: safeDpr(k.w, k.h, dpr) }); // groups is non-empty here (checked above)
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
    const stitchW = Math.min(EXPORT_STITCH, maxStitchW(ch.cols, ch.rows, 1));
    const k = knitSize(ch.cols, ch.rows, stitchW);
    const off = document.createElement('canvas');
    let res = { blob: null };
    try {
      drawKnit(off, ch, P().groups, { stitchW, dpr: safeDpr(k.w, k.h, 1), background: '#ffffff' });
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
    const x = (i % ch.cols) * cellPx, y = Math.floor(i / ch.cols) * cellPx;
    if (paintGroup === OUTSIDE) { drawOutsideCell(ctx, x, y, cellPx); return; }
    const g = P().groups[paintGroup];
    ctx.fillStyle = g.color; ctx.fillRect(x, y, cellPx, cellPx);
    ctx.strokeStyle = '#999999'; ctx.lineWidth = 0.5; ctx.strokeRect(x + 0.25, y + 0.25, cellPx - 0.5, cellPx - 0.5);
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
    if (mode !== 'paint' || !fingerPaints || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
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
    update(p => setCells(p, chartOf().id, [...s.cells], paintGroup)); // one update per stroke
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
  root.dataset.charts = String(P().charts.length);
}
