// Synthetic chart generator for tests.
import { solveHomography, applyHomography } from "../src/core/warp.js";
// Geometry: pitch p = cell + lineW. Grid lines sit at x = rect.x + c*p (c = 0..cols), each lineW wide;
// cell (c, r) occupies x = rect.x + c*p + lineW .. +cell. rect.w = cols*p + lineW (outer border included).

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export function randomCells(cols, rows, nColors, seed) {
  let s = (seed >>> 0) || 1;
  const rnd = () => { // mulberry32
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from({ length: cols * rows }, () => Math.floor(rnd() * nColors));
}

// Whole rows are one solid color (long flat stripes).
export function stripeCells(cols, rows, nColors, seed) {
  const rowColors = randomCells(1, rows, nColors, seed);
  const out = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push(rowColors[r]);
  return out;
}

export function makeChartCanvas({
  cols, rows, cell = 12, palette, cells, line = '#888888', lineW = 1,
  margin = 40, page = null, extras = true, pitch = null, numberGap = 14, bothSides = false,
  borderColor = null, leftText = false, noise = 0, noiseSeed = 1, numberScale = 0.8,
}) {
  // pitch (float) overrides cell + lineW; lines/cells are then drawn at sub-pixel positions.
  const p = pitch !== null ? pitch : cell + lineW;
  cell = p - lineW;
  const cw = Math.round(cols * p + lineW);
  const ch = Math.round(rows * p + lineW);
  const rect = { x: margin, y: margin, w: cw, h: ch };
  const W = page ? page.w : margin * 2 + cw + numberGap + 40;
  const H = page ? page.h : margin * 2 + ch + numberGap + 12 + 70;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // grid lines: fill the whole chart with the line color, then paint cells over it
  ctx.fillStyle = line;
  ctx.fillRect(rect.x, rect.y, cw, ch);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = palette[cells[r * cols + c]];
      ctx.fillRect(rect.x + c * p + lineW, rect.y + r * p + lineW, cell, cell);
    }
  }

  if (borderColor) { // outer border in its own color, lineW wide, over the grid lines
    ctx.fillStyle = borderColor;
    ctx.fillRect(rect.x, rect.y, cw, lineW);
    ctx.fillRect(rect.x, rect.y + ch - lineW, cw, lineW);
    ctx.fillRect(rect.x, rect.y, lineW, ch);
    ctx.fillRect(rect.x + cw - lineW, rect.y, lineW, ch);
  }

  if (leftText) { // separate text block (pattern labels) ~20px left of the chart
    ctx.fillStyle = '#222222';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';
    ctx.font = '12px sans-serif';
    for (let i = 0; i < 8; i++) ctx.fillText('패턴 A ' + (i + 1), rect.x - 20, rect.y + 10 + i * 18);
  }

  if (extras) {
    // red 2px "pattern repeat" rectangle drawn on top of grid lines
    const c0 = Math.min(2, cols - 1), c1 = Math.max(c0 + 1, Math.floor(cols / 2));
    const r0 = Math.min(3, rows - 1), r1 = Math.max(r0 + 1, Math.floor(rows / 2));
    const x0 = rect.x + c0 * p, x1 = rect.x + c1 * p;
    const y0 = rect.y + r0 * p, y1 = rect.y + r1 * p;
    ctx.fillStyle = '#e02020';
    ctx.fillRect(x0, y0, x1 - x0 + 2, 2);
    ctx.fillRect(x0, y1, x1 - x0 + 2, 2);
    ctx.fillRect(x0, y0, 2, y1 - y0 + 2);
    ctx.fillRect(x1, y0, 2, y1 - y0 + 2);

    // numbers and legend text, each >= 12px away from the chart
    ctx.fillStyle = '#222222';
    ctx.textBaseline = 'top';
    ctx.font = `${Math.max(3, Math.min(10, Math.floor(numberScale * p)))}px sans-serif`; // glyphs <= numberScale x pitch
    ctx.textAlign = 'left';
    for (let r = 0; r < rows; r++) {
      ctx.fillText(String(rows - r), rect.x + cw + numberGap, rect.y + r * p + 1);
    }
    if (bothSides) {
      ctx.textAlign = 'right';
      for (let r = 0; r < rows; r++) ctx.fillText(String(rows - r), rect.x - numberGap, rect.y + r * p + 1);
      ctx.textAlign = 'center';
    }
    ctx.textAlign = 'center';
    for (let c = 0; c < cols; c += 2) {
      ctx.fillText(String(cols - c), rect.x + c * p + p / 2, rect.y + ch + numberGap);
    }
    ctx.textAlign = 'left';
    ctx.font = '11px sans-serif';
    for (let i = 0; i < 4; i++) {
      ctx.fillText('Legend MC ' + (i + 1) + ' = yarn color name sample', rect.x, rect.y + ch + 40 + i * 14);
    }
  }
  if (noise) { // seeded gaussian noise (sigma = noise) on every channel
    const id = ctx.getImageData(0, 0, W, H), d = id.data;
    let st = noiseSeed >>> 0 || 1;
    const rnd = () => { st = (st + 0x6D2B79F5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) + 1) / 4294967297; };
    for (let i = 0; i < d.length; i += 4) {
      for (let k = 0; k < 3; k++) d[i + k] += noise * Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
    }
    ctx.putImageData(id, 0, 0);
  }
  return { canvas, rect };
}

// Photo simulator: perspective-places srcCanvas at corners (TL,TR,BR,BL, destination pixels) over a table-colored
// background, multiplies a diagonal light gradient (top-left lightFrom -> bottom-right lightTo) and a warm cast.
export function makePhoto(srcCanvas, corners, { outW, outH, lightFrom = 0.55, lightTo = 1.0, bg = '#6b5a48' } = {}) {
  const sw = srcCanvas.width, sh = srcCanvas.height;
  const sdata = srcCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
  const Hm = solveHomography(corners, [{ x: 0, y: 0 }, { x: sw, y: 0 }, { x: sw, y: sh }, { x: 0, y: sh }]); // dst -> src
  const bgc = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  const out = makeCanvas(outW, outH);
  const octx = out.getContext('2d', { willReadFrequently: true });
  const img = octx.createImageData(outW, outH);
  const warm = [1.0, 0.95, 0.85];
  const px = (x, y, k) => sdata[(Math.min(sh - 1, Math.max(0, y)) * sw + Math.min(sw - 1, Math.max(0, x))) * 4 + k];
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const s = applyHomography(Hm, { x: x + 0.5, y: y + 0.5 });
      const inside = s.x >= 0 && s.x < sw && s.y >= 0 && s.y < sh;
      const t = (x / (outW - 1) + y / (outH - 1)) / 2;
      const light = lightFrom + (lightTo - lightFrom) * t;
      const o = (y * outW + x) * 4;
      for (let k = 0; k < 3; k++) {
        let v = bgc[k];
        if (inside) {
          const fx = s.x - 0.5, fy = s.y - 0.5;
          const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
          v = (px(x0, y0, k) * (1 - ax) + px(x0 + 1, y0, k) * ax) * (1 - ay) + (px(x0, y0 + 1, k) * (1 - ax) + px(x0 + 1, y0 + 1, k) * ax) * ay;
        }
        img.data[o + k] = Math.round(Math.min(255, v * light * warm[k]));
      }
      img.data[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}
