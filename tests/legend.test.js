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
