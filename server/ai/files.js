// v1.22: files given to the assistant — CSV / TSV / TXT / JSON, Excel (.xlsx) and text PDFs are read here, on the
// server, with no outside service. Numbers in the summary are counted from the file itself; nothing is guessed.
import zlib from 'node:zlib';

/* ---------------- tiny ZIP reader (for .xlsx) ---------------- */
function unzip(buf) {
  const files = {};
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This is not a valid Excel file');
  const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16);
  for (let k = 0; k < n; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    const lh = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.slice(lh, lh + csize);
    if (/^xl\/(sharedStrings|workbook|worksheets\/sheet\d+)\.xml$/.test(name)) files[name] = method === 8 ? zlib.inflateRawSync(raw).toString('utf8') : raw.toString('utf8');
    p += 46 + nameLen + extra + comment;
  }
  return files;
}
const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
function readXlsx(buf) {
  const f = unzip(buf);
  const shared = [...(f['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')));
  const sheet = f['xl/worksheets/sheet1.xml'];
  if (!sheet) throw new Error('The first sheet of this Excel file is empty');
  const rows = [];
  for (const r of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const c of r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = (c[1].match(/r="([A-Z]+)\d+"/) || [])[1] || '';
      const col = ref.split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const type = (c[1].match(/t="(\w+)"/) || [])[1];
      const v = (c[2] || '').match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? (c[2] || '').match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? '';
      row[col >= 0 ? col : row.length] = type === 's' ? shared[+v] ?? '' : unxml(v);
    }
    rows.push(Array.from(row, (x) => x ?? ''));
    if (rows.length > 20000) break;
  }
  return rows;
}

/* ---------------- CSV ---------------- */
function readCsv(text) {
  const sep = (text.split('\n')[0].match(/\t/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? '\t' : (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; continue; }
    if (ch === '"') q = true; else if (ch === sep) { row.push(cur); cur = ''; } else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; if (rows.length > 20000) break; } else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
}

/* ---------------- PDF (text only; scanned PDFs have no text to read) ---------------- */
function readPdfText(buf) {
  const s = buf.toString('latin1'); const out = [];
  for (const m of s.matchAll(/<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let data = Buffer.from(m[2], 'latin1');
    if (/FlateDecode/.test(m[1])) { try { data = zlib.inflateSync(data); } catch { continue; } } else if (/\/Filter/.test(m[1])) continue;
    const txt = data.toString('latin1');
    if (!/T[Jj]/.test(txt)) continue;
    for (const t of txt.matchAll(/\[((?:[^\]\\]|\\.)*)\]\s*TJ|\(((?:[^)\\]|\\.)*)\)\s*Tj|(T\*|Td|TD|')/g)) {
      if (t[3]) { out.push('\n'); continue; }
      const raw = t[1] != null ? [...t[1].matchAll(/\(((?:[^)\\]|\\.)*)\)/g)].map((x) => x[1]).join('') : t[2];
      out.push(raw.replace(/\\([nrt()\\])/g, (_, c) => ({ n: '\n', r: '', t: ' ', '(': '(', ')': ')', '\\': '\\' })[c]).replace(/\\\d{3}/g, ''));
    }
    out.push('\n');
  }
  return out.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/* ---------------- summary of a table ---------------- */
function summarise(rows) {
  const head = rows[0].map((h, i) => String(h || `column ${i + 1}`).trim().slice(0, 40));
  const body = rows.slice(1);
  const cols = head.map((h, i) => {
    const vals = body.map((r) => String(r[i] ?? '').trim()).filter(Boolean);
    const nums = vals.map((v) => Number(v.replace(/[,₹\s]/g, ''))).filter((x) => Number.isFinite(x));
    if (vals.length && nums.length >= vals.length * 0.8) {
      const sum = nums.reduce((a, b) => a + b, 0);
      return { name: h, type: 'number', filled: vals.length, sum: +sum.toFixed(2), min: Math.min(...nums), max: Math.max(...nums), avg: +(sum / nums.length).toFixed(2) };
    }
    const counts = {}; for (const v of vals) counts[v] = (counts[v] || 0) + 1;
    return { name: h, type: 'text', filled: vals.length, distinct: Object.keys(counts).length, top: Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([v, n]) => ({ value: v.slice(0, 40), n })) };
  });
  // food-log style files: prepared / sold / wasted columns give a waste rate
  const find = (re) => cols.find((c) => c.type === 'number' && re.test(c.name.toLowerCase()));
  const prep = find(/prepar|cooked|made|banaya/), waste = find(/wast|leftover|bach|thrown|barbaad/);
  const extra = prep && waste && prep.sum > 0 ? { waste_rate_pct: +((waste.sum / prep.sum) * 100).toFixed(1), prepared_col: prep.name, wasted_col: waste.name } : null;
  return { rows: body.length, columns: cols, food_log: extra, preview: [head, ...body.slice(0, 5)].map((r) => r.slice(0, 8).map((x) => String(x).slice(0, 30))) };
}

export function readFile(filename, b64) {
  const name = String(filename || 'file').slice(0, 120);
  const buf = Buffer.from(String(b64 || '').replace(/^data:[^,]+,/, ''), 'base64');
  if (!buf.length) throw new Error('The file is empty');
  if (buf.length > 5 * 1048576) throw new Error('Files up to 5 MB can be read here');
  const ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
  if (ext === 'xlsx') { const rows = readXlsx(buf); if (rows.length < 2) throw new Error('No rows found in the first sheet'); return { name, kind: 'table', ...summarise(rows), text: rows.slice(0, 200).map((r) => r.join(' | ')).join('\n') }; }
  if (['csv', 'tsv'].includes(ext)) { const rows = readCsv(buf.toString('utf8')); if (rows.length < 2) throw new Error('No rows found in this file'); return { name, kind: 'table', ...summarise(rows), text: rows.slice(0, 200).map((r) => r.join(' | ')).join('\n') }; }
  if (ext === 'pdf') {
    if (buf.slice(0, 5).toString() !== '%PDF-') throw new Error('This is not a valid PDF');
    const text = readPdfText(buf);
    if (text.length < 20) return { name, kind: 'pdf', text: '', note: 'No text could be read from this PDF. It may be a scanned image; a photo-reading (OCR) service is needed for that.' };
    return { name, kind: 'pdf', words: text.split(/\s+/).filter(Boolean).length, text: text.slice(0, 20000) };
  }
  if (['txt', 'md', 'json', 'log'].includes(ext)) { const text = buf.toString('utf8'); return { name, kind: 'text', words: text.split(/\s+/).filter(Boolean).length, text: text.slice(0, 20000) }; }
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return { name, kind: 'image', text: '', note: 'image' };
  throw new Error('Use a CSV, Excel (.xlsx), PDF, text or image file');
}

// a plain, honest summary used when no AI provider is connected (and shown with the AI answer too)
export function describe(f, say) {
  if (f.kind === 'table') {
    const lines = [say('“{n}”: {r} rows and {c} columns.', { n: f.name, r: f.rows, c: f.columns.length })];
    for (const c of f.columns.slice(0, 8)) lines.push(c.type === 'number' ? `• ${c.name}: ${say('total {s}, average {a}, lowest {mi}, highest {ma}', { s: c.sum, a: c.avg, mi: c.min, ma: c.max })}`
      : `• ${c.name}: ${say('{d} different values; most common “{v}” ({k} times)', { d: c.distinct, v: c.top[0]?.value ?? '—', k: c.top[0]?.n ?? 0 })}`);
    if (f.food_log) lines.push(say('Waste rate in this file: {p}% ({w} ÷ {pr}).', { p: f.food_log.waste_rate_pct, w: f.food_log.wasted_col, pr: f.food_log.prepared_col }));
    return lines.join('\n');
  }
  if (f.kind === 'pdf' || f.kind === 'text') return f.text ? say('“{n}”: about {w} words read. Ask me a question about it.', { n: f.name, w: f.words }) : say(f.note || 'No text found.');
  return '';
}
