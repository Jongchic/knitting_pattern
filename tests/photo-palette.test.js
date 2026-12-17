import { test, assert, assertEqual } from './harness.js';
import { extractPhotoPalette, PALETTE_MAX } from '../src/core/photo-palette.js';
import { hexToRgb, rgbToLab, deltaE } from '../src/core/color.js';

// W x H image; paint(x, y) -> [r, g, b].
function img(W, H, paint) {
  const im = new ImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = paint(x, y), o = (y * W + x) * 4;
    im.data[o] = r; im.data[o + 1] = g; im.data[o + 2] = b; im.data[o + 3] = 255;
  }
  return im;
}
const full = im => ({ x: 0, y: 0, w: im.width, h: im.height });
const near = (hexes, rgb, tol) => hexes.some(h => deltaE(hexToRgb(h), rgb) < tol);
const lightToDark = hexes => hexes.every((h, i) => i === 0 || rgbToLab(hexToRgb(hexes[i - 1]))[0] >= rgbToLab(hexToRgb(h))[0]);
// deterministic noise in [-a, a]
const noise = (x, y, a) => ((x * 7919 + y * 104729) % (2 * a + 1)) - a;

const CREAM = [240, 224, 208], BLUE = [64, 96, 160], DARK = [32, 32, 32], RED = [200, 30, 40];
const blocks3 = (x) => (x < 50 ? CREAM : x < 80 ? BLUE : DARK); // 50 / 30 / 20 %

test('photo-palette: 3 blocks -> 3 colours light to dark', () => {
  const im = img(100, 20, blocks3);
  const out = extractPhotoPalette(im, full(im), 3);
  assertEqual(out.length, 3);
  for (const c of [CREAM, BLUE, DARK]) assert(near(out, c, 3), 'missing ' + c);
  assert(lightToDark(out), 'sorted light to dark: ' + out);
});

test('photo-palette: rect limits the area', () => {
  const im = img(100, 20, x => (x >= 80 ? RED : blocks3(x * 0.8)));
  const out = extractPhotoPalette(im, { x: 0, y: 0, w: 80, h: 20 }, 4);
  assert(out.every(h => deltaE(hexToRgb(h), RED) > 20), 'red is outside the rect: ' + out);
});

test('photo-palette: fewer distinct colours than k', () => {
  const im = img(40, 10, x => (x < 20 ? CREAM : BLUE));
  const out = extractPhotoPalette(im, full(im), 5);
  assertEqual(out.length, 2);
  assertEqual(new Set(out).size, 2);
});

test('photo-palette: single colour and 1x1 rect', () => {
  const im = img(10, 10, () => BLUE);
  assertEqual(extractPhotoPalette(im, full(im), 4).length, 1);
  assertEqual(extractPhotoPalette(im, { x: 3, y: 3, w: 1, h: 1 }, 4).length, 1);
});

test('photo-palette: k is clamped to PALETTE_MAX and rect to the image', () => {
  const im = img(60, 60, (x, y) => [x * 4, y * 4, (x * y) % 256]);
  const out = extractPhotoPalette(im, { x: -10, y: -10, w: 500, h: 500 }, 99);
  assert(out.length > 0 && out.length <= PALETTE_MAX, 'length ' + out.length);
  assert(out.every(h => /^#[0-9a-f]{6}$/.test(h)), 'hex');
});

test('photo-palette: noise tolerant and deterministic', () => {
  const im = img(100, 20, (x, y) => blocks3(x).map((v, i) => Math.max(0, Math.min(255, v + noise(x + i, y, 6)))));
  const a = extractPhotoPalette(im, full(im), 3), b = extractPhotoPalette(im, full(im), 3);
  assertEqual(a, b);
  assertEqual(a.length, 3);
  for (const c of [CREAM, BLUE, DARK]) assert(near(a, c, 6), 'missing ' + c + ' in ' + a);
});

// A garment photo: mostly one or two shaded yarns, with a small bright accent. The accent must not drown in the
// shading of the big colours (a plain median-cut / k-means would spend its clusters on the shades).
test('photo-palette: a small accent survives shaded main colours', () => {
  const W = 200, H = 100;
  const im = img(W, H, (x, y) => {
    if (x >= 194) return RED; // 3%
    const t = y / H; // shading from light to dark
    const base = x < 97 ? [235, 220, 200] : [150, 120, 90];
    return base.map(v => Math.round(v * (1 - 0.35 * t)));
  });
  const out = extractPhotoPalette(im, full(im), 3);
  assert(near(out, RED, 8), 'accent red missing: ' + out);
});

// Many flat colours but a small k: every picked colour must be one that is in the photo, not the mean of two
// (a blue+pink mix gave a purple that was nowhere in the picture).
test('photo-palette: picked colours exist in the photo, never a blend', () => {
  const C = [[250, 248, 244], [240, 230, 210], [200, 50, 50], [40, 60, 140], [120, 150, 90], [230, 120, 160], [60, 60, 60]];
  const share = [30, 20, 12, 12, 14, 7, 5]; // percent of columns
  const edges = []; let acc = 0; for (const s of share) edges.push((acc += s));
  const im = img(100, 20, x => C[edges.findIndex(e => x < e)]);
  for (const k of [2, 3, 4]) {
    const out = extractPhotoPalette(im, full(im), k);
    assertEqual(out.length, k);
    for (const h of out) assert(C.some(c => deltaE(hexToRgb(h), c) < 3), `k=${k}: ${h} is not a photo colour (${out})`);
  }
});
