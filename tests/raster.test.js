import { test, assert, skip } from './harness.js';
import { loadPdf, loadImageFile, scorePage, toImageData, PdfOpenError, ImageOpenError, THUMB_MAX, PAGE_MAX } from '../src/core/raster.js';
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

test('renders thumbnails at <=240px', async () => {
  const data = await fetchLocal('dorthea.pdf');
  if (!data) skip('tests/fixtures-local/dorthea.pdf absent');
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
