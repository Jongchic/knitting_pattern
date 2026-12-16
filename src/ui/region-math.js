// Pure geometry helpers for the region step (unit-tested; no DOM).

export const MIN_RECT = 12;       // smallest rect side in image px (detectGrid needs >= 12)
export const MAX_ZOOM = 16;       // x the fit-to-view scale
export const HIT_RADIUS = 22;     // screen px: 44px touch target around each 28px handle
export const HANDLE_RADIUS = 14;  // screen px: drawn circle is 28px across
export const WARP_MAX = 2000;     // long side cap for the unwarped photo (phone memory)
export const THIN_PAPER = 0.05;   // paperCoverage below this: warn that the paper margin is too thin
export const MAX_COUNT = 200;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---- view: image px -> screen css px  (screen = image * scale + t) ----
export function fitView(imgW, imgH, vw, vh) {
  const scale = Math.min(vw / imgW, vh / imgH);
  return { scale, tx: (vw - imgW * scale) / 2, ty: (vh - imgH * scale) / 2 };
}
export const toScreen = (v, p) => ({ x: p.x * v.scale + v.tx, y: p.y * v.scale + v.ty });
export const toImage = (v, p) => ({ x: (p.x - v.tx) / v.scale, y: (p.y - v.ty) / v.scale });

// Keep the image from leaving the viewport; centre it on an axis where it is smaller than the viewport.
export function clampView(v, { imgW, imgH, vw, vh }) {
  const iw = imgW * v.scale, ih = imgH * v.scale;
  const tx = iw <= vw ? (vw - iw) / 2 : clamp(v.tx, vw - iw, 0);
  const ty = ih <= vh ? (vh - ih) / 2 : clamp(v.ty, vh - ih, 0);
  return { scale: v.scale, tx, ty };
}

// Scale by `factor` about screen point (sx, sy); scale stays within [fit, fit * MAX_ZOOM].
export function zoomAt(v, sx, sy, factor, lim) {
  const fit = fitView(lim.imgW, lim.imgH, lim.vw, lim.vh).scale;
  const scale = clamp(v.scale * factor, fit, fit * MAX_ZOOM);
  const k = scale / v.scale;
  return clampView({ scale, tx: sx - (sx - v.tx) * k, ty: sy - (sy - v.ty) * k }, lim);
}

export function panBy(v, dx, dy, lim) {
  return clampView({ scale: v.scale, tx: v.tx + dx, ty: v.ty + dy }, lim);
}

// ---- photo corners ----
// Pull each corner toward the quad centre by max(4px, 0.5% of the long side), per axis: warping with the
// exact page corners leaves a 1px rim of table colour that breaks the paper estimate.
export function insetCorners(c) {
  const xs = c.map((p) => p.x), ys = c.map((p) => p.y);
  const cx = xs.reduce((a, b) => a + b, 0) / 4, cy = ys.reduce((a, b) => a + b, 0) / 4;
  const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const d = Math.max(4, 0.005 * side);
  const pull = (v, centre) => v + Math.sign(centre - v) * Math.min(d, Math.abs(centre - v) / 2);
  return c.map((p) => ({ x: pull(p.x, cx), y: pull(p.y, cy) }));
}

// Scale the unwarped size down so its long side is at most `max`.
export function capOutputSize(size, max = WARP_MAX) {
  const k = Math.min(1, max / Math.max(size.w, size.h));
  return { w: Math.max(1, Math.round(size.w * k)), h: Math.max(1, Math.round(size.h * k)) };
}

// ---- cols / rows ----
export function clampCount(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return clamp(Math.round(n), 1, MAX_COUNT);
}
export function stepCount(cur, delta) {
  return clampCount((Number.isFinite(cur) ? cur : 0) + delta);
}

// ---- rect editing (corner index: 0 TL, 1 TR, 2 BR, 3 BL; image px) ----
export function rectCorners(r) {
  return [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
}

export function dragRectCorner(r, index, p, W, H) {
  const opp = rectCorners(r)[(index + 2) % 4];
  const left = index === 0 || index === 3, top = index === 0 || index === 1;
  const nx = left ? clamp(p.x, 0, opp.x - MIN_RECT) : clamp(p.x, opp.x + MIN_RECT, W);
  const ny = top ? clamp(p.y, 0, opp.y - MIN_RECT) : clamp(p.y, opp.y + MIN_RECT, H);
  return { x: Math.min(nx, opp.x), y: Math.min(ny, opp.y), w: Math.abs(nx - opp.x), h: Math.abs(ny - opp.y) };
}

export function moveRect(r, dx, dy, W, H) {
  return { x: clamp(r.x + dx, 0, Math.max(0, W - r.w)), y: clamp(r.y + dy, 0, Math.max(0, H - r.h)), w: r.w, h: r.h };
}

export function defaultRect(W, H) {
  return { x: Math.round(W * 0.2), y: Math.round(H * 0.2), w: Math.round(W * 0.6), h: Math.round(H * 0.6) };
}

// What is under screen point `pt`? handles are image points (4 corners). The nearest handle within
// HIT_RADIUS wins; otherwise inside the (axis-aligned, handles[0]..handles[2]) rect = move it; else pan.
export function hitTest(view, handles, pt, hasBody) {
  let best = -1, bd = HIT_RADIUS;
  handles.forEach((h, i) => {
    const s = toScreen(view, h);
    const d = Math.hypot(s.x - pt.x, s.y - pt.y);
    if (d <= bd) { bd = d; best = i; }
  });
  if (best >= 0) return { type: 'handle', index: best };
  if (hasBody) {
    const a = toScreen(view, handles[0]), b = toScreen(view, handles[2]);
    if (pt.x >= a.x && pt.x <= b.x && pt.y >= a.y && pt.y <= b.y) return { type: 'body' };
  }
  return { type: 'pan' };
}

// A press only becomes an edit once the pointer has travelled this far (css px): taps and pan attempts are not edits.
export const DRAG_THRESHOLD = 4;
export const movedPastThreshold = (from, to) => Math.hypot(to.x - from.x, to.y - from.y) >= DRAG_THRESHOLD;

// After a rect edit: re-read cols/rows from the image? Counts the user typed (manual) survive unless an edge moved by
// more than half a cell; counts that are still auto-detected are re-read whenever the rect changed at all.
export function shouldRedetect(prev, next, cols, rows, manual) {
  const moved = Math.max(Math.abs(next.x - prev.x), Math.abs(next.y - prev.y),
    Math.abs(next.x + next.w - prev.x - prev.w), Math.abs(next.y + next.h - prev.y - prev.h));
  if (moved === 0) return false;
  if (!manual) return true;
  const half = Math.min(prev.w / Math.max(1, cols), prev.h / Math.max(1, rows)) / 2;
  return moved > half;
}
