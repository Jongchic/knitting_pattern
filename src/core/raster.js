// File -> canvas: PDF (pdf.js from CDN) and photos. Everything stays in the browser.
import { suggestChartRect, detectGrid, sampleCells } from './grid.js';

export const THUMB_MAX = 240;
export const PAGE_MAX = 2400;

const PDFJS_VERSION = '4.10.38';
const PDFJS_BASE = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/`;

export class PdfOpenError extends Error {
  constructor(msg = '이 파일을 열 수 없어요', cause) { super(msg); this.name = 'PdfOpenError'; if (cause) this.cause = cause; }
}
export class ImageOpenError extends Error {
  constructor(msg = '이 파일을 열 수 없어요', cause) { super(msg); this.name = 'ImageOpenError'; if (cause) this.cause = cause; }
}

let pdfjsPromise = null;
function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(/* @vite-ignore */ PDFJS_BASE + 'pdf.min.mjs').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = PDFJS_BASE + 'pdf.worker.min.mjs';
      return lib;
    });
    pdfjsPromise.catch(() => { pdfjsPromise = null; }); // allow retry after a network failure
  }
  return pdfjsPromise;
}

export async function loadPdf(data) {
  let doc;
  try {
    const lib = await getPdfjs();
    // pdf.js may transfer the buffer to its worker; hand it a copy.
    doc = await lib.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
  } catch (err) {
    throw new PdfOpenError(undefined, err); // garbage, encrypted (PasswordException), or library unreachable
  }
  return {
    pageCount: doc.numPages,
    async renderPage(i, maxSide) {
      let page;
      try { page = await doc.getPage(i + 1); } catch (err) { throw new PdfOpenError(undefined, err); }
      const base = page.getViewport({ scale: 1 });
      const scale = maxSide / Math.max(base.width, base.height);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      page.cleanup();
      return canvas;
    },
  };
}

export async function loadImageFile(file, opts = { imageOrientation: 'from-image' }) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, opts);
  } catch (err) {
    throw new ImageOpenError(undefined, err);
  }
  const k = Math.min(1, PAGE_MAX / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * k));
  canvas.height = Math.max(1, Math.round(bmp.height * k));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  return canvas;
}

export function toImageData(canvas) {
  return canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
}

// Pages are scored at this long side. Callers render each page at SCORE_MAX, score it and discard
// the render; do NOT score thumbnails (grid detection is unreliable at THUMB_MAX).
export const SCORE_MAX = 1100;
export const FLAT_TOL = 40;       // max channel distance from the cell's median colour to count as "same"
export const FLAT_PIXELS = 0.85;  // share of central-region pixels within FLAT_TOL for a flat cell
export const FLAT_CELLS = 0.7;    // share of flat cells needed for the region to be a chart

// Share of cells whose central 50% x 50% region is flat: >= FLAT_PIXELS of its pixels are within
// FLAT_TOL (max RGB channel difference) of the region's median colour. Photos and textures fail this;
// solid colour cells pass. Grid/number lines sit outside the central region.
export function flatCellFraction(img, rect, cols, rows) {
  const cw = rect.w / cols, ch = rect.h / rows;
  let flat = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = Math.max(0, Math.round(rect.x + (c + 0.25) * cw));
      const y0 = Math.max(0, Math.round(rect.y + (r + 0.25) * ch));
      const x1 = Math.min(img.width, x0 + Math.max(1, Math.round(cw / 2)));
      const y1 = Math.min(img.height, y0 + Math.max(1, Math.round(ch / 2)));
      const px = [];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * img.width + x) * 4; px.push(i); }
      if (!px.length) continue;
      const med = [0, 1, 2].map((ch2) => {
        const v = px.map((i) => img.data[i + ch2]).sort((a, b) => a - b);
        return v[v.length >> 1];
      });
      let near = 0;
      for (const i of px) {
        if (Math.max(Math.abs(img.data[i] - med[0]), Math.abs(img.data[i + 1] - med[1]), Math.abs(img.data[i + 2] - med[2])) <= FLAT_TOL) near++;
      }
      if (near / px.length >= FLAT_PIXELS) flat++;
    }
  }
  return flat / (cols * rows);
}

// Share of cells covered by the PALETTE_K most common colours (cell median colours quantised to
// 32 levels per channel). Charts use a handful of flat colours; photos spread over hundreds of bins.
export const PALETTE_K = 12;
export const PALETTE_COVER = 0.9;
export function paletteCoverage(img, rect, cols, rows) {
  const bins = new Map();
  for (const [r, g, b] of sampleCells(img, rect, cols, rows)) {
    const k = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    bins.set(k, (bins.get(k) || 0) + 1);
  }
  const top = [...bins.values()].sort((a, b) => b - a).slice(0, PALETTE_K);
  return top.reduce((a, b) => a + b, 0) / (cols * rows);
}

// cols*rows of the detected chart grid if the page has one (>= 5x5, mostly flat cells), else 0.
export function scorePage(canvas) {
  const img = toImageData(canvas);
  const rect = suggestChartRect(img);
  if (!rect) return 0;
  const g = detectGrid(img, rect);
  if (!g || g.cols < 5 || g.rows < 5) return 0;
  if (flatCellFraction(img, rect, g.cols, g.rows) < FLAT_CELLS) return 0;
  if (paletteCoverage(img, rect, g.cols, g.rows) < PALETTE_COVER) return 0;
  return g.cols * g.rows;
}
