// Tiny PDF writer (no dependencies) used when the Python service is not running.
// Supports A4 pages, Helvetica text (Latin only), lines, boxes and a QR code. Indic text needs the Python service.
const esc = (s) => String(s).replace(/[^\x20-\x7E\xA0-\xFF]/g, (c) => ({ '₹': 'Rs.', '—': '-', '–': '-', '·': '-', '’': "'", '“': '"', '”': '"', '…': '...', '₂': '2', '°': ' deg' }[c] ?? '?')).replace(/([\\()])/g, '\\$1');

export class SimplePdf {
  constructor() { this.pages = []; this.newPage(); }
  newPage() { this.cur = []; this.pages.push(this.cur); this.y = 800; return this; }
  text(x, y, s, size = 11, bold = false, rgb = [0.1, 0.1, 0.1]) { this.cur.push(`${rgb.join(' ')} rg BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET`); return this; }
  rect(x, y, w, h, rgb = [0, 0, 0], fill = true) { this.cur.push(fill ? `${rgb.join(' ')} rg ${x} ${y} ${w} ${h} re f` : `${rgb.join(' ')} RG 0.8 w ${x} ${y} ${w} ${h} re S`); return this; }
  line(x1, y1, x2, y2, rgb = [0.7, 0.75, 0.73]) { this.cur.push(`${rgb.join(' ')} RG 0.6 w ${x1} ${y1} m ${x2} ${y2} l S`); return this; }
  qr(matrix, x, y, size) {
    const n = matrix.length, c = size / n;
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (matrix[r][k]) this.cur.push(`0 0 0 rg ${(x + k * c).toFixed(2)} ${(y + (n - 1 - r) * c).toFixed(2)} ${c.toFixed(2)} ${c.toFixed(2)} re f`);
    return this;
  }
  // flowing paragraph with simple word wrap (Helvetica average width ≈ 0.5em)
  para(s, size = 11, { x = 50, width = 495, bold = false, gap = 4, rgb } = {}) {
    const max = Math.floor(width / (size * 0.5));
    const words = String(s).split(/\s+/); let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > max) { this.ensure(size); this.text(x, this.y, line.trim(), size, bold, rgb); this.y -= size * 1.35; line = w; } else line += ' ' + w;
    }
    if (line.trim()) { this.ensure(size); this.text(x, this.y, line.trim(), size, bold, rgb); this.y -= size * 1.35; }
    this.y -= gap; return this;
  }
  ensure(h) { if (this.y - h < 50) this.newPage(); }
  build() {
    const objs = [];
    const add = (s) => { objs.push(s); return objs.length; };
    const catalog = add(''), pagesObj = add('');
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    for (const p of this.pages) {
      const stream = Buffer.from(p.join('\n'), 'latin1');
      const c = add(`<< /Length ${stream.length} >>\nstream\n${stream.toString('latin1')}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 595 842] /Contents ${c} 0 R /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> >>`));
    }
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'; const offs = [];
    objs.forEach((o, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Buffer.from(out, 'latin1');
  }
}

// Render the same {title, subtitle, sections:[{heading, paragraphs, bullets, table, qr}]} spec the Python service uses
export function specToPdf(spec) {
  const p = new SimplePdf();
  const brand = [0.11, 0.42, 0.24];
  p.text(50, p.y, spec.title || '', 22, true, brand); p.y -= 26;
  if (spec.subtitle) { p.para(spec.subtitle, 11, { rgb: [0.3, 0.43, 0.4] }); }
  p.line(50, p.y + 4, 545, p.y + 4); p.y -= 10;
  for (const s of spec.sections || []) {
    if (s.heading) { p.ensure(30); p.y -= 6; p.para(s.heading, 14, { bold: true, rgb: brand }); }
    for (const t of s.paragraphs || []) p.para(t, 11);
    for (const b of s.bullets || []) p.para('•  ' + b, 11, { x: 60, width: 480, gap: 1 });
    if (s.table?.columns) {
      const cw = 495 / s.table.columns.length;
      p.ensure(20); s.table.columns.forEach((c, i) => p.text(52 + i * cw, p.y, String(c).slice(0, Math.floor(cw / 5.5)), 10, true)); p.y -= 14;
      for (const row of s.table.rows || []) { p.ensure(14); row.forEach((c, i) => p.text(52 + i * cw, p.y, String(c ?? '').slice(0, Math.floor(cw / 5.5)), 10)); p.line(50, p.y - 3, 545, p.y - 3); p.y -= 14; }
      p.y -= 6;
    }
    if (s.qr) { p.ensure(130); p.qr(s.qr, 50, p.y - 110, 110); p.y -= 125; }
  }
  if (spec.footer) p.text(50, 30, spec.footer, 8, false, [0.45, 0.5, 0.48]);
  return p.build();
}
