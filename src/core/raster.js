// File -> canvas: PDF (pdf.js from CDN) and photos. Everything stays in the browser.
import { suggestChartRect, detectGrid } from './grid.js';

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

export function scorePage(canvas) {
  const img = toImageData(canvas);
  const rect = suggestChartRect(img);
  if (!rect) return 0;
  const g = detectGrid(img, rect);
  return g && g.cols >= 5 && g.rows >= 5 ? g.cols * g.rows : 0;
}
