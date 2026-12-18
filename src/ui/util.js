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

// Notes whether the user tapped or scrolled any of `targets` ([target, eventType] pairs) until stop().
// The open step uses it to leave the page list alone once the user is using it.
export function watchTouch(targets) {
  let touched = false;
  const on = () => { touched = true; };
  for (const [t, type] of targets) t.addEventListener(type, on, { passive: true });
  return {
    get touched() { return touched; },
    stop() { for (const [t, type] of targets) t.removeEventListener(type, on); },
  };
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

// Tiny DOM builders shared by the legend and color steps.
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
}
export function button(text, cls, onClick) {
  const b = el('button', { type: 'button', className: ('btn ' + (cls || '')).trim(), textContent: text });
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
