// Knitted-fabric preview: V-shaped stitches (two tilted ellipses per cell).
import { shade, rgbToHex } from '../core/color.js';
import { OTHER, OUTSIDE, dominantGroup } from '../core/classify.js';
import { chartRepeat } from '../core/project.js';

const TILT = 0.55;

// dpr: backing-store scale (defaults to the screen's). background: fill the whole canvas with this colour
// first (opaque export); without it the canvas is cleared and OUTSIDE cells stay transparent.
// repeat: copies of the chart side by side (default: the chart's own setting, 1 if it has none). Callers pass the
// value already clamped to the canvas limit (chart-ops knitRepeatFor) so the preview and the export agree.
export function drawKnit(canvas, chart, groups, {
  stitchW = 10, dpr = globalThis.devicePixelRatio || 1, background = null, repeat = chartRepeat(chart),
} = {}) {
  const { cols, rows, cells, otherColors } = chart;
  const W = stitchW, H = stitchW * 0.75;
  const reps = Math.max(1, Math.floor(repeat) || 1);
  const totalCols = cols * reps;
  const w = totalCols * W, h = rows * H;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, w, h); }

  const gap = shade(groups[dominantGroup(chart)].color, 0.55);
  const fills = groups.map((g) => g.color);
  const outlines = fills.map((f) => shade(f, 0.72));
  const colorOf = (i, v) => {
    if (v !== OTHER) return [fills[v], outlines[v]];
    const hex = rgbToHex(otherColors[i] || [136, 136, 136]);
    return [hex, shade(hex, 0.72)];
  };

  // Per cell: gap rect, then its two legs. Rows top to bottom (bottom row last, as in the
  // approved mockup), so each lower rect trims the upper row's leg tips and leaves thin gap lines.
  ctx.lineWidth = 0.7;
  const rx = 0.26 * W, ry = 0.78 * H, dx = 0.22 * W;
  for (let r = 0; r < rows; r++) {
    const cy = r * H + H / 2;
    for (let c = 0; c < totalCols; c++) {
      const i = r * cols + (c % cols);
      const v = cells[i];
      if (v === OUTSIDE) continue;
      ctx.fillStyle = gap;
      ctx.fillRect(c * W, r * H, W, H);
      const [fill, stroke] = colorOf(i, v);
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      const cx = c * W + W / 2;
      ctx.beginPath();
      ctx.ellipse(cx - dx, cy, rx, ry, -TILT, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx + dx, cy, rx, ry, TILT, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
    }
  }
}

// PNG of the canvas, or null if it could not be encoded (toBlob gave null or threw).
export function canvasToPng(canvas) {
  return new Promise((resolve) => {
    try { canvas.toBlob((blob) => resolve(blob || null), 'image/png'); } catch { resolve(null); }
  });
}

// Hands the PNG to the user: the share sheet where the browser can share files (phones, including in-app
// browsers that support it), else an <a download>. Resolves 'shared' | 'cancelled' (share sheet closed) |
// 'downloaded'. In-app browsers may ignore the download, so callers also show the image itself.
export async function savePng(blob, filename, nav = globalThis.navigator) {
  let file = null;
  try { file = new File([blob], filename, { type: 'image/png' }); } catch { file = null; }
  if (file && nav?.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file] });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
      // NotAllowedError (no user activation left) etc.: fall back to the download
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}

// Encodes and saves. Resolves { blob, how }; blob is null (and nothing is saved) if encoding failed.
export async function exportPng(canvas, filename, { nav } = {}) {
  const blob = await canvasToPng(canvas);
  if (!blob) return { blob: null, how: null };
  return { blob, how: await savePng(blob, filename, nav) };
}
