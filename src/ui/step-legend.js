// "Legend" step: turn the chart region into colour groups (from the pattern's legend, existing groups, or
// auto-clustering), then review the cells that matched no group. Everything runs on the browser canvas.
import { extractLegendSwatches } from '../core/legend.js';
import { sampleCells } from '../core/grid.js';
import { classifyCells, clusterGroups, OTHER, OUTSIDE } from '../core/classify.js';
import { addChart, addGroup } from '../core/project.js';
import { rgbToHex } from '../core/color.js';
import { toImageData, PAGE_MAX } from '../core/raster.js';
import { drawChart } from '../render/chart.js';
import { createViewer, stageHead } from './step-region.js';
import { rectCorners, dragRectCorner, moveRect, toScreen } from './region-math.js';
import {
  makeGroups, setCells, resolveCellsAsBackground, groupOtherCells, suggestLegendRect, fitSize, defaultGroupName,
  appendGroupsForChart, reuseOrAppendGroups, safeDpr, maxCellPx,
} from './chart-ops.js';
import { el, button } from './util.js';

const tick = () => new Promise(r => setTimeout(r, 0));
const NO_SWATCH = '견본을 찾지 못했어요. 범례의 색 칸이 모두 들어오게 사각형을 맞춰 주세요.';
const PAGE_ERROR = '그 쪽을 불러오지 못했어요. 다른 쪽을 골라 주세요.';

let token = 0;
let disposeViewer = null;
let held = [];        // big canvases of this step; zeroed on leave so the memory is freed
let rootRef = null;

// Stops in-flight work and frees what the step holds. app.goTo calls this when leaving 'legend'.
export function cancelLegendWork() {
  token++;
  disposeViewer?.(); disposeViewer = null;
  for (const c of held) { c.width = 0; c.height = 0; }
  held = [];
  rootRef?.replaceChildren();
  rootRef = null;
}

function canvasOf(img) {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d').putImageData(img, 0, 0);
  return c;
}

export function renderLegend(root, app) {
  const { state, goTo, update, showError } = app;
  cancelLegendWork();
  rootRef = root;
  const my = ++token;
  const live = () => my === token && !root.hidden;
  showError('');
  root.replaceChildren();
  const region = state.region;
  // 기타 칸 정리 from the colour step: straight to the review of that chart. It needs no page image, so it also works
  // for a reopened project (no file). The request is used up here so a later visit is a normal one.
  const reviewId = state.reviewChartId;
  state.reviewChartId = null;
  const reviewing = !!(reviewId && state.project?.charts.some(c => c.id === reviewId));
  if (!state.project || (!region && !reviewing)) { goTo(state.project?.charts.length ? 'color' : 'open'); return; }

  const hasGroups = state.project.groups.length > 0;
  let mode = hasGroups ? 'existing' : 'legend'; // 'existing' | 'legend' | 'none'
  let items = [];                                // legend swatches: { rgb, name }
  let legendRect = null;
  let legendSrc = null;                          // { img: ImageData, canvas } of the legend page
  let sameImg = null;                            // lazily built canvas of the chart page
  let pageChoice = 'same';

  const status = el('p', { className: 'status', hidden: true });
  const stage = el('div', { className: 'legend-stage' });
  root.append(el('h2', { textContent: reviewing ? '기타 칸 정리' : '범례' }), status, stage);
  const setStatus = msg => { status.textContent = msg; status.hidden = !msg; };

  if (reviewing) showReview(reviewId, null);
  else showSetup();

  // ---------------- setup: legend / existing groups / none ----------------
  function showSetup() {
    disposeViewer?.(); disposeViewer = null;
    stage.replaceChildren();
    delete root.dataset.legendRect;
    const added = hasGroups ? ' 새 그룹은 기존 그룹 뒤에 더해져요.' : '';
    const hint = {
      existing: '이미 만든 그룹을 그대로 써서 이 차트의 칸을 나눠요.',
      legend: '도안의 범례(색 견본) 부분을 사각형으로 감싸 주세요. 차트와 다른 쪽에 있으면 쪽을 골라 주세요.' + added,
      none: '범례가 없으면 차트에서 비슷한 색끼리 묶어 그룹을 자동으로 만들어요.'
        + (hasGroups ? ' 기존 그룹과 같은 색은 그 그룹으로 들어가고, 새 색만 기존 그룹 뒤에 더해져요.' : ''),
    }[mode];
    stage.append(el('p', { className: 'hint', textContent: hint }));
    // A second chart defaults to the existing groups but may still use its own legend or none.
    const choices = [['legend', '범례로 그룹 만들기'], ['none', '범례 없음']];
    if (hasGroups) choices.unshift(['existing', '기존 그룹 사용']);
    const seg = el('div', { className: 'seg', role: 'group' });
    for (const [m, label] of choices) {
      const b = button(label, 'seg-btn', () => { if (mode !== m) { mode = m; showSetup(); } });
      b.setAttribute('aria-pressed', String(mode === m));
      seg.append(b);
    }
    stage.append(seg);
    const panel = el('div', { className: 'legend-panel' });
    stage.append(panel);
    if (mode === 'existing') existingPanel(panel);
    else if (mode === 'legend') legendPanel(panel);

    const actions = el('div', { className: 'actions sticky-bar' },
      button('분석하기', 'primary', analyze),
      button('이전', '', () => goTo('region'))); // state.region stays: the region step restores this rect
    // Adding another chart to a project that has some: leave without adding one (project and file untouched).
    if (state.project.charts.length > 0) {
      actions.append(button('배색으로 돌아가기', '', () => { state.region = null; goTo('color'); }));
    }
    stage.append(actions);
  }

  function existingPanel(panel) {
    const list = el('ul', { className: 'swatch-list' });
    for (const g of state.project.groups) {
      list.append(el('li', { className: 'swatch-row' },
        el('span', { className: 'chip', style: `background:${g.color}` }),
        el('span', { className: 'swatch-name', textContent: g.name })));
    }
    panel.append(list);
  }

  function legendPanel(panel) {
    const src = state.source;
    if (src?.kind === 'pdf') {
      const sel = el('select', { className: 'page-select' });
      sel.setAttribute('aria-label', '범례가 있는 쪽');
      sel.append(el('option', { value: 'same', textContent: `차트와 같은 쪽 (${src.pageIndex + 1}쪽)` }));
      for (let i = 0; i < src.pdf.pageCount; i++) sel.append(el('option', { value: String(i), textContent: `${i + 1}쪽` }));
      sel.value = pageChoice;
      sel.addEventListener('change', () => { pageChoice = sel.value; loadLegendPage(); });
      panel.append(el('label', { className: 'field' }, el('span', { textContent: '범례가 있는 쪽 ' }), sel));
    }
    panel.append(el('div', { className: 'legend-viewer' }), el('div', { className: 'swatch-box' }));
    loadLegendPage();
  }

  async function loadLegendPage() {
    const viewerHost = stage.querySelector('.legend-viewer');
    if (!viewerHost) return;
    disposeViewer?.(); disposeViewer = null;
    viewerHost.replaceChildren();
    items = []; renderSwatches();
    const src = state.source;
    try {
      if (pageChoice === 'same' || !src || src.kind !== 'pdf') {
        if (!sameImg) { sameImg = canvasOf(region.img); held.push(sameImg); }
        legendSrc = { img: region.img, canvas: sameImg };
        legendRect = suggestLegendRect(region.img.width, region.img.height, region.rect);
      } else {
        setStatus('불러오는 중…');
        await tick();
        const canvas = await src.pdf.renderPage(Number(pageChoice), PAGE_MAX); // never destroy the pdf here
        if (!live()) { canvas.width = canvas.height = 0; return; }
        held.push(canvas);
        legendSrc = { img: toImageData(canvas), canvas };
        const W = canvas.width, H = canvas.height;
        legendRect = { x: Math.round(W * 0.1), y: Math.round(H * 0.1), w: Math.round(W * 0.8), h: Math.round(H * 0.8) };
        setStatus('');
      }
    } catch {
      if (live()) { setStatus(''); showError(PAGE_ERROR); }
      return;
    }
    if (!live()) return;
    showError('');
    mountViewer(viewerHost);
  }

  function mountViewer(host) {
    const { img, canvas } = legendSrc;
    const W = img.width, H = img.height;
    const publish = () => { root.dataset.legendRect = JSON.stringify(legendRect); };
    const viewer = createViewer({
      canvas, W, H, handleColor: '#d81b60', hasBody: true,
      getHandles: () => rectCorners(legendRect),
      onHandle: (i, p) => { legendRect = dragRectCorner(legendRect, i, p, W, H); publish(); },
      onBody: (dx, dy) => { legendRect = moveRect(legendRect, dx, dy, W, H); publish(); },
      onCommit() { publish(); viewer.drawNow(); },
      drawOverlay(ctx, v, { vw, vh }) {
        const a = toScreen(v, { x: legendRect.x, y: legendRect.y });
        const b = toScreen(v, { x: legendRect.x + legendRect.w, y: legendRect.y + legendRect.h });
        ctx.fillStyle = 'rgba(0,0,0,.25)';
        ctx.beginPath(); ctx.rect(0, 0, vw, vh); ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y); ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(216,27,96,.95)'; ctx.lineWidth = 2;
        ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
      },
    });
    disposeViewer = () => viewer.dispose();
    host.append(stageHead('범례 위치', viewer), viewer.host,
      el('div', { className: 'actions' }, button('견본 찾기', 'primary', findSwatches)));
    publish();
  }

  async function findSwatches() {
    if (!legendSrc || !legendRect) return;
    setStatus('견본을 찾는 중…');
    await tick();
    if (!live()) return;
    const found = extractLegendSwatches(legendSrc.img, legendRect);
    setStatus('');
    items = found.map(rgb => ({ rgb, name: '' }));
    renderSwatches(found.length ? '' : NO_SWATCH);
  }

  function renderSwatches(emptyMsg = '') {
    const box = stage.querySelector('.swatch-box');
    if (!box) return;
    box.replaceChildren();
    if (emptyMsg) box.append(el('p', { className: 'inline-notice', textContent: emptyMsg }));
    if (!items.length) return;
    box.append(el('p', { className: 'hint', textContent: `견본 ${items.length}개를 찾았어요. 이름을 고치거나 잘못 찾은 견본은 뺄 수 있어요.` }));
    const list = el('ul', { className: 'swatch-list' });
    items.forEach((it, i) => {
      const name = el('input', { type: 'text', className: 'swatch-input', value: it.name, placeholder: defaultGroupName(i), maxLength: 20 });
      name.setAttribute('aria-label', `그룹 ${i + 1} 이름`);
      name.addEventListener('input', () => { it.name = name.value; });
      const rm = button('×', 'small', () => { items.splice(i, 1); renderSwatches(); });
      rm.setAttribute('aria-label', `견본 ${i + 1} 빼기`);
      list.append(el('li', { className: 'swatch-row' }, el('span', { className: 'chip', style: `background:${rgbToHex(it.rgb)}` }), name, rm));
    });
    box.append(list);
  }

  // ---------------- analyse ----------------
  function analyze() {
    showError('');
    const before = state.project;
    let groups;
    const colors = sampleCells(region.img, region.rect, region.cols, region.rows);
    if (mode === 'existing') groups = before.groups;
    else if (mode === 'legend') {
      if (!items.length) { showError('먼저 ‘견본 찾기’로 범례의 색을 찾아 주세요.'); return; }
      groups = makeGroups(items);
    } else {
      groups = clusterGroups(colors);
      if (!groups.length) { showError('차트에서 색을 찾지 못했어요. 차트 위치를 다시 맞춰 주세요.'); return; }
    }
    const classified = classifyCells(colors, groups);
    const { otherColors } = classified;
    const next = update(p => {
      let base = p, cells = classified.cells;
      if (mode !== 'existing') {
        // New groups are appended so the project's earlier charts keep pointing at their own groups.
        // '범례 없음' reuses an existing group of the same colour; a chart's own legend keeps its groups (#10).
        const merged = (mode === 'none' ? reuseOrAppendGroups : appendGroupsForChart)(p, groups, cells);
        base = { ...p, groups: merged.groups }; cells = merged.cells;
      }
      return addChart(base, { name: `차트 ${p.charts.length + 1}`, cols: region.cols, rows: region.rows, cells, otherColors });
    });
    state.attachTo = null; // the chart is added: 차트 더하기 mode is over
    const chart = next.charts[next.charts.length - 1];
    if (chart.cells.includes(OTHER)) showReview(chart.id, before);
    else finish();
  }

  function finish() {
    state.region = null; // the page image is no longer needed
    goTo('color');
  }

  // ---------------- review: cells that matched no group ----------------
  function showReview(chartId, before) {
    disposeViewer?.(); disposeViewer = null;
    for (const c of held) { c.width = 0; c.height = 0; }
    held = []; legendSrc = null; sameImg = null;
    stage.replaceChildren();
    delete root.dataset.legendRect;
    let selected = new Set();
    let scope = 'cluster'; // 'cluster' = same-color other cells together, 'cell' = just the tapped cell
    const chartOf = () => state.project.charts.find(c => c.id === chartId);

    const summary = el('p', { className: 'hint' });
    const scroll = el('div', { className: 'chart-scroll' });
    const stack = el('div', { className: 'chart-stack' });
    const base = el('canvas', { className: 'chart-canvas' }), over = el('canvas', { className: 'chart-over' });
    stack.append(base, over); scroll.append(stack);
    const scopeBtn = button('', 'small', () => { scope = scope === 'cluster' ? 'cell' : 'cluster'; selected = new Set(); refresh(); });
    const clusterBox = el('div', { className: 'cluster-list' });
    const actionBox = el('div', { className: 'review-actions' });
    const doneBtn = button('배색으로', 'primary', finish);
    const bar = el('div', { className: 'actions sticky-bar' }, doneBtn);
    // before = the project as it was before this analysis; null when opened from the colour step, where there is no
    // page to pick a legend on again
    if (before) bar.append(button('범례 다시 지정', '', () => { update(() => before); renderLegend(root, app); }));
    const zoomRow = el('div', { className: 'zoom-row' });
    stage.append(summary, el('div', { className: 'stage-head' }, scopeBtn, zoomRow), scroll, clusterBox, actionBox, bar);

    // zoom like the colour step: 4px up to what the canvas size limit allows (at most 40px)
    const cellCap = () => { const ch = chartOf(); return Math.max(4, Math.min(40, maxCellPx(ch.cols, ch.rows, globalThis.devicePixelRatio || 1))); };
    let cell = Math.min(fitSize(scroll.clientWidth || root.clientWidth - 8, chartOf().cols, 8, 20), cellCap());
    const zoomBtns = [['−', '차트 축소', 0.8], ['+', '차트 확대', 1.25]].map(([text, label, f]) => {
      const b = button(text, 'small', () => {
        cell = Math.max(4, Math.min(cellCap(), Math.round(cell * f)));
        refresh();
      });
      b.setAttribute('aria-label', label);
      zoomRow.append(b);
      return b;
    });
    let clusters = [];
    const reviewDpr = ch => safeDpr(ch.cols * cell, ch.rows * cell, globalThis.devicePixelRatio || 1);

    function drawOver() {
      const ch = chartOf(), dpr = reviewDpr(ch);
      over.width = Math.round(ch.cols * cell * dpr); over.height = Math.round(ch.rows * cell * dpr);
      over.style.width = ch.cols * cell + 'px'; over.style.height = ch.rows * cell + 'px';
      const ctx = over.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.strokeStyle = '#ff00aa'; ctx.lineWidth = 2.5;
      for (const i of selected) ctx.strokeRect((i % ch.cols) * cell + 1, Math.floor(i / ch.cols) * cell + 1, cell - 2, cell - 2);
    }

    function refresh() {
      const ch = chartOf();
      clusters = groupOtherCells(ch);
      const total = clusters.reduce((n, c) => n + c.indices.length, 0);
      root.dataset.other = String(total);
      scopeBtn.textContent = scope === 'cluster' ? '선택 범위: 같은 색 전체' : '선택 범위: 이 칸만';
      scopeBtn.hidden = total === 0;
      summary.textContent = total
        ? `어느 그룹에도 안 맞는 칸이 ${total}개 있어요 (✕ 표시). 칸을 누르거나 아래 색을 골라 정리해 주세요.`
        : '모든 칸을 정리했어요.';
      drawChart(base, ch, state.project.groups, { cell, dpr: reviewDpr(ch) });
      drawOver();
      zoomBtns[0].disabled = cell <= 4;
      zoomBtns[1].disabled = cell >= cellCap();
      clusterBox.replaceChildren();
      clusters.forEach(cl => {
        const sel = cl.indices.every(i => selected.has(i));
        const b = el('button', { type: 'button', className: 'btn cluster-btn' },
          el('span', { className: 'chip', style: `background:${rgbToHex(cl.rgb)}` }), `${cl.indices.length}칸`);
        b.setAttribute('aria-pressed', String(sel));
        b.addEventListener('click', () => { selected = new Set(cl.indices); refresh(); });
        clusterBox.append(b);
      });
      actionBox.replaceChildren();
      if (selected.size) {
        const idx = [...selected];
        const run = fn => () => { update(fn); selected = new Set(); refresh(); };
        actionBox.append(el('p', { className: 'hint', textContent: `${idx.length}칸을 선택했어요. 어떻게 할까요?` }));
        state.project.groups.forEach((g, gi) => {
          const b = el('button', { type: 'button', className: 'btn' }, el('span', { className: 'chip', style: `background:${g.color}` }), `${g.name}에 넣기`);
          b.addEventListener('click', run(p => setCells(p, chartId, idx, gi)));
          actionBox.append(b);
        });
        actionBox.append(
          button('새 그룹으로', '', run(p => {
            const rgb = clusters.find(c => c.indices.includes(idx[0]))?.rgb || [136, 136, 136];
            const q = addGroup(p, rgbToHex(rgb));
            return setCells(q, chartId, idx, q.groups.length - 1);
          })),
          button('무늬 아님(바탕으로)', '', run(p => resolveCellsAsBackground(p, chartId, idx))),
          button('차트 밖으로', '', run(p => setCells(p, chartId, idx, OUTSIDE))));
      }
    }

    base.addEventListener('click', e => {
      const ch = chartOf(), r = base.getBoundingClientRect();
      const x = Math.floor((e.clientX - r.left) / cell), y = Math.floor((e.clientY - r.top) / cell);
      if (x < 0 || y < 0 || x >= ch.cols || y >= ch.rows) return;
      const i = y * ch.cols + x;
      if (ch.cells[i] !== OTHER) return;
      selected = scope === 'cell' ? new Set([i]) : new Set(clusters.find(c => c.indices.includes(i))?.indices || [i]);
      refresh();
    });
    refresh();
  }
}
