// Color utilities. RGB = [r, g, b] (0-255 integers), Rect = { x, y, w, h }.

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

export function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

// sRGB (D65) -> CIELAB
export function rgbToLab([r, g, b]) {
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const Y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const Z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

// CIE76: Euclidean distance in Lab
export function deltaE(c1, c2) {
  const a = rgbToLab(c1), b = rgbToLab(c2);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// Per-channel median over rect of RGBA data (alpha ignored).
// Even counts use the lower-middle element so results are values present in the data.
export function medianColor(data, width, rect) {
  const { x, y, w, h } = rect;
  const n = w * h;
  const ch = [new Uint8Array(n), new Uint8Array(n), new Uint8Array(n)];
  let k = 0;
  for (let j = y; j < y + h; j++) {
    for (let i = x; i < x + w; i++) {
      const p = (j * width + i) * 4;
      ch[0][k] = data[p]; ch[1][k] = data[p + 1]; ch[2][k] = data[p + 2];
      k++;
    }
  }
  const mid = Math.floor((n - 1) / 2);
  return ch.map((a) => a.sort()[mid]);
}

export function shade(hex, factor) {
  const rgb = hexToRgb(hex).map((v) => Math.min(255, Math.max(0, Math.round(v * factor))));
  return rgbToHex(rgb);
}
