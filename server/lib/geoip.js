// v1.24: where a sign-in came from (city / region / country), without any paid outside service.
// Order: 1) location headers from a trusted CDN / proxy (only when GEO_HEADERS=on, because a browser can fake them),
//        2) a local IP-to-city database file in MaxMind DB format (.mmdb) — the free "DB-IP IP to City Lite"
//           (CC BY 4.0) or MaxMind "GeoLite2 City" work. Path: GEOIP_DB, default data/geoip-city.mmdb,
//        3) private / local addresses are reported as "Local network",
//        4) otherwise nothing is guessed: the place stays empty and the screens say "Unknown".
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';

/* ---------------- a small reader for MaxMind DB (.mmdb) files ---------------- */
const MARKER = Buffer.from([0xab, 0xcd, 0xef, ...Buffer.from('MaxMind.com')]);

export class MmdbReader {
  constructor(buf) {
    this.buf = buf;
    const at = buf.lastIndexOf(MARKER);
    if (at < 0) throw new Error('Not a MaxMind DB file');
    this.meta = this.decode(at + MARKER.length, at + MARKER.length)[0];
    const { node_count: nodes, record_size: rs } = this.meta;
    if (![24, 28, 32].includes(rs)) throw new Error('Unsupported record size');
    this.nodes = nodes; this.rs = rs; this.nodeBytes = rs / 4;
    this.treeSize = this.nodeBytes * nodes;
    this.dataStart = this.treeSize + 16;
    this.v4start = 0;
    if (this.meta.ip_version === 6) { let n = 0; for (let i = 0; i < 96 && n < nodes; i++) n = this.record(n, 0); this.v4start = n; }
  }
  record(node, bit) {
    const b = this.buf; const o = node * this.nodeBytes;
    if (this.rs === 24) return bit ? b.readUIntBE(o + 3, 3) : b.readUIntBE(o, 3);
    if (this.rs === 28) return bit ? ((b[o + 3] & 0x0f) << 24) | b.readUIntBE(o + 4, 3) : (((b[o + 3] & 0xf0) << 20) | b.readUIntBE(o, 3)) >>> 0;
    return bit ? b.readUInt32BE(o + 4) : b.readUInt32BE(o);
  }
  lookup(ip) {
    let bytes;
    if (net.isIPv4(ip)) bytes = ip.split('.').map(Number);
    else if (net.isIPv6(ip)) { const m = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i); if (m) return this.lookup(m[1]); bytes = v6bytes(ip); if (this.meta.ip_version === 4) return null; }
    else return null;
    let node = bytes.length === 4 ? this.v4start : 0;
    const bits = bytes.length * 8;
    for (let i = 0; i < bits && node < this.nodes; i++) node = this.record(node, (bytes[i >> 3] >> (7 - (i & 7))) & 1);
    if (node === this.nodes || node < this.nodes) return null;
    const off = node - this.nodes - 16;
    return this.decode(this.dataStart + off, this.dataStart)[0];
  }
  // decode one value at pos; base = start of the section pointers are relative to. Returns [value, nextPos]
  decode(pos, base) {
    const b = this.buf; const ctrl = b[pos++];
    let type = ctrl >> 5;
    if (type === 1) { // pointer
      const ss = (ctrl >> 3) & 3; const vvv = ctrl & 7; let p;
      if (ss === 0) { p = (vvv << 8) | b[pos]; pos += 1; }
      else if (ss === 1) { p = 2048 + ((vvv << 16) | b.readUInt16BE(pos)); pos += 2; }
      else if (ss === 2) { p = 526336 + ((vvv << 24) | b.readUIntBE(pos, 3)); pos += 3; }
      else { p = b.readUInt32BE(pos); pos += 4; }
      return [this.decode(base + p, base)[0], pos];
    }
    if (type === 0) type = 7 + b[pos++];
    let size = ctrl & 0x1f;
    if (size === 29) size = 29 + b[pos++];
    else if (size === 30) { size = 285 + b.readUInt16BE(pos); pos += 2; }
    else if (size === 31) { size = 65821 + b.readUIntBE(pos, 3); pos += 3; }
    switch (type) {
      case 2: return [b.toString('utf8', pos, pos + size), pos + size];
      case 3: return [b.readDoubleBE(pos), pos + 8];
      case 4: return [b.subarray(pos, pos + size), pos + size];
      case 5: case 6: case 9: case 10: { let v = 0n; for (let i = 0; i < size; i++) v = (v << 8n) | BigInt(b[pos + i]); return [size <= 6 ? Number(v) : v, pos + size]; }
      case 7: { const o = {}; for (let i = 0; i < size; i++) { let k, v; [k, pos] = this.decode(pos, base); [v, pos] = this.decode(pos, base); o[k] = v; } return [o, pos]; }
      case 8: { let v = 0; for (let i = 0; i < size; i++) v = (v << 8) | b[pos + i]; if (size === 4) v |= 0; return [v, pos + size]; }
      case 11: { const a = []; for (let i = 0; i < size; i++) { let v; [v, pos] = this.decode(pos, base); a.push(v); } return [a, pos]; }
      case 14: return [size !== 0, pos];
      case 15: return [b.readFloatBE(pos), pos + 4];
      default: return [null, pos + size];
    }
  }
}
function v6bytes(ip) {
  let [head, tail] = ip.split('::'); const h = head ? head.split(':') : []; let t = tail !== undefined ? (tail ? tail.split(':') : []) : null;
  const last = (t || h).at(-1);
  const extra = last && last.includes('.') ? (t || h).pop().split('.').map(Number) : null;
  const groups = 8 - (extra ? 2 : 0);
  const all = t === null ? h : [...h, ...Array(groups - h.length - t.length).fill('0'), ...t];
  const out = []; for (const g of all) { const n = parseInt(g || '0', 16); out.push(n >> 8, n & 255); }
  if (extra) out.push(...extra);
  return out;
}

/* ---------------- the place of an address ---------------- */
let reader; let readerFile = null; let readerTried = false;
export const geoDbPath = () => process.env.GEOIP_DB || path.join(process.cwd(), 'data', 'geoip-city.mmdb');
function db() {
  const f = geoDbPath();
  if (readerTried && readerFile === f) return reader;
  readerTried = true; readerFile = f; reader = null;
  try { if (fs.existsSync(f)) reader = new MmdbReader(fs.readFileSync(f)); } catch (e) { console.error('GeoIP database could not be read:', e.message); }
  return reader;
}
export const geoStatus = () => { const r = db(); return { headers: process.env.GEO_HEADERS === 'on', database: r ? { type: r.meta.database_type, built: r.meta.build_epoch ? new Date(Number(r.meta.build_epoch) * 1000).toISOString().slice(0, 10) : null } : null }; };

const PRIVATE = [/^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^127\./, /^169\.254\./, /^::1$/, /^f[cd]/i, /^fe80:/i, /^::ffff:(10|127|192\.168)\./i, /^localhost$/];
const dec = (v) => { if (!v) return null; try { return decodeURIComponent(String(v)).slice(0, 80); } catch { return String(v).slice(0, 80); } };
const COUNTRY = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();
const countryName = (code) => { if (!code || !/^[A-Z]{2}$/i.test(code) || /^(XX|T1)$/i.test(code)) return null; try { return COUNTRY?.of(code.toUpperCase()) || code.toUpperCase(); } catch { return code.toUpperCase(); } };

// → { city, region, country, source } — fields are null when not known
export function locate(ip, headers = {}) {
  const none = { city: null, region: null, country: null, source: null };
  if (process.env.GEO_HEADERS === 'on') {
    const h = (k) => headers[k];
    const city = dec(h('cf-ipcity') || h('x-vercel-ip-city') || h('cloudfront-viewer-city') || h('x-appengine-city') || h('x-geo-city'));
    const region = dec(h('cf-region') || h('x-vercel-ip-country-region') || h('cloudfront-viewer-country-region-name') || h('x-appengine-region') || h('x-geo-region'));
    const cc = h('cf-ipcountry') || h('x-vercel-ip-country') || h('cloudfront-viewer-country') || h('x-appengine-country') || h('x-geo-country');
    const country = countryName(String(cc || ''));
    if (city || country) return { city: city && city !== '?' ? city : null, region: region && region !== '?' ? region : null, country, source: 'proxy' };
  }
  const addr = String(ip || '').trim();
  if (!addr) return none;
  if (PRIVATE.some((re) => re.test(addr))) return { ...none, city: 'Local network', source: 'local' };
  const r = db();
  if (r) {
    try {
      const d = r.lookup(addr);
      if (d) return { city: d.city?.names?.en || null, region: d.subdivisions?.[0]?.names?.en || null, country: d.country?.names?.en || countryName(d.country?.iso_code) || null, source: 'database' };
    } catch { /* bad address: unknown */ }
  }
  return none;
}
export const placeText = (p) => (p ? [p.city, p.region && p.region !== p.city ? p.region : null, p.country].filter(Boolean).join(', ') : '') || null;
// rows saved before v1.24 have no place yet: work it out from the saved address (database only, no headers)
export const withPlace = (row) => (row && !row.location && row.ip ? { ...row, location: placeText(locate(row.ip)) } : row);
