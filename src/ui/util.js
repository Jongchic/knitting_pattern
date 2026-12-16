// Pure helpers for the UI shell (unit-tested).

// Page indexes for display: pages with a chart score first (highest score first), the rest in
// page order. Ties keep page order. scores[i] is undefined until page i has been scored.
export function orderPages(scores) {
  const idx = scores.map((_, i) => i);
  const has = i => (scores[i] ?? 0) > 0;
  return idx.sort((a, b) => {
    const ha = has(a), hb = has(b);
    if (ha !== hb) return ha ? -1 : 1;
    if (ha && scores[a] !== scores[b]) return scores[b] - scores[a];
    return a - b;
  });
}

// Trailing debounce with flush. `timers` is injectable for tests.
export function createDebouncer(fn, ms, timers = { setTimeout: (f, m) => setTimeout(f, m), clearTimeout: h => clearTimeout(h) }) {
  let handle = null;
  const run = () => { handle = null; fn(); };
  return {
    call() {
      if (handle !== null) timers.clearTimeout(handle);
      handle = timers.setTimeout(run, ms);
    },
    flush() {
      if (handle === null) return false;
      timers.clearTimeout(handle);
      run();
      return true;
    },
    get pending() { return handle !== null; },
  };
}

export function baseName(filename) {
  return String(filename || '').replace(/\.[^.]*$/, '').trim() || '이름 없는 도안';
}

export function isPdfFile(file) {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
}
