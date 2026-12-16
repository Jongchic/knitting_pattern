// Even out lighting: estimate the paper (background) brightness per channel and divide it out,
// which also white-balances because paper is mapped to white.
// Background = morphological closing (max filter, then min filter, same window) of the 1/16 image, then a
// 5x5 box blur. The window is a fraction of the image so a dense chart (no white inside) still sees the
// paper margin; the min step cancels the brightness bias a plain max filter has on a light gradient.
const BLOCK = 16, BLUR_R = 2, WINDOW_FRAC = 0.5, MIN_R = 3;

// separable running max / min / mean over a (2r+1) window, edges clamped
function filter1d(src, w, h, r, horizontal, mode) {
  const out = new Float32Array(w * h);
  const n = horizontal ? w : h, lines = horizontal ? h : w;
  for (let l = 0; l < lines; l++) {
    for (let i = 0; i < n; i++) {
      let acc = mode === 'max' ? -Infinity : mode === 'min' ? Infinity : 0;
      for (let d = -r; d <= r; d++) {
        const j = Math.min(n - 1, Math.max(0, i + d));
        const v = horizontal ? src[l * w + j] : src[j * w + l];
        if (mode === 'max') { if (v > acc) acc = v; } else if (mode === 'min') { if (v < acc) acc = v; } else acc += v;
      }
      const idx = horizontal ? l * w + i : i * w + l;
      out[idx] = mode === 'mean' ? acc / (2 * r + 1) : acc;
    }
  }
  return out;
}

// Pad R cells on both ends of every line by point-reflecting about the edge value (linear extrapolation of the
// local trend), clamped to the range of the line's first/last R+1 cells. Lets the closing below stay bias-free
// at the borders of a light gradient (a clamped border would pull the edge toward the brighter interior).
function pad(src, w, h, R, horizontal) {
  const n = horizontal ? w : h, lines = horizontal ? h : w;
  const nw = horizontal ? w + 2 * R : w, nh = horizontal ? h : h + 2 * R;
  const out = new Float32Array(nw * nh);
  const get = (l, i) => (horizontal ? src[l * w + i] : src[i * w + l]);
  const put = (l, i, v) => { out[horizontal ? l * nw + i + R : (i + R) * nw + l] = v; };
  for (let l = 0; l < lines; l++) {
    for (let i = 0; i < n; i++) put(l, i, get(l, i));
    for (const [edge, dir] of [[0, 1], [n - 1, -1]]) {
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k <= R; k++) {
        const v = get(l, Math.min(n - 1, Math.max(0, edge + dir * k)));
        if (v < lo) lo = v; if (v > hi) hi = v;
      }
      const e = get(l, edge);
      for (let k = 1; k <= R; k++) {
        const inner = get(l, Math.min(n - 1, Math.max(0, edge + dir * k)));
        put(l, edge - dir * k, Math.min(hi, Math.max(lo, 2 * e - inner)));
      }
    }
  }
  return out;
}

function crop(src, w, h, R) {
  const out = new Float32Array((w - 2 * R) * (h - 2 * R));
  for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) out[(y - R) * (w - 2 * R) + x - R] = src[y * w + x];
  return out;
}

export function normalizeLighting(img) {
  const { width: W, height: H, data } = img;
  const sw = Math.ceil(W / BLOCK), sh = Math.ceil(H / BLOCK);
  const R = Math.max(MIN_R, Math.round(Math.min(sw, sh) * WINDOW_FRAC));
  const bg = [];
  for (let k = 0; k < 3; k++) {
    let s = new Float32Array(sw * sh);
    for (let gy = 0; gy < sh; gy++) {
      for (let gx = 0; gx < sw; gx++) {
        let sum = 0, n = 0;
        for (let y = gy * BLOCK; y < Math.min(H, gy * BLOCK + BLOCK); y++) {
          for (let x = gx * BLOCK; x < Math.min(W, gx * BLOCK + BLOCK); x++) { sum += data[(y * W + x) * 4 + k]; n++; }
        }
        s[gy * sw + gx] = sum / n;
      }
    }
    const pw = sw + 2 * R, ph = sh + 2 * R;
    s = pad(pad(s, sw, sh, R, true), pw, sh, R, false);
    s = filter1d(filter1d(s, pw, ph, R, true, 'max'), pw, ph, R, false, 'max');
    s = filter1d(filter1d(s, pw, ph, R, true, 'min'), pw, ph, R, false, 'min');
    s = crop(s, pw, ph, R);
    s = filter1d(filter1d(s, sw, sh, BLUR_R, true, 'mean'), sw, sh, BLUR_R, false, 'mean');
    bg.push(s);
  }
  const out = new ImageData(W, H);
  const o = out.data;
  for (let y = 0; y < H; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) / BLOCK - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ay = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) / BLOCK - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), ax = fx - x0;
      const p = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) {
        const s = bg[k];
        const B = (s[y0 * sw + x0] * (1 - ax) + s[y0 * sw + x1] * ax) * (1 - ay)
          + (s[y1 * sw + x0] * (1 - ax) + s[y1 * sw + x1] * ax) * ay;
        o[p + k] = Math.max(0, Math.min(255, Math.round((data[p + k] / Math.max(1, B)) * 255)));
      }
      o[p + 3] = 255;
    }
  }
  return out;
}
