// "Region" step: (photo) drag four page corners and unwarp, then place the chart rect and fix cols/rows.
// Everything runs on the browser canvas; nothing leaves the device.
import { suggestChartRect, detectGrid, snapRect } from '../core/grid.js';
import { suggestCorners, warpPerspective, outputSizeFor } from '../core/warp.js';
import { normalizeLighting, paperCoverage } from '../core/lighting.js';
import { toImageData, PAGE_MAX } from '../core/raster.js';
import {
  HANDLE_RADIUS, THIN_PAPER, MIN_RECT, fitView, clampView, toScreen, toImage, zoomAt, panBy, insetCorners, capOutputSize,
  clampCount, stepCount, shouldRedetect, movedPastThreshold, rectCorners, dragRectCorner, moveRect, defaultRect, hitTest,
} from './region-math.js';

export const THIN_PAPER_MSG = '종이 여백이 더 보이게 찍어 주세요';
const LOAD_ERROR = '이 쪽을 불러오지 못했어요. 처음으로 돌아가 다시 열어 주세요.';
const tick = () => new Promise(r => setTimeout(r, 0));

let token = 0;          // only the latest render may touch the UI
let disposeViewer = null;
let cache = null;       // { source, img: ImageData } of the last rect-stage page (normalized), for "one more chart"
let rootRef = null;

// Stops in-flight work and listeners. app.goTo calls this when leaving 'region'.
export function cancelRegionWork() {
  token++; disposeViewer?.(); disposeViewer = null;
  rootRef?.replaceChildren(); // drops listeners + closures (original photo ImageData held by 'back') so they can be GC'd
}
// Drops the cached page image (called when going back to the open step).
export function releaseRegionCache() { cache = null; }

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
}
const button = (text, cls, onClick) => {
  const b = el('button', { type: 'button', className: 'btn ' + cls, textContent: text });
  b.addEventListener('click', onClick);
  return b;
};
const labelled = (b, text) => { b.setAttribute('aria-label', text); return b; };
function canvasOf(img) {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d').putImageData(img, 0, 0);
  return c;
}

// ---- viewer: cached base image + separate overlay canvas, pan/zoom, pointer-event dragging --------------
// opts: { canvas, W, H, handleColor, getHandles(), hasBody, drawOverlay(ctx, view, size), onHandle(i, imgPt),
//         onBody(dx, dy), onCommit() }   (image px for geometry, css px for the view)
export function createViewer(opts) {
  const { canvas: imgCanvas, W, H } = opts;
  const host = el('div', { className: 'viewer' });
  const base = el('canvas'), over = el('canvas');
  host.append(base, over);
  host.addEventListener('contextmenu', e => e.preventDefault());
  let vw = 0, vh = 0, dpr = 1, view = null, raf = 0, dirtyBase = false, dirtyOver = false;
  const lim = () => ({ imgW: W, imgH: H, vw, vh });
  const isFit = () => Math.abs(view.scale - fitView(W, H, vw, vh).scale) < 1e-9;

  function drawBase() {
    const ctx = base.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#e9e5de';
    ctx.fillRect(0, 0, vw, vh);
    ctx.imageSmoothingEnabled = view.scale * dpr < 2; // crisp cells when zoomed in
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(imgCanvas, view.tx, view.ty, W * view.scale, H * view.scale);
  }
  function drawOver() {
    const ctx = over.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);
    opts.drawOverlay(ctx, view, { vw, vh });
    const hs = opts.getHandles().map(p => toScreen(view, p));
    for (const s of hs) {
      ctx.beginPath(); ctx.arc(s.x, s.y, HANDLE_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = opts.handleColor; ctx.globalAlpha = 0.85; ctx.fill(); ctx.globalAlpha = 1;
      ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,0,0,.5)';
      ctx.beginPath(); ctx.arc(s.x, s.y, HANDLE_RADIUS + 1.5, 0, Math.PI * 2); ctx.stroke();
    }
    host.dataset.handles = JSON.stringify(hs.map(s => [Math.round(s.x * 10) / 10, Math.round(s.y * 10) / 10]));
    host.dataset.scale = String(view.scale);
  }
  function flush() {
    raf = 0;
    if (!view) return;
    if (dirtyBase) drawBase();
    if (dirtyBase || dirtyOver) drawOver();
    dirtyBase = dirtyOver = false;
  }
  function schedule(baseToo) {
    if (baseToo) dirtyBase = true;
    dirtyOver = true;
    if (!raf) raf = requestAnimationFrame(flush);
  }
  // synchronous redraw of the overlay only (cols/rows edits show at once)
  function drawNow() { if (view) drawOver(); }
  function setView(v) { view = v; schedule(true); }

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h || (w === vw && h === vh)) return;
    const wasFit = !view || isFit();
    vw = w; vh = h; dpr = Math.min(2, window.devicePixelRatio || 1);
    for (const c of [base, over]) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    view = wasFit ? fitView(W, H, vw, vh) : clampView(view, lim());
    if (raf) cancelAnimationFrame(raf);
    dirtyBase = true; flush();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  // ---- pointer events (mouse + touch + pen) ----
  const ptrs = new Map();
  let drag = null, pinch = null, downAt = null;
  const local = e => { const r = host.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const pinchState = () => {
    const [a, b] = [...ptrs.values()];
    return { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };

  host.addEventListener('pointerdown', e => {
    if (!view || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    try { host.setPointerCapture(e.pointerId); } catch { /* synthetic pointer ids */ }
    const p = local(e);
    ptrs.set(e.pointerId, p);
    if (ptrs.size === 1) {
      const handles = opts.getHandles();
      const hit = hitTest(view, handles, p, opts.hasBody);
      drag = { ...hit, last: p, edited: false };
      downAt = p;
      opts.onStart?.();
      if (hit.type === 'handle') { // keep the finger's offset from the handle centre: no jump on grab
        const hp = toScreen(view, handles[hit.index]);
        drag.grab = { x: hp.x - p.x, y: hp.y - p.y };
      }
    } else if (ptrs.size === 2) {
      if (drag?.edited) opts.onCommit();
      drag = null;
      pinch = pinchState();
    }
  });
  host.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return;
    const p = local(e);
    ptrs.set(e.pointerId, p);
    if (pinch && ptrs.size >= 2) {
      const s = pinchState();
      let v = panBy(view, s.mid.x - pinch.mid.x, s.mid.y - pinch.mid.y, lim());
      v = zoomAt(v, s.mid.x, s.mid.y, s.dist / pinch.dist, lim());
      pinch = s;
      setView(v);
    } else if (drag) {
      if (!drag.started && drag.type !== 'pan') {
        if (!movedPastThreshold(downAt, p)) return; // a tap or wobble is not an edit
        drag.started = true;
      }
      if (drag.type === 'handle') {
        opts.onHandle(drag.index, toImage(view, { x: p.x + drag.grab.x, y: p.y + drag.grab.y }));
        drag.edited = true;
        schedule(false);
      } else if (drag.type === 'body') {
        opts.onBody((p.x - drag.last.x) / view.scale, (p.y - drag.last.y) / view.scale);
        drag.edited = true;
        schedule(false);
      } else {
        setView(panBy(view, p.x - drag.last.x, p.y - drag.last.y, lim()));
      }
      drag.last = p;
    }
  });
  const end = e => {
    if (!ptrs.delete(e.pointerId)) return;
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 0) {
      const d = drag; drag = null;
      if (d?.edited) opts.onCommit(); // detectGrid runs here, not on every move
    } else if (drag) drag = null;     // one finger left after a pinch: ignore it until it lifts
  };
  host.addEventListener('pointerup', end);
  host.addEventListener('pointercancel', end);
  host.addEventListener('lostpointercapture', end);
  host.addEventListener('wheel', e => {
    if (!view) return;
    e.preventDefault();
    const p = local(e);
    setView(zoomAt(view, p.x, p.y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), lim()));
  }, { passive: false });

  return {
    host,
    zoomBy(f) { if (view) setView(zoomAt(view, vw / 2, vh / 2, f, lim())); },
    fit() { if (view) setView(fitView(W, H, vw, vh)); },
    scale: () => view.scale,
    drawNow,
    dispose() { ro.disconnect(); if (raf) cancelAnimationFrame(raf); raf = 0; },
  };
}

// zoom buttons live beside the heading, outside the image area, so they can never cover a handle
export function stageHead(title, viewer) {
  return el('div', { className: 'stage-head' }, el('h2', { textContent: title }), el('div', { className: 'zoom-row' },
    button('확대', 'small', () => viewer.zoomBy(1.5)),
    button('축소', 'small', () => viewer.zoomBy(1 / 1.5)),
    button('전체', 'small', () => viewer.fit())));
}

// ---- the step ---------------------------------------------------------------------------------------------
export function renderRegion(root, app) {
  const { state, goTo, showError } = app;
  cancelRegionWork();
  rootRef = root;
  const my = ++token;
  const src = state.source;
  const live = () => my === token && !root.hidden && state.source === src;
  showError('');
  root.replaceChildren();
  if (!src) { goTo('open'); return; }

  const status = el('p', { className: 'status', hidden: true });
  const stage = el('div', { className: 'region-stage' });
  root.append(status, stage);
  const setStatus = msg => { status.textContent = msg; status.hidden = !msg; };
  const setViewer = v => { disposeViewer?.(); disposeViewer = () => v.dispose(); };
  const toStart = app.startOver;
  // "차트 하나 더" on a project that already has charts: a way back that keeps the project and the open file.
  const hasCharts = (state.project?.charts.length ?? 0) > 0;
  const toColor = () => { state.region = null; goTo('color'); };
  const backButtons = () => [...(hasCharts ? [button('배색으로 돌아가기', '', toColor)] : []), button('처음으로', '', toStart)];
  // 이전 from the legend step: state.region still holds this page's last rect and counts; start from them.
  const kept = state.region && state.region.source === src && cache?.source === src && state.region.img === cache.img
    ? state.region : null;

  start().catch(() => { if (live()) { setStatus(''); showError(LOAD_ERROR); } });

  async function start() {
    setStatus('불러오는 중…');
    await tick();
    if (cache && cache.source === src) { // second chart on the same page: reuse the finished image
      setStatus('');
      return showRect(cache.img, canvasOf(cache.img), { thin: false, back: null, kept });
    }
    cache = null;
    if (src.kind === 'pdf') {
      const canvas = await src.pdf.renderPage(src.pageIndex, PAGE_MAX); // never destroy the pdf here
      if (!live()) return;
      const img = toImageData(canvas);
      cache = { source: src, img };
      setStatus('');
      return showRect(img, canvas, { thin: false, back: null });
    }
    const img = toImageData(src.canvas);
    setStatus('');
    return showCorners(img, src.canvas);
  }

  // ---------------- photo: four corners ----------------
  function showCorners(img, canvas, keep) {
    stage.replaceChildren();
    delete root.dataset.rect;
    const W = img.width, H = img.height;
    const corners = keep || insetCorners(suggestCorners(img));
    const note = el('p', { className: 'inline-notice', hidden: true });
    const clampPt = p => ({ x: Math.min(W, Math.max(0, p.x)), y: Math.min(H, Math.max(0, p.y)) });
    const viewer = createViewer({
      canvas, W, H, handleColor: '#1e88e5', hasBody: false,
      getHandles: () => corners,
      onHandle: (i, p) => { corners[i] = clampPt(p); },
      onBody() {}, onCommit() {},
      drawOverlay(ctx, v) {
        ctx.beginPath();
        corners.forEach((c, i) => { const s = toScreen(v, c); if (i) ctx.lineTo(s.x, s.y); else ctx.moveTo(s.x, s.y); });
        ctx.closePath();
        ctx.fillStyle = 'rgba(30,136,229,.12)'; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = '#1e88e5'; ctx.stroke();
      },
    });
    setViewer(viewer);

    async function process(warp) {
      setStatus(warp ? '펴는 중…' : '처리 중…');
      note.hidden = true;
      await tick();
      if (!live()) return;
      let out = img;
      if (warp) {
        const size = capOutputSize(outputSizeFor(corners));
        if (size.w < 50 || size.h < 50) { setStatus(''); note.textContent = '모서리 네 개가 너무 가까워요. 종이 모서리에 맞춰 주세요.'; note.hidden = false; return; }
        out = warpPerspective(img, corners, size.w, size.h);
      }
      const thin = paperCoverage(out) < THIN_PAPER;
      const norm = normalizeLighting(out);
      out = null;
      if (!live()) return;
      const c = canvasOf(norm);
      cache = { source: src, img: norm };
      setStatus('');
      showRect(norm, c, { thin, back: () => showCorners(img, canvas, corners) });
    }

    stage.append(
      stageHead('종이 모서리', viewer),
      el('p', { className: 'hint', textContent: '파란 동그라미를 종이의 네 모서리에 맞춘 뒤 ‘펴기’를 눌러 주세요. 두 손가락으로 확대·이동할 수 있어요.' }),
      viewer.host, note,
      el('div', { className: 'actions sticky-bar' },
        button('펴기', 'primary', () => process(true)),
        button('펴지 않고 쓰기', '', () => process(false)),
        ...backButtons()),
    );
  }

  // ---------------- chart rect + grid ----------------
  // kept: { rect, cols, rows, manual } to restore (back from the legend step), else a fresh suggestion.
  async function showRect(img, canvas, { thin, back, kept = null }) {
    stage.replaceChildren();
    delete root.dataset.rect; // data-rect/cols/rows mirror the rect stage (read by browser checks)
    const W = img.width, H = img.height;
    setStatus('차트를 찾는 중…');
    await tick();
    if (!live()) return;
    let rect, cols, rows, unread = false;
    let manual = false; // cols/rows typed by the user: kept unless the geometry really changes
    if (kept) {
      rect = { ...kept.rect }; cols = kept.cols; rows = kept.rows; manual = !!kept.manual;
    } else {
      rect = suggestChartRect(img) || defaultRect(W, H);
      const found = detectGrid(img, rect);
      cols = found.cols || 10; rows = found.rows || 10;
      unread = !(found.cols && found.rows);
    }
    const pitchOf = (r, c, n) => Math.max(1, Math.min(r.w / c, r.h / n));
    let startRect = { ...rect };
    let pitch = pitchOf(rect, cols, rows); // cell size in image px; bounds the snap slack
    setStatus('');
    if (!live()) return;

    const inputs = {};
    const publish = () => { root.dataset.rect = JSON.stringify(rect); root.dataset.cols = cols; root.dataset.rows = rows; };
    const syncInputs = () => { inputs.cols.value = cols; inputs.rows.value = rows; };
    const note = el('p', { className: 'inline-notice', hidden: !(thin || unread),
      textContent: thin ? THIN_PAPER_MSG : '칸 수를 읽지 못했어요. 아래 숫자를 직접 맞춰 주세요.' });

    const viewer = createViewer({
      canvas, W, H, handleColor: '#d81b60', hasBody: true,
      getHandles: () => rectCorners(rect),
      onHandle: (i, p) => { rect = dragRectCorner(rect, i, p, W, H); publish(); },
      onBody: (dx, dy) => { rect = moveRect(rect, dx, dy, W, H); publish(); },
      onStart() { startRect = { ...rect }; },
      onCommit() {
        // ruling: snap a hand-drawn rect to the outer grid lines, then read the grid (pointerup only)
        // slack: ~6 screen px of finger imprecision, but under half a cell so it cannot reach the next line
        // per-axis pitch of the rect before this drag (the new rect may hold padding): what counts as a blank band
        const cellPx = { x: startRect.w / cols, y: startRect.h / rows };
        rect = snapRect(img, rect, Math.min(6 / viewer.scale(), 0.4 * pitch), cellPx);
        if (shouldRedetect(startRect, rect, cols, rows, manual)) {
          const g = detectGrid(img, rect);
          if (g.cols > 0 && g.rows > 0) { cols = g.cols; rows = g.rows; manual = false; pitch = pitchOf(rect, cols, rows); syncInputs(); }
        }
        publish();
        viewer.drawNow();
      },
      drawOverlay(ctx, v, { vw, vh }) {
        const a = toScreen(v, { x: rect.x, y: rect.y }), b = toScreen(v, { x: rect.x + rect.w, y: rect.y + rect.h });
        ctx.fillStyle = 'rgba(0,0,0,.25)';
        ctx.beginPath(); ctx.rect(0, 0, vw, vh); ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y); ctx.fill('evenodd');
        const sx = (b.x - a.x) / cols, sy = (b.y - a.y) / rows;
        ctx.strokeStyle = 'rgba(216,27,96,.9)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (sx >= 3) for (let i = 1; i < cols; i++) { const x = a.x + i * sx; ctx.moveTo(x, a.y); ctx.lineTo(x, b.y); }
        if (sy >= 3) for (let j = 1; j < rows; j++) { const y = a.y + j * sy; ctx.moveTo(a.x, y); ctx.lineTo(b.x, y); }
        ctx.stroke();
        ctx.lineWidth = 2;
        ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
      },
    });
    setViewer(viewer);

    function stepper(label, get, set, key) {
      const input = el('input', { type: 'number', className: 'count-input', min: 1, max: 200, step: 1, value: get() });
      input.inputMode = 'numeric';
      input.setAttribute('aria-label', label);
      inputs[key] = input;
      const apply = n => { manual = true; set(n); pitch = pitchOf(rect, cols, rows); publish(); viewer.drawNow(); }; // overlay redraws at once
      input.addEventListener('input', () => { const n = clampCount(input.value); if (n !== null) apply(n); });
      input.addEventListener('change', () => { input.value = get(); });
      const bump = d => () => { apply(stepCount(get(), d)); input.value = get(); };
      return el('div', { className: 'stepper' },
        el('span', { className: 'stepper-label', textContent: label }),
        el('div', { className: 'stepper-row' },
          labelled(button('−', 'step', bump(-1)), label + ' 줄이기'),
          input,
          labelled(button('+', 'step', bump(1)), label + ' 늘리기')));
    }

    const next = () => {
      // source + manual let 이전 (legend -> region) restore exactly this rect and these counts
      state.region = { img, rect: { ...rect }, cols, rows, manual, source: src };
      goTo('legend');
    };
    const actions = el('div', { className: 'actions' }, button('다음', 'primary', next));
    if (back) actions.append(button('모서리 다시 맞추기', '', back));
    actions.append(...backButtons());

    const panel = el('div', { className: 'sticky-bar' },
      el('div', { className: 'counts' },
        stepper('가로 칸 수', () => cols, n => { cols = n; }, 'cols'),
        stepper('세로 단 수', () => rows, n => { rows = n; }, 'rows')),
      actions);
    stage.append(
      stageHead('차트 위치', viewer),
      el('p', { className: 'hint', textContent: '분홍 동그라미를 끌어 차트 테두리에 맞추고, 사각형 안쪽을 끌면 통째로 움직여요. 두 손가락(또는 휠)으로 확대·이동할 수 있어요. 칸 수가 다르게 읽히면 아래 숫자를 고쳐 주세요.' }),
      viewer.host, note, panel,
    );
    publish();
  }
}
