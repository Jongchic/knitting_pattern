// Minimal test harness: test(), assert(), assertEqual(), assertClose().
const registry = [];

export function test(name, fn) {
  registry.push({ name, fn });
}

class SkipError extends Error {}
export function skip(msg) {
  throw new SkipError(msg || 'skipped');
}

export function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}

export function assertEqual(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg ? msg + ': ' : ''}expected ${e}, got ${a}`);
}

export function assertClose(a, b, tol, msg) {
  if (!(Math.abs(a - b) <= tol)) {
    throw new Error(`${msg ? msg + ': ' : ''}expected ${a} within ${tol} of ${b}`);
  }
}

// Runs registered tests sequentially (awaiting async ones). Returns {passed, failed, failures}.
export async function runAll(filter = '') {
  let passed = 0;
  let skipped = 0;
  const failures = [];
  for (const t of registry) {
    if (filter && !t.name.includes(filter)) continue;
    try {
      await t.fn();
      passed++;
    } catch (err) {
      if (err instanceof SkipError) { skipped++; continue; }
      failures.push({ name: t.name, message: (err && err.message) || String(err) });
    }
  }
  return { passed, failed: failures.length, skipped, failures };
}
