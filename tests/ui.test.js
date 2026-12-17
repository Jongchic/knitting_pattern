import { test, assert, assertEqual } from './harness.js';
import { orderPages, createDebouncer, baseName, isPdfFile } from '../src/ui/util.js';

test('orderPages puts chart pages first by score, rest in page order', () => {
  assertEqual(orderPages([0, 50, 0, 200, 50]), [3, 1, 4, 0, 2]);
});
test('orderPages treats unscored pages as no chart', () => {
  assertEqual(orderPages([undefined, 10, undefined]), [1, 0, 2]);
  assertEqual(orderPages([]), []);
});

function fakeTimers() {
  let t = null, id = 0;
  return {
    setTimeout: fn => { t = { fn, id: ++id }; return t.id; },
    clearTimeout: h => { if (t && t.id === h) t = null; },
    fire: () => { const x = t; t = null; x?.fn(); },
    get armed() { return t !== null; },
  };
}
test('debouncer coalesces calls into one run', () => {
  const ft = fakeTimers(); let n = 0;
  const d = createDebouncer(() => n++, 500, ft);
  d.call(); d.call(); d.call();
  assertEqual(n, 0);
  assert(d.pending, 'pending');
  ft.fire();
  assertEqual(n, 1);
  assert(!d.pending, 'not pending after run');
});
test('debouncer flush runs pending work once and cancels timer', () => {
  const ft = fakeTimers(); let n = 0;
  const d = createDebouncer(() => n++, 500, ft);
  assertEqual(d.flush(), false);
  d.call();
  assertEqual(d.flush(), true);
  assertEqual(n, 1);
  assert(!ft.armed, 'timer cleared');
  assertEqual(d.flush(), false);
  assertEqual(n, 1);
});
test('baseName and isPdfFile', () => {
  assertEqual(baseName('sample-1.pdf'), 'sample-1');
  assertEqual(baseName(''), '이름 없는 도안');
  assert(isPdfFile({ type: '', name: 'A.PDF' }), 'ext');
  assert(isPdfFile({ type: 'application/pdf', name: 'x' }), 'mime');
  assert(!isPdfFile({ type: 'text/plain', name: 'a.txt' }), 'txt');
});

test('debouncer works with the default (real) timers', async () => {
  let n = 0;
  const d = createDebouncer(() => n++, 10);
  d.call(); d.call();
  await new Promise(r => setTimeout(r, 60));
  assertEqual(n, 1);
  d.call();
  assertEqual(d.flush(), true);
  assertEqual(n, 2);
});
