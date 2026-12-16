import { test, assert, assertEqual, assertClose } from './harness.js';
import { hexToRgb, rgbToHex, rgbToLab, deltaE, medianColor, shade } from '../src/core/color.js';

test('hex roundtrip', () => assertEqual(rgbToHex(hexToRgb('#4a4e78')), '#4a4e78'));
test('hexToRgb values', () => assertEqual(hexToRgb('#4a4e78'), [74, 78, 120]));
test('lab of white', () => {
  const [L, a, b] = rgbToLab([255, 255, 255]);
  assertClose(L, 100, 0.5); assertClose(a, 0, 0.5); assertClose(b, 0, 0.5);
});
test('lab of black', () => assertClose(rgbToLab([0, 0, 0])[0], 0, 0.5));
test('deltaE black-white ~100', () => assertClose(deltaE([0, 0, 0], [255, 255, 255]), 100, 0.5));
test('deltaE identical is 0', () => assertClose(deltaE([10, 20, 30], [10, 20, 30]), 0, 1e-9));
test('median ignores outliers', () => {
  const data = new Uint8ClampedArray(4 * 4 * 4);
  for (let i = 0; i < 16; i++) {
    const c = i === 5 ? [255, 0, 0] : [10, 20, 30];
    data.set([...c, 255], i * 4);
  }
  assertEqual(medianColor(data, 4, { x: 0, y: 0, w: 4, h: 4 }), [10, 20, 30]);
});
test('median respects rect and uses lower-middle for even counts', () => {
  const data = new Uint8ClampedArray(4 * 2 * 4); // 4 wide, 2 tall
  const px = [[0,0,0],[10,10,10],[20,20,20],[30,30,30],[99,99,99],[40,40,40],[50,50,50],[99,99,99]];
  px.forEach((c, i) => data.set([...c, 255], i * 4));
  // rect x=1..2, y=0..1 -> 10,20,40,50 -> lower-middle = 20
  assertEqual(medianColor(data, 4, { x: 1, y: 0, w: 2, h: 2 }), [20, 20, 20]);
});
test('shade', () => assertEqual(shade('#c8c8c8', 0.5), '#646464'));
test('shade clamps', () => assertEqual(shade('#c8c8c8', 2), '#ffffff'));
