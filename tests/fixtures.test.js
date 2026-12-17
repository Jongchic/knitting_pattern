// Ground-truth checks against the real pattern PDFs. The PDFs and truth.json are paid / derived from paid
// patterns: they live only in tests/fixtures-local/ (git-ignored). Without them every test here skips.
//
// truth.json: { "<name>": { file, page /*0-based*/, rect /*PAGE_MAX render*/, cols, rows, legendRect, legendPage,
//   cells: number[] /*legend-swatch index per cell, row-major, row 0 = top*/, checkedRows /*rows verified by eye,
//   from the top*/, gridOnly? /*no cells: only the grid count is checked*/, note? } }
import { test, assert, assertEqual, skip } from './harness.js';
import { loadPdf, PAGE_MAX, toImageData } from '../src/core/raster.js';
import { sampleCells, detectGrid } from '../src/core/grid.js';
import { extractLegendSwatches } from '../src/core/legend.js';
import { classifyCells } from '../src/core/classify.js';
import { warpPerspective, outputSizeFor, applyHomography, solveHomography } from '../src/core/warp.js';
import { normalizeLighting } from '../src/core/lighting.js';
import { rgbToHex } from '../src/core/color.js';
import { makePhoto } from './synthetic.js';

export const FIXTURE_DIR = './fixtures-local/';
// Synthetic photo of the sample-1-A page: page corners in the photo (TL, TR, BR, BL) and photo size.
export const PHOTO_CORNERS = [{ x: 190, y: 150 }, { x: 1840, y: 230 }, { x: 1760, y: 2230 }, { x: 120, y: 2120 }];
export const PHOTO_SIZE = { outW: 2000, outH: 2400 };

const urlOf = (name) => new URL(FIXTURE_DIR + name, import.meta.url).href;

let truthPromise = null;
export function loadTruth() {
  if (!truthPromise) {
    truthPromise = fetch(urlOf('truth.json')).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  }
  return truthPromise;
}

const pdfs = new Map();
function pdfFor(file) {
  if (!pdfs.has(file)) {
    pdfs.set(file, fetch(urlOf(file)).then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => (b ? loadPdf(b) : null))
      .catch(() => null));
  }
  return pdfs.get(file);
}

const pages = new Map(); // `${file}#${page}` -> ImageData at PAGE_MAX
export async function pageImage(file, page) {
  const key = file + '#' + page;
  if (!pages.has(key)) {
    pages.set(key, pdfFor(file).then(async (pdf) => (pdf ? toImageData(await pdf.renderPage(page, PAGE_MAX)) : null)));
  }
  return pages.get(key);
}

export function groupsFrom(swatches) {
  return swatches.map((s, i) => ({ id: 'g' + i, name: String.fromCharCode(65 + i), source: s, color: rgbToHex(s) }));
}

// The app's pipeline on one chart: legend swatches -> groups, sample cells, classify.
export function analyze(img, legendImg, rect, cols, rows, legendRect) {
  const swatches = extractLegendSwatches(legendImg, legendRect);
  const groups = groupsFrom(swatches);
  const { cells } = classifyCells(sampleCells(img, rect, cols, rows), groups);
  return { swatches, groups, cells };
}

// Loads entry `name`, or skips when the truth file / PDF is absent.
async function entryOrSkip(name) {
  const truth = await loadTruth();
  if (!truth) skip('tests/fixtures-local/truth.json absent');
  const e = truth[name];
  if (!e) skip(`truth.json has no "${name}"`);
  const img = await pageImage(e.file, e.page);
  if (!img) skip(`tests/fixtures-local/${e.file} absent`);
  const legendImg = e.gridOnly ? null : await pageImage(e.file, e.legendPage);
  return { e, img, legendImg };
}

export function mismatches(got, want, cols) {
  const bad = [];
  for (let i = 0; i < want.length; i++) {
    if (got[i] !== want[i]) bad.push(`r${Math.floor(i / cols)}c${i % cols}:${got[i]}!=${want[i]}`);
  }
  return bad;
}

function checkCells(name, got, e) {
  assertEqual(got.length, e.cols * e.rows, name + ' cell count');
  const bad = mismatches(got, e.cells, e.cols);
  const pct = (100 * (got.length - bad.length) / got.length).toFixed(2);
  assert(bad.length === 0, `${name}: ${pct}% match, ${bad.length} wrong: ${bad.slice(0, 12).join(' ')}`);
}

for (const name of ['sample-1-A', 'sample-1-B', 'sample-2-guide']) {
  test(`fixture ${name}: truth verified by eye for every row`, async () => {
    const truth = await loadTruth();
    if (!truth) skip('tests/fixtures-local/truth.json absent');
    const e = truth[name];
    assert(e, `truth.json has no "${name}"`);
    assertEqual(e.cells.length, e.cols * e.rows, 'cells length');
    assertEqual(e.checkedRows, e.rows, 'checkedRows');
  });

  test(`fixture ${name}: cells match ground truth`, async () => {
    const { e, img, legendImg } = await entryOrSkip(name);
    const { cells } = analyze(img, legendImg, e.rect, e.cols, e.rows, e.legendRect);
    checkCells(name, cells, e);
  });

  test(`fixture ${name}: detectGrid finds cols x rows`, async () => {
    const { e, img } = await entryOrSkip(name);
    assertEqual(detectGrid(img, e.rect), { cols: e.cols, rows: e.rows }, name);
  });
}

// Large sample-2 body chart: grid count only (13k cells; truth cells not hand-verified). Counts come from the
// page's own row/column number labels.
test('fixture sample-2-body-p9: detectGrid finds cols x rows', async () => {
  const { e, img } = await entryOrSkip('sample-2-body-p9');
  assert(e.gridOnly, 'sample-2-body-p9 is a grid-only entry');
  assertEqual(detectGrid(img, e.rect), { cols: e.cols, rows: e.rows }, 'sample-2-body-p9');
});

// Synthetic photo of the sample-1-A page -> unwarp with the true corners -> normalizeLighting -> same comparison.
// The rect and legend rect corners are mapped page -> photo -> unwarped image (bbox of the mapped corners).
export function mapRect(f, r) {
  const pts = [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }].map(f);
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function photoPipeline(pageImg) {
  const src = new OffscreenCanvas(pageImg.width, pageImg.height);
  src.getContext('2d').putImageData(pageImg, 0, 0);
  const photo = makePhoto(src, PHOTO_CORNERS, PHOTO_SIZE);
  const photoImg = photo.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, photo.width, photo.height);
  const { w, h } = outputSizeFor(PHOTO_CORNERS);
  const flat = normalizeLighting(warpPerspective(photoImg, PHOTO_CORNERS, w, h));
  const pageQuad = [{ x: 0, y: 0 }, { x: pageImg.width, y: 0 }, { x: pageImg.width, y: pageImg.height }, { x: 0, y: pageImg.height }];
  const toPhoto = solveHomography(pageQuad, PHOTO_CORNERS);
  const toFlat = solveHomography(PHOTO_CORNERS, [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]);
  const map = (r) => mapRect((p) => applyHomography(toFlat, applyHomography(toPhoto, p)), r);
  return { flat, map };
}

test('fixture sample-1-A via synthetic photo: cells match ground truth', async () => {
  const { e, img } = await entryOrSkip('sample-1-A');
  assertEqual(e.legendPage, e.page, 'legend on the chart page (one photo)');
  const { flat, map } = photoPipeline(img);
  const rect = map(e.rect);
  assertEqual(detectGrid(flat, rect), { cols: e.cols, rows: e.rows }, 'detectGrid on the unwarped photo');
  const { cells } = analyze(flat, flat, rect, e.cols, e.rows, map(e.legendRect));
  checkCells('sample-1-A photo', cells, e);
});
