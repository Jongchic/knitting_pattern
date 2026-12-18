import { test, assert, assertEqual, skip } from './harness.js';
import { loadPdf, loadImageFile, scorePage, scorePageInfo, scorePdfPage, toImageData, PdfOpenError, PdfLibError, ImageOpenError, THUMB_MAX, PAGE_MAX, SCORE_MAX, PDFJS_LIB_URL, PDFJS_WORKER_URL, PDFJS_CMAP_URL } from '../src/core/raster.js';
import { suggestChartRect, detectGrid } from '../src/core/grid.js';
import { makeChartCanvas, randomCells } from './synthetic.js';

const P5 = ['#5f5f5f', '#d6d6d6', '#111111', '#9a9a9a', '#ffffff'];

async function fetchLocal(name) {
  const res = await fetch('./fixtures-local/' + name);
  if (!res.ok) return null;
  return res.arrayBuffer();
}

test('loadPdf rejects garbage with PdfOpenError', async () => {
  let e;
  try { await loadPdf(new TextEncoder().encode('hello').buffer); } catch (x) { e = x; }
  assert(e instanceof PdfOpenError, 'expected PdfOpenError, got ' + e);
});

test('loadPdf: pdf.js that cannot be fetched is a PdfLibError, a bad file is not', async () => {
  let e;
  try { await loadPdf(new TextEncoder().encode('hello').buffer, { libUrl: 'http://127.0.0.1:9/pdf.min.mjs' }); } catch (x) { e = x; }
  assert(e instanceof PdfLibError, 'expected PdfLibError, got ' + e);
  assert(e instanceof PdfOpenError, 'still a PdfOpenError');
  let g;
  try { await loadPdf(new TextEncoder().encode('hello').buffer); } catch (x) { g = x; }
  assert(g instanceof PdfOpenError && !(g instanceof PdfLibError), 'garbage is a file error, got ' + g);
});

test('pdf.js comes from the legacy build (iOS < 17.4) with cmaps', () => {
  assert(/pdfjs-dist@4\.10\.38\/legacy\/build\/pdf\.min\.mjs$/.test(PDFJS_LIB_URL), PDFJS_LIB_URL);
  assert(/pdfjs-dist@4\.10\.38\/legacy\/build\/pdf\.worker\.min\.mjs$/.test(PDFJS_WORKER_URL), PDFJS_WORKER_URL);
  assert(/pdfjs-dist@4\.10\.38\/cmaps\/$/.test(PDFJS_CMAP_URL), PDFJS_CMAP_URL);
});

test('renders thumbnails at <=240px', async () => {
  const data = await fetchLocal('sample-1.pdf');
  if (!data) skip('tests/fixtures-local/sample-1.pdf absent');
  const pdf = await loadPdf(data);
  assert(pdf.pageCount > 8, 'pageCount ' + pdf.pageCount);
  const c = await pdf.renderPage(8, THUMB_MAX);
  assert(Math.max(c.width, c.height) <= THUMB_MAX, `size ${c.width}x${c.height}`);
  assert(Math.max(c.width, c.height) >= THUMB_MAX - 2, 'thumbnail should use the full budget');
});

// createImageBitmap is stubbed in these tests: real image decoding runs on other threads and is
// flaky under the runner's virtual-time budget.
async function withBitmapStub(stub, fn) {
  const orig = globalThis.createImageBitmap;
  globalThis.createImageBitmap = stub;
  try { return await fn(); } finally { globalThis.createImageBitmap = orig; }
}

test('loadImageFile respects orientation option', async () => {
  let seen = null;
  const src = new OffscreenCanvas(30, 20);
  await withBitmapStub((file, opts) => { seen = opts; return Promise.resolve(src); }, async () => {
    const out = await loadImageFile(new Blob(['x']));
    assert(seen && seen.imageOrientation === 'from-image', 'opts ' + JSON.stringify(seen));
    assert(out.width === 30 && out.height === 20, 'size kept');
  });
});

test('loadImageFile rejects non-image with ImageOpenError', async () => {
  await withBitmapStub(() => Promise.reject(new DOMException('bad', 'InvalidStateError')), async () => {
    let e;
    try { await loadImageFile(new Blob(['not an image'])); } catch (x) { e = x; }
    assert(e instanceof ImageOpenError, 'expected ImageOpenError');
  });
});

test('loadImageFile caps long side at PAGE_MAX', async () => {
  const big = new OffscreenCanvas(PAGE_MAX + 800, 400);
  await withBitmapStub(() => Promise.resolve(big), async () => {
    const out = await loadImageFile(new Blob(['x']));
    assert(out.width === PAGE_MAX && out.height === Math.round(400 * PAGE_MAX / (PAGE_MAX + 800)), `size ${out.width}x${out.height}`);
  });
});

test('scorePage: chart page > text page', () => {
  const { canvas } = makeChartCanvas({ cols: 24, rows: 30, palette: P5, cells: randomCells(24, 30, 5, 4), page: { w: 600, h: 700 } });
  const chartScore = scorePage(canvas);
  assert(chartScore > 0, 'chart score ' + chartScore);
  const text = document.createElement('canvas');
  text.width = 600; text.height = 700;
  const ctx = text.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 600, 700);
  ctx.fillStyle = '#000'; ctx.font = '16px sans-serif';
  for (let i = 0; i < 30; i++) ctx.fillText('Cast on 120 stitches and join in the round, knit ' + i, 30, 30 + i * 20);
  assert(scorePage(text) === 0, 'text score ' + scorePage(text));
  assert(toImageData(text).width === 600, 'toImageData');
});

// Smooth greyscale "photo": diagonal gradient + sine knit-like texture + faint noise, on a white page.
function smoothPhotoPage(amp, period, w = 600, h = 700) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  const x0 = 60, y0 = 80, pw = 480, ph = 520;
  const img = ctx.getImageData(x0, y0, pw, ph);
  let s = 7;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const i = (y * pw + x) * 4;
      const v = 60 + 130 * ((x / pw + y / ph) / 2)
        + amp * Math.sin(2 * Math.PI * x / period) * Math.sin(2 * Math.PI * y / (period * 0.75))
        + (rnd() - 0.5) * amp * 0.6;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.max(0, Math.min(255, v));
    }
  }
  ctx.putImageData(img, x0, y0);
  return c;
}

test('scorePage: smooth greyscale photo-like region scores 0, chart scores > 0', () => {
  const { canvas } = makeChartCanvas({ cols: 24, rows: 30, cell: 14, palette: P5, cells: randomCells(24, 30, 5, 7), page: { w: 600, h: 700 } });
  assert(scorePage(canvas) > 0, 'clean chart');
  let gridLike = 0;
  for (const amp of [10, 25]) {
    for (const period of [6, 10, 14]) {
      const photo = smoothPhotoPage(amp, period);
      const img = toImageData(photo);
      const rect = suggestChartRect(img);
      const g = rect && detectGrid(img, rect);
      if (g && g.cols >= 5 && g.rows >= 5) gridLike++;
      assert(scorePage(photo) === 0, `amp ${amp} period ${period} score ${scorePage(photo)}`);
    }
  }
  assert(gridLike >= 3, `only ${gridLike}/6 photos looked grid-like to detectGrid: test would be vacuous`);
});

async function renderAll(name) {
  const data = await fetchLocal(name);
  if (!data) return null;
  const pdf = await loadPdf(data);
  const scores = [];
  for (let i = 0; i < pdf.pageCount; i++) scores.push(scorePage(await pdf.renderPage(i, SCORE_MAX)));
  return scores;
}

test('scorePage on real sample-1.pdf: chart page wins, cover scores 0', async () => {
  const scores = await renderAll('sample-1.pdf');
  if (!scores) skip('tests/fixtures-local/sample-1.pdf absent');
  const best = scores.indexOf(Math.max(...scores));
  assert(best === 8 || best === 9, `top page index ${best}, scores ${JSON.stringify(scores)}`);
  assert(scores[0] === 0 || scores[0] < scores[best], 'cover ' + scores[0]);
});

test('scorePage on real sample-2.pdf: chart page 4 scores > 0', async () => {
  const scores = await renderAll('sample-2.pdf');
  if (!scores) skip('tests/fixtures-local/sample-2.pdf absent');
  assert(scores[3] > 0, `page 4 score ${scores[3]}`);
});

test('scorePage on greyscale-converted sample-1 cover scores 0', async () => {
  const data = await fetchLocal('sample-1.pdf');
  if (!data) skip('tests/fixtures-local/sample-1.pdf absent');
  const pdf = await loadPdf(data);
  const cover = await pdf.renderPage(0, SCORE_MAX);
  const ctx = cover.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, cover.width, cover.height);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  assert(scorePage(cover) === 0, 'grey cover ' + scorePage(cover));
  assert(scorePage(await pdf.renderPage(8, SCORE_MAX)) > 0, 'chart page');
});

const MINI_PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
  + '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]>>endobj\ntrailer<</Root 1 0 R/Size 4>>\n%%EOF';

test('loadPdf result has destroy; renderPage after destroy rejects cleanly', async () => {
  const pdf = await loadPdf(new TextEncoder().encode(MINI_PDF).buffer);
  assert(typeof pdf.destroy === 'function', 'destroy missing');
  const c = await pdf.renderPage(0, 50);
  assert(c.width > 0, 'renders before destroy');
  await pdf.destroy();
  let e;
  try { await pdf.renderPage(0, 50); } catch (x) { e = x; }
  assert(e instanceof PdfOpenError, 'expected PdfOpenError after destroy, got ' + e);
});

// A fake pdf whose pages are drawn by `page(side)`; records the render sizes asked for.
function fakePdf(page) {
  const sides = [];
  return { sides, async renderPage(i, side) { sides.push(side); return page(side); } };
}
const textPage = () => {
  const c = document.createElement('canvas'); c.width = 600; c.height = 700;
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 600, 700);
  ctx.fillStyle = '#000'; ctx.font = '16px sans-serif';
  for (let i = 0; i < 30; i++) ctx.fillText('Cast on 120 stitches and join in the round ' + i, 30, 30 + i * 20);
  return c;
};

test('scorePdfPage: a chart is scored once at SCORE_MAX; no grid at all is not retried', async () => {
  const chart = fakePdf(() => makeChartCanvas({ cols: 24, rows: 30, palette: P5, cells: randomCells(24, 30, 5, 4), page: { w: 600, h: 700 } }).canvas);
  assert(await scorePdfPage(chart, 0) > 0, 'chart');
  assertEqual(chart.sides, [SCORE_MAX]);
  const text = fakePdf(textPage);
  assertEqual(await scorePdfPage(text, 0), 0);
  assertEqual(text.sides, [SCORE_MAX], 'text page: no grid, no second render');
});

test('scorePdfPage: a grid that failed the chart test is scored again at PAGE_MAX', async () => {
  // grid-like photo at SCORE_MAX (score 0, gridLike), a real chart when rendered bigger
  const photo = [6, 10, 14].map(p => smoothPhotoPage(25, p)).find(c => scorePageInfo(c).gridLike);
  assert(photo, 'need a grid-like photo');
  assertEqual(scorePageInfo(photo).score, 0);
  const chart = makeChartCanvas({ cols: 24, rows: 30, palette: P5, cells: randomCells(24, 30, 5, 4), page: { w: 600, h: 700 } }).canvas;
  const pdf = fakePdf(side => (side === SCORE_MAX ? photo : chart));
  assert(await scorePdfPage(pdf, 0) > 0, 'found on the second look');
  assertEqual(pdf.sides, [SCORE_MAX, PAGE_MAX]);
  const still = fakePdf(() => smoothPhotoPage(25, 10));
  await scorePdfPage(still, 0);
  assert(still.sides.length <= 2, 'at most one retry');
});

test('scorePdfPage on real sample-2.pdf: small chart page 18 is found, no other page changes', async () => {
  const data = await fetchLocal('sample-2.pdf');
  if (!data) skip('tests/fixtures-local/sample-2.pdf absent');
  const pdf = await loadPdf(data);
  const before = [], after = [];
  for (let i = 0; i < pdf.pageCount; i++) {
    before.push(scorePage(await pdf.renderPage(i, SCORE_MAX)) > 0);
    after.push(await scorePdfPage(pdf, i) > 0);
  }
  pdf.destroy();
  assert(!before[17] && after[17], 'page 18');
  assertEqual(after.map((v, i) => (i === 17 ? before[17] : v)), before, 'only page 18 changed');
});

test('scorePdfPage on real sample-1.pdf: same pages as before', async () => {
  const data = await fetchLocal('sample-1.pdf');
  if (!data) skip('tests/fixtures-local/sample-1.pdf absent');
  const pdf = await loadPdf(data);
  for (let i = 0; i < pdf.pageCount; i++) {
    const a = scorePage(await pdf.renderPage(i, SCORE_MAX)) > 0, b = await scorePdfPage(pdf, i) > 0;
    assertEqual(b, a, `page ${i + 1}`);
  }
  pdf.destroy();
});
