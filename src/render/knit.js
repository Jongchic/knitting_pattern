// Knitted-fabric preview: V-shaped stitches (two tilted ellipses per cell).
import { shade, rgbToHex } from '../core/color.js';
import { OTHER, OUTSIDE, dominantGroup } from '../core/classify.js';

export function knitRepeats(cols) {
  return cols <= 40 ? 3 : cols <= 80 ? 2 : 1;
}

const TILT = 0.55;

// dpr: backing-store scale (defaults to the screen's). background: fill the whole canvas with this colour
// first (opaque export); without it the canvas is cleared and OUTSIDE cells stay transparent.
export function drawKnit(canvas, chart, groups, { stitchW = 10, dpr = globalThis.devicePixelRatio || 1, background = null } = {}) {
  const { cols, rows, cells, otherColors } = chart;
  const W = stitchW, H = stitchW * 0.75;
  const reps = knitRepeats(cols);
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

// Resolves with the PNG blob (null if the canvas could not be encoded) once the download was started.
export function exportPng(canvas, filename) {
  return new Promise((resolve) => canvas.toBlob((blob) => {
    if (!blob) { resolve(null); return; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    resolve(blob);
  }, 'image/png'));
}
