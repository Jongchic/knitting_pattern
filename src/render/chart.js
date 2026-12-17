// Chart view renderer: flat colored cells with a thin grid.
import { rgbToHex } from '../core/color.js';
import { OTHER, OUTSIDE } from '../core/classify.js';

// "차트 밖" cells: a pale hatched square, so they read as "not part of the pattern" (the knit view skips them).
export const OUTSIDE_FILL = '#f4f1ec';
export const OUTSIDE_LINE = '#cfc8bd';
export function drawOutsideCell(ctx, x, y, cell) {
  ctx.clearRect(x, y, cell, cell);
  ctx.fillStyle = OUTSIDE_FILL;
  ctx.fillRect(x, y, cell, cell);
  ctx.strokeStyle = OUTSIDE_LINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + 1, y + cell - 1); ctx.lineTo(x + cell - 1, y + 1);
  ctx.stroke();
}

// dpr: backing-store scale (defaults to the screen's; callers lower it to stay under the canvas size limit).
export function drawChart(canvas, chart, groups, { cell = 10, dpr = globalThis.devicePixelRatio || 1 } = {}) {
  const { cols, rows, cells, otherColors } = chart;
  const w = cols * cell, h = rows * cell;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const v = cells[i];
      if (v === OUTSIDE) { drawOutsideCell(ctx, c * cell, r * cell, cell); continue; }
      const rgb = v === OTHER ? otherColors[i] : null;
      ctx.fillStyle = v === OTHER ? (rgb ? rgbToHex(rgb) : '#888888') : groups[v].color;
      ctx.fillRect(c * cell, r * cell, cell, cell);
    }
  }

  ctx.strokeStyle = '#999999';
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (cells[r * cols + c] === OUTSIDE) continue;
      ctx.rect(c * cell + 0.25, r * cell + 0.25, cell - 0.5, cell - 0.5);
    }
  }
  ctx.stroke();

  // OTHER cells: X marker
  ctx.strokeStyle = '#444444';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] !== OTHER) continue;
    const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
    ctx.moveTo(x + 1, y + 1); ctx.lineTo(x + cell - 1, y + cell - 1);
    ctx.moveTo(x + cell - 1, y + 1); ctx.lineTo(x + 1, y + cell - 1);
  }
  ctx.stroke();
}
