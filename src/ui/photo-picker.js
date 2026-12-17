// "도안 사진 배색 예시" panel of the colour step: pick a page of the open pattern (or the opened photo) and box the
// garment; onApply(img, rect) gets the image and the box. Only the colours picked from it are ever stored.
import { toImageData } from '../core/raster.js';
import { createViewer, stageHead } from './step-region.js';
import { rectCorners, dragRectCorner, moveRect, toScreen } from './region-math.js';
import { el, button } from './util.js';

export const PHOTO_MAX = 1200; // only colours are needed: smaller than the chart pages (PAGE_MAX)
export const PHOTO_HINT = '도안 사진에서 옷 부분만 사각형으로 감싸 주세요. 밝은 그룹부터 밝은 색 순서로 칠해서, '
  + '원작의 무늬 색과 똑같이 짝지어지지는 않을 수 있어요.';
export const PHOTO_APPLY = '이 사진 색으로 배색';
const PAGE_ERROR = '그 쪽을 불러오지 못했어요. 다른 쪽을 골라 주세요.';

// A copy no bigger than max: the opened photo (state.source.canvas) stays untouched, it is still needed for
// '차트 하나 더'.
function scaledCopy(src, max) {
  const k = Math.min(1, max / Math.max(src.width, src.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(src.width * k)); c.height = Math.max(1, Math.round(src.height * k));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export function createPhotoPicker({ source, onApply, onClose }) {
  const host = el('div', { className: 'photo-picker' });
  let alive = true, seq = 0, viewer = null, own = null, img = null, rect = null, page = 0;
  const status = el('p', { className: 'status', hidden: true });
  const setStatus = msg => { status.textContent = msg; status.hidden = !msg; };
  const viewerHost = el('div', { className: 'legend-viewer' });
  const applyBtn = button(PHOTO_APPLY, 'primary', () => { if (img && rect) onApply(img, rect); });
  applyBtn.disabled = true;
  host.append(el('p', { className: 'hint', textContent: PHOTO_HINT }));
  if (source.kind === 'pdf') {
    const sel = el('select', { className: 'page-select' });
    sel.setAttribute('aria-label', '사진이 있는 쪽');
    for (let i = 0; i < source.pdf.pageCount; i++) sel.append(el('option', { value: String(i), textContent: `${i + 1}쪽` }));
    sel.value = '0'; // the cover is usually the photo
    sel.addEventListener('change', () => { page = Number(sel.value); load(); });
    host.append(el('label', { className: 'field' }, el('span', { textContent: '사진이 있는 쪽 ' }), sel));
  }
  host.append(status, viewerHost, el('div', { className: 'actions' }, applyBtn, button('닫기', '', onClose)));

  function release() {
    viewer?.dispose(); viewer = null;
    if (own) { own.width = 0; own.height = 0; own = null; }
    img = null; applyBtn.disabled = true;
    viewerHost.replaceChildren();
    delete host.dataset.photoRect;
  }

  async function load() {
    release();
    const my = ++seq;
    setStatus('불러오는 중…');
    let canvas;
    try {
      canvas = source.kind === 'pdf'
        ? await source.pdf.renderPage(page, PHOTO_MAX) // never destroy the pdf here
        : (await Promise.resolve(), scaledCopy(source.canvas, PHOTO_MAX));
    } catch {
      if (alive && my === seq) setStatus(PAGE_ERROR);
      return;
    }
    if (!alive || my !== seq) { canvas.width = canvas.height = 0; return; }
    setStatus('');
    own = canvas;
    img = toImageData(canvas);
    const W = img.width, H = img.height;
    rect = { x: Math.round(W * 0.1), y: Math.round(H * 0.1), w: Math.round(W * 0.8), h: Math.round(H * 0.8) };
    const publish = () => { host.dataset.photoRect = JSON.stringify(rect); };
    viewer = createViewer({
      canvas, W, H, handleColor: '#d81b60', hasBody: true,
      getHandles: () => rectCorners(rect),
      onHandle: (i, p) => { rect = dragRectCorner(rect, i, p, W, H); publish(); },
      onBody: (dx, dy) => { rect = moveRect(rect, dx, dy, W, H); publish(); },
      onCommit() { publish(); viewer.drawNow(); },
      drawOverlay(ctx, v, { vw, vh }) {
        const a = toScreen(v, { x: rect.x, y: rect.y });
        const b = toScreen(v, { x: rect.x + rect.w, y: rect.y + rect.h });
        ctx.fillStyle = 'rgba(0,0,0,.25)';
        ctx.beginPath(); ctx.rect(0, 0, vw, vh); ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y); ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(216,27,96,.95)'; ctx.lineWidth = 2;
        ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
      },
    });
    viewerHost.append(stageHead('사진 위치', viewer), viewer.host);
    applyBtn.disabled = false;
    publish();
  }

  load();
  return {
    host,
    dispose() { alive = false; seq++; release(); host.replaceChildren(); },
  };
}
