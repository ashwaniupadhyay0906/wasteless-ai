// v1.05: logo processing in the browser, used when the Python AI service is not running.
// Removes a plain background (flood fill from the edges), trims, and makes every icon size plus favicon.ico.
// Output matches the AI service response so the server can store it the same way.

const SIZES = [16, 32, 48, 180, 192, 512];

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This image could not be read')); };
    img.src = url;
  });
}

const b64 = (canvas) => canvas.toDataURL('image/png').split(',')[1];
const b64ToBytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function bytesToB64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }

function removeBackground(px, w, h, tolerance) {
  // border pixels
  const border = [];
  for (let x = 0; x < w; x++) { border.push(x, (h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { border.push(y * w, y * w + w - 1); }
  let transparent = 0;
  for (const i of border) if (px[i * 4 + 3] < 32) transparent++;
  if (transparent / border.length > 0.5) return { removed: false, reason: 'already_transparent', hadTransparency: true };
  // most common border colour (quantised)
  const counts = new Map();
  for (const i of border) { const k = (px[i * 4] >> 4) << 8 | (px[i * 4 + 1] >> 4) << 4 | (px[i * 4 + 2] >> 4); counts.set(k, (counts.get(k) || 0) + 1); }
  let best = 0, bestN = 0; for (const [k, n] of counts) if (n > bestN) { best = k; bestN = n; }
  let r = 0, g = 0, b = 0, n = 0;
  for (const i of border) { const k = (px[i * 4] >> 4) << 8 | (px[i * 4 + 1] >> 4) << 4 | (px[i * 4 + 2] >> 4); if (k === best) { r += px[i * 4]; g += px[i * 4 + 1]; b += px[i * 4 + 2]; n++; } }
  r /= n; g /= n; b /= n;
  const dist = (i) => Math.hypot(px[i * 4] - r, px[i * 4 + 1] - g, px[i * 4 + 2] - b);
  let near = 0; for (const i of border) if (dist(i) <= tolerance) near++;
  if (near / border.length < 0.5) return { removed: false, reason: 'no_surrounding_background' };
  // flood fill from every matching border pixel
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (const i of border) if (!seen[i] && dist(i) <= tolerance) { seen[i] = 1; stack.push(i); }
  const soft = tolerance * 1.6;
  while (stack.length) {
    const i = stack.pop();
    px[i * 4 + 3] = 0;
    const x = i % w, y = (i / w) | 0;
    const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const j of next) {
      if (j < 0 || seen[j]) continue;
      seen[j] = 1;
      const d = dist(j);
      if (d <= tolerance) stack.push(j);
      else if (d <= soft) px[j * 4 + 3] = Math.min(px[j * 4 + 3], Math.round(255 * (d - tolerance) / (soft - tolerance)));
    }
  }
  return { removed: true, reason: 'removed' };
}

function trim(canvas) {
  const ctx = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  const px = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return canvas;
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.03);
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

function luminance(canvas) {
  const px = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let s = 0, n = 0;
  for (let i = 0; i < px.length; i += 16) if (px[i + 3] > 128) { s += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255; n++; }
  return n ? +(s / n).toFixed(3) : 0.5;
}

function square(src, size, fill = 0.92) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high';
  const k = (size * fill) / Math.max(src.width, src.height);
  const w = src.width * k, h = src.height * k;
  ctx.drawImage(src, (size - w) / 2, (size - h) / 2, w, h);
  return c;
}

// The favicon and small icons use the logo's "mark": for a wide logo (icon + name) the left square part.
function markOf(src) {
  if (src.width <= src.height * 1.4) return src;
  const c = document.createElement('canvas'); c.width = c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0, src.height, src.height, 0, 0, src.height, src.height);
  return trim(c);
}

function makeIco(pngs) {
  // ICO container holding PNG images (supported by every current browser)
  const head = 6 + 16 * pngs.length;
  const total = head + pngs.reduce((a, p) => a + p.data.length, 0);
  const out = new Uint8Array(total); const dv = new DataView(out.buffer);
  dv.setUint16(0, 0, true); dv.setUint16(2, 1, true); dv.setUint16(4, pngs.length, true);
  let off = head;
  pngs.forEach((p, i) => {
    const e = 6 + i * 16;
    out[e] = p.size >= 256 ? 0 : p.size; out[e + 1] = p.size >= 256 ? 0 : p.size;
    dv.setUint16(e + 4, 1, true); dv.setUint16(e + 6, 32, true);
    dv.setUint32(e + 8, p.data.length, true); dv.setUint32(e + 12, off, true);
    out.set(p.data, off); off += p.data.length;
  });
  return out;
}

export async function processLogo(file, { removeBg = true, tolerance = 38, variant = 'main' } = {}) {
  const img = await loadImage(file);
  const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * scale)); c.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, c.width, c.height);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  let res = { removed: false, reason: 'disabled' };
  if (removeBg) { res = removeBackground(data.data, c.width, c.height, +tolerance); if (res.removed) ctx.putImageData(data, 0, 0); }
  const logo = trim(c);
  const out = { logo: b64(logo), background_removed: res.removed, background_reason: res.reason, had_transparency: !!res.hadTransparency, width: logo.width, height: logo.height, luminance: luminance(logo), source: 'browser' };
  if (variant === 'dark') return out;
  const mark = markOf(logo);
  out.icons = {};
  for (const s of SIZES) out.icons[s] = b64(square(s >= 180 ? logo.width > logo.height * 1.4 ? mark : logo : mark, s, s <= 32 ? 1 : 0.9));
  out.favicon_ico = bytesToB64(makeIco([16, 32, 48].map((s) => ({ size: s, data: b64ToBytes(out.icons[s]) }))));
  return out;
}
