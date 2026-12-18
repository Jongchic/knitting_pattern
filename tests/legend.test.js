import { test, assert, assertEqual } from './harness.js';
import { deltaE } from '../src/core/color.js';
import { extractLegendSwatches } from '../src/core/legend.js';

function draw(w, h, fn, bg = '#ffffff') {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  fn(g);
  return g.getImageData(0, 0, w, h);
}
const fills = ['#4a4e78', '#c8c8c8', '#101010', '#808080'];

function legend(g) {
  g.font = '14px sans-serif'; g.textBaseline = 'middle';
  fills.forEach((f, i) => {
    g.fillStyle = f; g.fillRect(10, 10 + i * 30, 20, 20);
    g.fillStyle = '#000'; g.fillText('Color ' + 'ABCD'[i], 40, 20 + i * 30);
  });
  // outlined white swatch
  g.strokeStyle = '#222'; g.lineWidth = 1; g.strokeRect(10.5, 130.5, 19, 19);
  g.fillStyle = '#000'; g.fillText('Color E', 40, 140);
  // red-outlined white square ("pattern repeat")
  g.strokeStyle = '#e02020'; g.lineWidth = 2; g.strokeRect(11, 161, 18, 18);
  g.fillStyle = '#000'; g.fillText('Pattern repeat', 40, 170);
}

test('5 swatches incl. outlined white, text ignored', () => {
  const img = draw(200, 190, legend);
  const s = extractLegendSwatches(img, { x: 0, y: 0, w: 200, h: 190 });
  assertEqual(s.length, 5);
  assert(deltaE(s[0], [0x4a, 0x4e, 0x78]) < 3, 'first is navy');
  assert(deltaE(s[2], [0x10, 0x10, 0x10]) < 3, 'third is black');
  assert(deltaE(s[4], [255, 255, 255]) < 5, 'last is white');
});

test('order is top-to-bottom then left-to-right', () => {
  const img = draw(120, 80, (g) => {
    g.fillStyle = '#ff0000'; g.fillRect(60, 10, 20, 20);
    g.fillStyle = '#00aa00'; g.fillRect(10, 10, 20, 20);
    g.fillStyle = '#0000ff'; g.fillRect(10, 50, 20, 20);
  });
  const s = extractLegendSwatches(img, { x: 0, y: 0, w: 120, h: 80 });
  assertEqual(s.length, 3);
  assert(s[0][1] > 100 && s[1][0] > 200 && s[2][2] > 200, JSON.stringify(s));
});

test('non-white paper color is respected', () => {
  const img = draw(100, 50, (g) => {
    g.fillStyle = '#204080'; g.fillRect(10, 10, 20, 20);
    g.fillStyle = '#ffffff'; g.fillRect(50, 10, 20, 20);
  }, '#f0e0c0');
  const s = extractLegendSwatches(img, { x: 0, y: 0, w: 100, h: 50 });
  assertEqual(s.length, 2);
});

test('text-only and empty regions give no swatches', () => {
  const img = draw(200, 60, (g) => { g.font = '16px sans-serif'; g.fillStyle = '#000'; g.fillText('Color A  Color B  DOB', 5, 30); });
  assertEqual(extractLegendSwatches(img, { x: 0, y: 0, w: 200, h: 60 }).length, 0);
  assertEqual(extractLegendSwatches(draw(50, 50, () => {}), { x: 0, y: 0, w: 50, h: 50 }).length, 0);
});

test('near-identical swatches merge; rect limits the search', () => {
  const img = draw(100, 100, (g) => {
    g.fillStyle = '#808080'; g.fillRect(10, 10, 15, 15);
    g.fillStyle = '#818181'; g.fillRect(40, 10, 15, 15);
    g.fillStyle = '#ff0000'; g.fillRect(10, 70, 15, 15);
  });
  assertEqual(extractLegendSwatches(img, { x: 0, y: 0, w: 100, h: 50 }).length, 1);
});

test('thin lines and tiny specks are not swatches', () => {
  const img = draw(100, 60, (g) => {
    g.fillStyle = '#000'; g.fillRect(10, 10, 60, 2); g.fillRect(10, 30, 3, 3);
  });
  assertEqual(extractLegendSwatches(img, { x: 0, y: 0, w: 100, h: 60 }).length, 0);
});

// A QR code (three 7x7 finder patterns + scattered modules) next to the legend is not a swatch: its finder rings
// and module blocks are solid black squares to the chip test. Synthetic, `m` px per module.
function qr(g, ox, oy, m = 4) {
  const N = 25;
  g.fillStyle = '#000';
  const finder = (fx, fy) => {
    g.fillRect(ox + fx * m, oy + fy * m, 7 * m, 7 * m);
    g.fillStyle = '#fff'; g.fillRect(ox + (fx + 1) * m, oy + (fy + 1) * m, 5 * m, 5 * m);
    g.fillStyle = '#000'; g.fillRect(ox + (fx + 2) * m, oy + (fy + 2) * m, 3 * m, 3 * m);
  };
  finder(0, 0); finder(N - 7, 0); finder(0, N - 7);
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const inFinder = (x < 8 && y < 8) || (x >= N - 8 && y < 8) || (x < 8 && y >= N - 8);
    if (!inFinder && rnd() < 0.5) g.fillRect(ox + x * m, oy + y * m, m, m);
  }
  // 2x2 module blocks: squares of the chip size test
  g.fillRect(ox + 10 * m, oy + 18 * m, 2 * m, 2 * m); g.fillRect(ox + 18 * m, oy + 12 * m, 3 * m, 3 * m);
}
const isBlack = c => c.every(v => v < 40);

test('a QR code beside the legend adds no black swatch', () => {
  const img = draw(320, 190, g => { fills.slice(0, 2).forEach((f, i) => { g.fillStyle = f; g.fillRect(10, 10 + i * 30, 20, 20); }); qr(g, 180, 20); });
  const s = extractLegendSwatches(img, { x: 0, y: 0, w: 320, h: 190 });
  assertEqual(s.length, 2, `got ${JSON.stringify(s)}`);
  assert(!s.some(isBlack), 'no black from the QR');
});

test('a real black swatch is kept next to a QR code, at other module sizes too', () => {
  for (const m of [3, 4, 6]) {
    const img = draw(360, 220, g => {
      g.fillStyle = '#101010'; g.fillRect(10, 10, 20, 20);
      g.fillStyle = '#4a4e78'; g.fillRect(10, 40, 20, 20);
      qr(g, 170, 10, m);
    });
    const s = extractLegendSwatches(img, { x: 0, y: 0, w: 360, h: 220 });
    assertEqual(s.length, 2, `m=${m}: ${JSON.stringify(s)}`);
    assert(isBlack(s[0]), `m=${m}: black chip kept`);
  }
});

test('a lone outlined chip with a dark centre is still a swatch (not a QR finder)', () => {
  // one ring + centre alone is not a QR: needs at least two finder patterns
  const img = draw(80, 80, g => {
    g.fillStyle = '#101010'; g.fillRect(10, 10, 28, 28);
    g.fillStyle = '#fff'; g.fillRect(14, 14, 20, 20);
    g.fillStyle = '#101010'; g.fillRect(18, 18, 12, 12);
  });
  const s = extractLegendSwatches(img, { x: 0, y: 0, w: 80, h: 80 });
  assert(s.length >= 1 && isBlack(s[0]), 'kept');
});

test('two QR codes far apart do not swallow the legend between them', () => {
  const img = draw(700, 160, g => {
    qr(g, 10, 10); qr(g, 580, 10);
    g.fillStyle = '#4a4e78'; g.fillRect(330, 40, 20, 20); g.fillStyle = '#101010'; g.fillRect(330, 80, 20, 20);
  });
  const s = extractLegendSwatches(img, { x: 0, y: 0, w: 700, h: 160 });
  assertEqual(s.length, 2, JSON.stringify(s));
});
