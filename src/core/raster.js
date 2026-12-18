// File -> canvas: PDF (pdf.js from CDN) and photos. Everything stays in the browser.
import { suggestChartRect, detectGrid, sampleCells } from './grid.js';
import { deltaE } from './color.js';

export const THUMB_MAX = 240;
export const PAGE_MAX = 2400;

const PDFJS_VERSION = '4.10.38';
const PDFJS_ROOT = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/`;
// The legacy build ships its own polyfills (Promise.withResolvers etc.), so PDFs open on iOS < 17.4 and in
// in-app browsers (KakaoTalk) on older engines. The modern build/ would fail there before reading a byte.
export const PDFJS_LIB_URL = PDFJS_ROOT + 'legacy/build/pdf.min.mjs';
export const PDFJS_WORKER_URL = PDFJS_ROOT + 'legacy/build/pdf.worker.min.mjs';
// Character maps (Korean/CJK fonts) and the standard 14 fonts: without them text in some PDFs renders blank.
export const PDFJS_CMAP_URL = PDFJS_ROOT + 'cmaps/';
export const PDFJS_FONT_URL = PDFJS_ROOT + 'standard_fonts/';

export class PdfOpenError extends Error {
  constructor(msg = '이 파일을 열 수 없어요', cause) { super(msg); this.name = 'PdfOpenError'; if (cause) this.cause = cause; }
}
// pdf.js itself (or its worker) could not be loaded from the CDN: a network problem, not a bad file.
export class PdfLibError extends PdfOpenError {
  constructor(cause) { super('PDF 도구를 불러오지 못했어요', cause); this.name = 'PdfLibError'; }
}
export class ImageOpenError extends Error {
  constructor(msg = '이 파일을 열 수 없어요', cause) { super(msg); this.name = 'ImageOpenError'; if (cause) this.cause = cause; }
}

let pdfjsPromise = null;
function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(/* @vite-ignore */ PDFJS_LIB_URL).then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
      return lib;
    });
    pdfjsPromise.catch(() => { pdfjsPromise = null; }); // allow retry after a network failure
  }
  return pdfjsPromise;
}

// pdf.js reports a worker that could not be fetched as "Setting up fake worker failed: ...".
const isWorkerLoadError = err => /fake worker/i.test(String(err?.message ?? err));

// opts.libUrl: load pdf.js from another URL (tests use an unreachable one to check PdfLibError).
export async function loadPdf(data, opts = {}) {
  let lib;
  try {
    lib = opts.libUrl ? await import(/* @vite-ignore */ opts.libUrl) : await getPdfjs();
  } catch (err) {
    throw new PdfLibError(err);
  }
  let doc;
  try {
    // pdf.js may transfer the buffer to its worker; hand it a copy.
    doc = await lib.getDocument({
      data: new Uint8Array(data.slice(0)),
      cMapUrl: PDFJS_CMAP_URL, cMapPacked: true, standardFontDataUrl: PDFJS_FONT_URL,
    }).promise;
  } catch (err) {
    if (isWorkerLoadError(err)) throw new PdfLibError(err);
    throw new PdfOpenError(undefined, err); // garbage or encrypted (PasswordException)
  }
  return {
    pageCount: doc.numPages,
    // Frees the pdf.js document and its worker memory; renderPage afterwards rejects with PdfOpenError.
    destroy: () => doc.destroy(),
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
// Photo rejection works on the cell colours (sampleCells medians). A chart is made of a few flat
// colours, so (1) neighbouring cells are either the same colour or clearly different, and
// (2) a handful of colour clusters covers nearly every cell. Photos, smooth gradients and textures
// fail one or both, in colour or greyscale.
export const SAME_DE = 1.5;        // deltaE <= this: same colour
export const DIFF_DE = 12;         // deltaE >= this: clearly different colour
export const STEP_PAIRS = 0.9;     // share of neighbour pairs that must be same-or-clearly-different
export const CLUSTER_DE = 3;       // cells within this deltaE of a cluster representative join it
export const CLUSTER_K = 12;       // the K biggest clusters ...
export const CLUSTER_COVER = 0.9;  // ... must cover this share of cells

// Share of horizontal+vertical neighbour pairs that are same-or-clearly-different.
export function stepFraction(colors, cols, rows) {
  let ok = 0, n = 0;
  const check = (a, b) => {
    const d = deltaE(colors[a], colors[b]);
    n++;
    if (d <= SAME_DE || d >= DIFF_DE) ok++;
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (c + 1 < cols) check(r * cols + c, r * cols + c + 1);
      if (r + 1 < rows) check(r * cols + c, (r + 1) * cols + c);
    }
  }
  return n ? ok / n : 0;
}

// Share of cells in the CLUSTER_K biggest colour clusters (greedy leader clustering). 0 if there
// are far more clusters than a chart could have.
export function clusterCoverage(colors) {
  const reps = [];
  const counts = [];
  for (const col of colors) {
    let hit = -1;
    for (let i = 0; i < reps.length; i++) if (deltaE(col, reps[i]) <= CLUSTER_DE) { hit = i; break; }
    if (hit >= 0) counts[hit]++;
    else {
      if (reps.length >= 64) return 0;
      reps.push(col); counts.push(1);
    }
  }
  counts.sort((a, b) => b - a);
  return counts.slice(0, CLUSTER_K).reduce((a, b) => a + b, 0) / colors.length;
}

// cols*rows of the detected chart grid if the page has one (>= 5x5, chart-like cell colours), else 0.
export function scorePage(canvas) {
  return scorePageInfo(canvas).score;
}

// score as above; gridLike: a grid of >= 5x5 was found (whether or not its cells looked like a chart).
export function scorePageInfo(canvas) {
  const img = toImageData(canvas);
  const rect = suggestChartRect(img);
  if (!rect) return { score: 0, gridLike: false };
  const g = detectGrid(img, rect);
  if (!g || g.cols < 5 || g.rows < 5) return { score: 0, gridLike: false };
  const colors = sampleCells(img, rect, g.cols, g.rows);
  const chartLike = stepFraction(colors, g.cols, g.rows) >= STEP_PAIRS && clusterCoverage(colors) >= CLUSTER_COVER;
  return { score: chartLike ? g.cols * g.rows : 0, gridLike: true };
}

// Score PDF page i (0-based) for the open screen's '차트 있음'. A small chart on a big page has cells of only
// ~5px at SCORE_MAX: a grid is found but cell colours blur across grid lines and fail the chart test. Only then is
// the page rendered again at PAGE_MAX and scored once more. Pages with no grid at SCORE_MAX are not retried: at
// PAGE_MAX, lines of text in a shaded box can pass as a grid. Each render is released before returning.
export async function scorePdfPage(pdf, i) {
  const score = async side => {
    const c = await pdf.renderPage(i, side);
    try { return scorePageInfo(c); } finally { c.width = c.height = 0; }
  };
  const first = await score(SCORE_MAX);
  if (first.score > 0 || !first.gridLike) return first.score;
  return (await score(PAGE_MAX)).score;
}
