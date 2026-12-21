// Professional downloads for any panel or card: a branded A4 PDF report, a PNG image and an Excel (.xlsx) workbook.
// Everything is built in the browser from what the panel shows, so every panel gets it without extra code.
// No libraries: pages are drawn on a canvas (the browser shapes Hindi text correctly), the PDF embeds the pages
// as JPEG images, and the .xlsx is a small store-only zip.
import { t } from '../lib/i18n.js';

/* ------------------------------------------------------------------ meta */
let META = { site: 'WasteLess AI', user: '', role: '', panel: '' };
export const setReportMeta = (m) => { META = { ...META, ...m }; };

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/(\s·\s*){2,}/g, ' · ').replace(/^\s*·\s*|\s*·\s*$/g, '').trim();
const SKIP = 'button, .btn, .export-wrap, .pl-chips, .tabs-row, .toolbar, script, style, noscript, .no-print, .modal, .kpi-ic, .empty-ic, .page-title, .spinner, nav, .leaflet-container, input[type=file], .rep-skip';

/* ------------------------------------------------------------- extraction */
// Reads the panel into blocks: heading, kpis, table, chart, fields, text, alert, empty
export function extractBlocks(root) {
  const blocks = [];
  let fields = null;
  const flush = () => { if (fields?.length) blocks.push({ type: 'fields', items: fields }); fields = null; };
  const push = (b) => { flush(); blocks.push(b); };
  const textOf = (el) => {
    if (!el) return '';
    const c = el.cloneNode(true);
    c.querySelectorAll(SKIP).forEach((x) => x.remove());
    c.querySelectorAll('br').forEach((x) => x.replaceWith(' · '));
    c.querySelectorAll('div, p, li').forEach((x) => x.append(' '));
    c.querySelectorAll('select').forEach((s) => { s.replaceWith(document.createTextNode(s.selectedOptions?.[0]?.text || '')); });
    return clean(c.innerText ?? c.textContent);
  };
  const cellOf = (td) => {
    const badges = [...td.querySelectorAll('.badge')];
    const sel = td.querySelector('select');
    const box = td.querySelector('input[type=checkbox]');
    let text = textOf(td);
    if (!text && sel) text = clean(sel.selectedOptions?.[0]?.text);
    if (!text && box) text = box.checked ? t('Yes') : t('No');
    const tone = badges.length === 1 && clean(badges[0].innerText) === text ? (badges[0].className.match(/b-(\w+)/)?.[1] || 'grey') : null;
    return { text, tone };
  };
  const table = (tb) => {
    const head = [...(tb.tHead?.rows[0]?.cells || [])].map((c) => clean(c.textContent));
    const num = [...(tb.tHead?.rows[0]?.cells || [])].map((c) => c.classList.contains('num'));
    const rows = [...(tb.tBodies[0]?.rows || [])].map((r) => [...r.cells].map(cellOf));
    // drop action-only columns (no header and nothing but buttons)
    const keep = head.map((h, i) => !!h || rows.some((r) => r[i]?.text));
    const pick = (a) => a.filter((_, i) => keep[i]);
    if (!keep.some(Boolean)) return;
    push({ type: 'table', head: pick(head), num: pick(num), rows: rows.map(pick) });
  };
  const chart = (svg) => {
    const fig = svg.closest('figure');
    const legend = fig ? [...fig.querySelectorAll('.legend span')].map((s) => ({ name: clean(s.innerText), color: getComputedStyle(s.querySelector('i') || s).backgroundColor })) : [];
    push({ type: 'chart', svg, legend });
  };
  const walk = (el) => {
    for (const n of el.children) {
      if (n.matches(SKIP)) continue;
      if (getComputedStyle(n).display === 'none') continue;
      if (n.matches('.card-head')) {
        const h = clean(n.querySelector('h2,h3')?.innerText);
        const right = n.querySelector('.card-right')?.cloneNode(true);
        right?.querySelectorAll('select, input').forEach((x) => x.remove());
        const side = right ? textOf(right) : '';
        if (h) push({ type: 'heading', text: h, side });
        continue;
      }
      if (n.matches('.grid') && n.children.length && [...n.children].every((c) => c.matches('.kpi'))) {
        push({ type: 'kpis', items: [...n.children].map(kpiOf) }); continue;
      }
      if (n.matches('.kpi')) { push({ type: 'kpis', items: [kpiOf(n)] }); continue; }
      if (n.matches('.pl-sum-row')) { push({ type: 'kpis', compact: true, items: [...n.querySelectorAll('.pl-sum')].map((s) => ({ label: clean(s.querySelector('span')?.innerText), value: clean(s.querySelector('b')?.innerText), tone: s.classList.contains('warn') ? 'warn' : '' })) }); continue; }
      if (n.matches('.attn')) { push({ type: 'kpis', compact: true, items: [...n.querySelectorAll('.attn-tile')].map((a) => ({ label: textOf(a).replace(clean(a.querySelector('b')?.innerText), '').trim(), value: clean(a.querySelector('b')?.innerText), tone: a.classList.contains('hot') ? 'warn' : '' })) }); continue; }
      if (n.matches('table')) { table(n); continue; }
      if (n.matches('svg.chart')) { chart(n); continue; }
      if (n.matches('figure') && n.querySelector('svg.chart')) { chart(n.querySelector('svg.chart')); continue; }
      if (n.matches('.empty')) { push({ type: 'empty', text: clean(n.querySelector('b')?.innerText), sub: clean(n.querySelector('p')?.innerText) }); continue; }
      if (n.matches('.alert')) { push({ type: 'alert', text: textOf(n) }); continue; }
      if (n.matches('label.field')) {
        const label = clean(n.querySelector(':scope > span')?.childNodes[0]?.textContent || n.querySelector(':scope > span')?.innerText);
        const inp = n.querySelector('input, select, textarea');
        let value = '';
        if (inp) {
          if (inp.type === 'password' || inp.type === 'file' || /key|secret|token|password/i.test(inp.name || '')) value = inp.value ? '••••••' : '';
          else if (inp.tagName === 'SELECT') value = clean(inp.selectedOptions?.[0]?.text);
          else if (inp.type === 'checkbox') value = inp.checked ? t('Yes') : t('No');
          else if (inp.type === 'color') value = inp.value;
          else value = clean(inp.value);
        }
        if (label) (fields ||= []).push({ label, value: value || '—' });
        continue;
      }
      if (n.matches('label.check')) {
        const box = n.querySelector('input'); const label = clean(n.innerText);
        if (label && box) (fields ||= []).push({ label, value: box.checked ? t('Yes') : t('No') });
        continue;
      }
      if (n.matches('h2') && n.parentElement?.matches('.card, form')) { push({ type: 'heading', text: clean(n.innerText) }); continue; }
      if (n.matches('h3, h4')) { push({ type: 'sub', text: clean(n.innerText) }); continue; }
      if (n.matches('p')) { const x = textOf(n); if (x) push({ type: 'text', text: x }); continue; }
      walk(n);
    }
  };
  const kpiOf = (k) => ({ label: clean(k.querySelector('.kpi-top small, small')?.innerText), value: clean(k.querySelector(':scope > b')?.innerText), sub: clean(k.querySelector('.sub')?.innerText), tone: k.classList.contains('warn') ? 'warn' : '' });
  if (root.matches?.('.card')) walk({ children: [root] }); // a single card: walk it as if it were the page
  else walk(root);
  flush();
  return blocks;
}

// active filters (chips / tabs) that change what the panel shows
export function filtersOf(root) {
  const on = [...root.querySelectorAll('.pl-chip.on, .tabs-row button.on')].map((b) => clean(b.innerText)).filter(Boolean);
  for (const sel of root.querySelectorAll('.card-right select')) if (sel.value) on.push(clean(sel.selectedOptions?.[0]?.text));
  const q = [...root.querySelectorAll('.toolbar input[type=search], .toolbar input:not([type]), input.grow, input.mgmt-search')].map((i) => clean(i.value)).filter(Boolean);
  return [...on, ...q.map((x) => `“${x}”`)];
}

/* ----------------------------------------------------------- chart image */
const STYLE_PROPS = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'opacity', 'fill-opacity', 'stroke-opacity', 'font-size', 'font-weight', 'font-family', 'text-anchor', 'stroke-linecap', 'stroke-linejoin'];
function chartImage(svg) {
  return new Promise((resolve) => {
    const vb = svg.viewBox.baseVal;
    const clone = svg.cloneNode(true);
    const src = [svg, ...svg.querySelectorAll('*')], dst = [clone, ...clone.querySelectorAll('*')];
    src.forEach((s, i) => {
      const cs = getComputedStyle(s), d = dst[i];
      for (const p of STYLE_PROPS) d.style.setProperty(p, cs.getPropertyValue(p));
      // finish any draw-in animation so the picture is complete
      d.style.animation = 'none'; d.style.transform = 'none'; d.style.strokeDashoffset = '0';
      if (d.classList?.contains('series')) d.style.strokeDasharray = s.getAttribute('stroke-dasharray') || 'none';
      if (d.tagName === 'title') d.remove();
    });
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', vb.width); clone.setAttribute('height', vb.height);
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => { resolve({ img, w: vb.width, h: vb.height, url }); };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

/* ------------------------------------------------------------- drawing */
const A4 = { w: 794, h: 1123 }; // CSS px at 96 dpi
const M = 40; // page margin
const FONT = '"Plus Jakarta Sans", "Noto Sans Devanagari", "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';
const C = { ink: '#10231d', muted: '#5f746d', line: '#dbe5e0', zebra: '#f6faf8', head: '#eaf4ee', brandDark: '#0b2b24', brand: '#3f9b4a', accent: '#a3f060', warn: '#b26b00', warnBg: '#fff5e6', red: '#b42318' };
const TONE = { green: ['#e3f5e6', '#1f7a35'], amber: ['#fff1d6', '#9a5b00'], red: ['#fde4e1', '#b42318'], blue: ['#e1eefc', '#1d5fa8'], grey: ['#eef1f0', '#4b5d57'] };

const font = (size, weight = 400) => `${weight} ${size}px ${FONT}`;
function wrap(ctx, text, width, maxLines = 99) {
  const words = String(text).split(/\s+/); const lines = []; let line = '';
  for (const w of words) {
    const tryL = line ? line + ' ' + w : w;
    if (ctx.measureText(tryL).width <= width || !line) {
      if (!line && ctx.measureText(w).width > width) { // a single very long word: cut by characters
        let part = ''; for (const ch of w) { if (ctx.measureText(part + ch).width > width) { lines.push(part); part = ch; } else part += ch; }
        line = part;
      } else line = tryL;
    } else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) { const cut = lines.slice(0, maxLines); let last = cut[maxLines - 1]; while (last && ctx.measureText(last + '…').width > width) last = last.slice(0, -1); cut[maxLines - 1] = last + '…'; return cut; }
  return lines;
}
const brandColour = () => {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--brand').trim();
  return v || C.accent;
};
function rrect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }

// Lays blocks onto pages. paged=false makes one long page (for the PNG).
async function layout(blocks, { title, filters = [], paged = true, scale = 2 }) {
  const charts = new Map();
  for (const b of blocks) if (b.type === 'chart') charts.set(b, await chartImage(b.svg));
  const accent = brandColour();
  const W = A4.w, inner = W - 2 * M;
  const meas = document.createElement('canvas').getContext('2d');
  const ops = []; // drawing operations per page: { page, fn(ctx) }
  const HEADER = 96, FOOTER = 36;
  let page = 0, y = HEADER + 22;
  const bottom = () => (paged ? A4.h - FOOTER - 14 : Infinity);
  const newPage = () => { page++; y = HEADER + 22; };
  const need = (h) => { if (paged && y + h > bottom() && y > HEADER + 30) newPage(); };
  const op = (fn) => { const p = page; ops.push({ page: p, fn }); };
  const now = new Date();
  const stamp = now.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  for (const b of blocks) {
    if (b.type === 'heading') {
      need(150); const yy = y + 8; // keep a heading with the start of its section
      op((c) => { c.fillStyle = accent; c.fillRect(M, yy + 2, 4, 18); c.fillStyle = C.ink; c.font = font(15, 700); c.fillText(b.text, M + 12, yy + 16);
        if (b.side) { c.font = font(10); c.fillStyle = C.muted; c.textAlign = 'right'; c.fillText(b.side.slice(0, 80), W - M, yy + 15); c.textAlign = 'left'; } });
      y += 34;
    } else if (b.type === 'sub') {
      need(40); const yy = y; op((c) => { c.fillStyle = C.ink; c.font = font(12.5, 700); c.fillText(b.text, M, yy + 14); }); y += 24;
    } else if (b.type === 'text') {
      meas.font = font(10.5); const lines = wrap(meas, b.text, inner);
      for (const ln of lines) { need(16); const yy = y; op((c) => { c.fillStyle = C.muted; c.font = font(10.5); c.fillText(ln, M, yy + 11); }); y += 15; }
      y += 6;
    } else if (b.type === 'alert') {
      meas.font = font(10.5); const lines = wrap(meas, b.text, inner - 28); const h = lines.length * 15 + 16;
      need(h); const yy = y;
      op((c) => { c.fillStyle = C.warnBg; rrect(c, M, yy, inner, h, 8); c.fill(); c.fillStyle = C.warn; c.fillRect(M, yy, 4, h); c.fillStyle = C.ink; c.font = font(10.5); lines.forEach((l, i) => c.fillText(l, M + 16, yy + 19 + i * 15)); });
      y += h + 10;
    } else if (b.type === 'empty') {
      need(40); const yy = y;
      op((c) => { c.strokeStyle = C.line; c.setLineDash([4, 4]); rrect(c, M, yy, inner, 34, 8); c.stroke(); c.setLineDash([]); c.fillStyle = C.muted; c.font = font(10.5, 600); c.fillText(`${b.text}${b.sub ? ' — ' + b.sub : ''}`.slice(0, 140), M + 14, yy + 21); });
      y += 46;
    } else if (b.type === 'kpis') {
      const per = Math.min(b.items.length, 4) || 1, gap = 10, w = (inner - gap * (per - 1)) / per, h = b.compact ? 50 : 70;
      for (let i = 0; i < b.items.length; i += per) {
        need(h + 10); const yy = y; const row = b.items.slice(i, i + per);
        op((c) => row.forEach((k, j) => {
          const x = M + j * (w + gap);
          c.fillStyle = k.tone === 'warn' ? C.warnBg : '#ffffff'; rrect(c, x, yy, w, h, 10); c.fill();
          c.strokeStyle = k.tone === 'warn' ? '#f0c27a' : C.line; c.lineWidth = 1; c.stroke();
          c.fillStyle = C.muted; c.font = font(9.5, 600); c.fillText(wrap(c, k.label || '', w - 24, 1)[0] || '', x + 12, yy + 17);
          c.fillStyle = k.tone === 'warn' ? C.warn : C.ink; c.font = font(b.compact ? 15 : 20, 800); c.fillText(wrap(c, k.value || '—', w - 24, 1)[0] || '—', x + 12, yy + (b.compact ? 38 : 44));
          if (k.sub && !b.compact) { c.fillStyle = C.muted; c.font = font(9); c.fillText(wrap(c, k.sub, w - 24, 1)[0] || '', x + 12, yy + 60); }
        }));
        y += h + 10;
      }
      y += 4;
    } else if (b.type === 'fields') {
      const colW = (inner - 16) / 2;
      for (let i = 0; i < b.items.length; i += 2) {
        const pair = b.items.slice(i, i + 2);
        meas.font = font(10.5); const hs = pair.map((f) => wrap(meas, f.value, colW - 16, 3).length);
        const h = 26 + Math.max(...hs) * 14; need(h + 6); const yy = y;
        op((c) => pair.forEach((f, j) => {
          const x = M + j * (colW + 16);
          c.fillStyle = C.zebra; rrect(c, x, yy, colW, h, 8); c.fill();
          c.fillStyle = C.muted; c.font = font(9, 600); c.fillText(wrap(c, f.label, colW - 16, 1)[0], x + 8, yy + 14);
          c.fillStyle = C.ink; c.font = font(10.5); wrap(c, f.value, colW - 16, 3).forEach((l, k) => c.fillText(l, x + 8, yy + 30 + k * 14));
        }));
        y += h + 6;
      }
      y += 6;
    } else if (b.type === 'chart') {
      const im = charts.get(b); if (!im) continue;
      const h = Math.min(320, inner * (im.h / im.w)); const lg = b.legend.length ? 22 : 0;
      need(h + lg + 16); const yy = y;
      op((c) => {
        c.strokeStyle = C.line; rrect(c, M, yy, inner, h + lg + 10, 10); c.stroke();
        c.drawImage(im.img, M + 8, yy + 6, inner - 16, h - 4);
        let x = M + 14; c.font = font(9.5);
        for (const l of b.legend) { c.fillStyle = l.color || C.brand; c.fillRect(x, yy + h + 9, 12, 3); c.fillStyle = C.muted; c.fillText(l.name, x + 17, yy + h + 14); x += c.measureText(l.name).width + 40; }
      });
      y += h + lg + 22;
    } else if (b.type === 'table') {
      const cols = b.head.length; if (!cols) continue;
      // column widths from content length (header + sample rows), clamped
      meas.font = font(9.5);
      const want = b.head.map((h, i) => Math.min(220, Math.max(48, meas.measureText(h).width + 16, ...b.rows.slice(0, 60).map((r) => Math.min(260, meas.measureText(r[i]?.text || '').width + 16)))));
      const sum = want.reduce((a, x) => a + x, 0); const ws = want.map((x) => (x / sum) * inner);
      const xs = ws.map((_, i) => M + ws.slice(0, i).reduce((a, x) => a + x, 0));
      const headH = 26;
      const drawHead = (yy) => op((c) => {
        c.fillStyle = C.head; rrect(c, M, yy, inner, headH, 6); c.fill();
        c.fillStyle = '#24453b'; c.font = font(8.8, 700);
        b.head.forEach((h, i) => { const tx = wrap(c, h.toUpperCase(), ws[i] - 12, 1)[0] || ''; c.textAlign = b.num[i] ? 'right' : 'left'; c.fillText(tx, b.num[i] ? xs[i] + ws[i] - 6 : xs[i] + 6, yy + 17); });
        c.textAlign = 'left';
      });
      need(headH + 24); drawHead(y); y += headH;
      b.rows.forEach((r, ri) => {
        meas.font = font(9.5);
        const lines = r.map((cell, i) => (cell?.tone ? [cell.text] : wrap(meas, cell?.text || '—', ws[i] - 12, 3)));
        const h = Math.max(22, 10 + Math.max(...lines.map((l) => l.length)) * 13);
        if (paged && y + h > bottom()) { newPage(); drawHead(y); y += headH; }
        const yy = y;
        op((c) => {
          if (ri % 2) { c.fillStyle = C.zebra; c.fillRect(M, yy, inner, h); }
          c.strokeStyle = C.line; c.lineWidth = 0.6; c.beginPath(); c.moveTo(M, yy + h); c.lineTo(M + inner, yy + h); c.stroke();
          r.forEach((cell, i) => {
            if (cell?.tone && cell.text) {
              const [bg, fg] = TONE[cell.tone] || TONE.grey; c.font = font(8.6, 700);
              const tw = Math.min(ws[i] - 12, c.measureText(cell.text).width + 14);
              const bx = b.num[i] ? xs[i] + ws[i] - 6 - tw : xs[i] + 6;
              c.fillStyle = bg; rrect(c, bx, yy + 5, tw, 15, 7.5); c.fill(); c.fillStyle = fg; c.fillText(wrap(c, cell.text, tw - 10, 1)[0], bx + 7, yy + 15.5);
              return;
            }
            c.fillStyle = C.ink; c.font = font(9.5, i === 0 ? 600 : 400);
            c.textAlign = b.num[i] ? 'right' : 'left';
            lines[i].forEach((l, k) => c.fillText(l, b.num[i] ? xs[i] + ws[i] - 6 : xs[i] + 6, yy + 15 + k * 13));
            c.textAlign = 'left';
          });
        });
        y += h;
      });
      y += 18;
    }
  }
  const pages = paged ? page + 1 : 1;
  const totalH = paged ? A4.h : Math.max(400, y + FOOTER + 20);
  const logo = document.querySelector('.side .brand img');

  const canvases = [];
  for (let p = 0; p < pages; p++) {
    const cv = document.createElement('canvas'); cv.width = W * scale; cv.height = totalH * scale;
    const c = cv.getContext('2d'); c.scale(scale, scale); c.textBaseline = 'alphabetic';
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, totalH);
    // header band
    c.fillStyle = C.brandDark; c.fillRect(0, 0, W, HEADER - 14);
    c.fillStyle = accent; c.fillRect(0, HEADER - 14, W, 3);
    let lx = M;
    if (logo?.complete && logo.naturalWidth) {
      const h = 30, w = Math.min(130, (logo.naturalWidth / logo.naturalHeight) * h);
      try { c.drawImage(logo, lx, 18, w, h); lx += w + 12; } catch { /* cross-origin logo: skip */ }
    } else {
      c.fillStyle = accent; c.beginPath(); c.moveTo(lx, 46); c.bezierCurveTo(lx, 26, lx + 12, 16, lx + 30, 16); c.bezierCurveTo(lx + 30, 34, lx + 18, 46, lx, 46); c.fill();
      c.fillStyle = '#ffffff'; c.font = font(15, 800); c.fillText(META.site, lx + 40, 36); lx += 40;
    }
    c.fillStyle = '#ffffff'; c.font = font(19, 800); c.fillText(wrap(c, title, W - 2 * M - 210, 1)[0], M, 70);
    c.textAlign = 'right'; c.font = font(9.5, 600); c.fillStyle = '#cfe7dc';
    c.fillText(stamp, W - M, 28);
    if (META.user) c.fillText(`${t('Prepared by')} ${META.user}${META.role ? ' · ' + META.role : ''}`, W - M, 44);
    if (filters.length) c.fillText(wrap(c, `${t('View')}: ${filters.join(' · ')}`, 300, 1)[0], W - M, 60);
    c.textAlign = 'left';
    // content
    for (const o of ops) if (!paged || o.page === p) o.fn(c);
    // footer
    const fy = totalH - FOOTER + 6;
    c.strokeStyle = C.line; c.lineWidth = 1; c.beginPath(); c.moveTo(M, fy); c.lineTo(W - M, fy); c.stroke();
    c.fillStyle = C.muted; c.font = font(8.5);
    c.fillText(`${META.site} · ${t('Generated from live data on {d}', { d: stamp })} · ${t('Confidential — for internal use')}`, M, fy + 16);
    if (paged) { c.textAlign = 'right'; c.font = font(8.5, 700); c.fillText(t('Page {a} of {b}', { a: p + 1, b: pages }), W - M, fy + 16); c.textAlign = 'left'; }
    canvases.push(cv);
  }
  for (const im of charts.values()) if (im) URL.revokeObjectURL(im.url);
  return canvases;
}

/* ------------------------------------------------------------ PDF writer */
const enc = new TextEncoder();
const pdfStr = (s) => { // UTF-16BE hex string for titles in any language
  let h = 'FEFF'; for (const ch of String(s)) { const cp = ch.codePointAt(0); if (cp > 0xffff) { const v = cp - 0x10000; h += (0xd800 + (v >> 10)).toString(16).padStart(4, '0') + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, '0'); } else h += cp.toString(16).padStart(4, '0'); }
  return `<${h.toUpperCase()}>`;
};
async function canvasJpeg(cv) { const b = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.92)); return new Uint8Array(await b.arrayBuffer()); }
export async function canvasesToPdf(canvases, { title }) {
  const parts = []; const offs = []; let len = 0; let n = 0;
  const add = (x) => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); len += u.length; };
  const obj = (body) => { n++; offs[n] = len; add(`${n} 0 obj\n`); for (const b of [].concat(body)) add(b); add('\nendobj\n'); return n; };
  add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'.replace(/[\u0080-ÿ]/g, 'x'));
  const d = new Date(); const pad = (x) => String(x).padStart(2, '0');
  const date = `D:${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const info = obj(`<< /Title ${pdfStr(title)} /Author ${pdfStr(META.user || META.site)} /Creator ${pdfStr(META.site)} /Producer ${pdfStr(META.site + ' report')} /Subject ${pdfStr(META.panel || title)} /CreationDate (${date}) >>`);
  const pagesId = ++n; // reserved; written after the pages
  const kids = [];
  for (const cv of canvases) {
    const jpg = await canvasJpeg(cv);
    const im = obj([`<< /Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, jpg, '\nendstream']);
    const content = `q 595.28 0 0 841.89 0 0 cm /Im0 Do Q`;
    const cs = obj(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    kids.push(obj(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595.28 841.89] /Contents ${cs} 0 R /Resources << /XObject << /Im0 ${im} 0 R >> >> >>`));
  }
  // the Pages object, now that all page ids are known
  offs[pagesId] = len; add(`${pagesId} 0 obj\n<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>\nendobj\n`);
  const cat = obj(`<< /Type /Catalog /Pages ${pagesId} 0 R /ViewerPreferences << /DisplayDocTitle true >> >>`);
  const xref = len;
  add(`xref\n0 ${n + 1}\n0000000000 65535 f \n${offs.slice(1).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${n + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}

/* ----------------------------------------------------------- XLSX writer */
const CRC = (() => { const tb = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; tb[i] = c >>> 0; } return tb; })();
const crc32 = (u) => { let c = 0xffffffff; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) { // store-only zip: [{ name, data: string }]
  const out = []; const central = []; let off = 0;
  const u16 = (v) => [v & 0xff, (v >> 8) & 0xff]; const u32 = (v) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff];
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
    const head = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)]);
    out.push(head, name, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), name);
    off += head.length + name.length + data.length;
  }
  const cdLen = central.reduce((a, x) => a + x.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdLen), ...u32(off), ...u16(0)]);
  return new Blob([...out, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
const xml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colName = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const asNumber = (s) => { const x = String(s).replace(/,/g, '').trim(); return /^-?\d+(\.\d+)?$/.test(x) ? Number(x) : null; };
export function blocksToXlsx(blocks, { title }) {
  const sheets = []; const used = new Set();
  const nameFor = (base) => { let n = (base || t('Table')).replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 28) || t('Table'); let k = n, i = 2; while (used.has(k.toLowerCase())) k = `${n.slice(0, 25)} (${i++})`; used.add(k.toLowerCase()); return k; };
  // summary sheet: title, time, filters, KPIs and settings fields
  const sum = [[title], [t('Generated from live data on {d}', { d: new Date().toLocaleString() })], [META.user ? `${t('Prepared by')} ${META.user}` : ''], []];
  let lastHead = '';
  for (const b of blocks) {
    if (b.type === 'kpis') for (const k of b.items) sum.push([k.label, k.value, k.sub || '']);
    if (b.type === 'fields') for (const f of b.items) sum.push([f.label, f.value]);
  }
  sheets.push({ name: nameFor(t('Summary')), rows: sum, header: false, widths: [36, 22, 40] });
  for (const b of blocks) {
    if (b.type === 'heading') lastHead = b.text;
    if (b.type === 'sub') lastHead = b.text;
    if (b.type === 'table') sheets.push({ name: nameFor(lastHead || title), header: true, rows: [b.head, ...b.rows.map((r) => r.map((c) => c?.text ?? ''))],
      widths: b.head.map((h, i) => Math.min(60, Math.max(10, h.length + 2, ...b.rows.slice(0, 200).map((r) => (r[i]?.text || '').length + 2)))) });
  }
  const sheetXml = (s) => {
    const rows = s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = colName(ci) + (ri + 1); const style = s.header && ri === 0 ? ' s="1"' : (!s.header && ri === 0 ? ' s="2"' : '');
      const num = s.header && ri === 0 ? null : asNumber(v);
      return num !== null && v !== '' ? `<c r="${ref}"${style}><v>${num}</v></c>` : `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${s.header ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : ''}<cols>${s.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows}</sheetData>${s.header && s.rows.length > 1 ? `<autoFilter ref="A1:${colName(s.rows[0].length - 1)}${s.rows.length}"/>` : ''}</worksheet>`;
  };
  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(title)}</dc:title><dc:creator>${xml(META.user || META.site)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF10231D"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF0B2B24"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEAF4EE"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border/><border><bottom style="thin"><color rgb="FFB9CCC3"/></bottom></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf xfId="0"/><xf xfId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/><xf xfId="0" fontId="2" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ];
  return { blob: zip(files), tables: sheets.length - 1 };
}

/* ---------------------------------------------------------------- public */
export function saveBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const slug = (s) => (String(s || 'report').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report');
const fileName = (title, ext) => `${slug(META.site)}-${slug(title)}-${new Date().toISOString().slice(0, 10)}.${ext}`;

export async function exportReport(root, title, kind) {
  await document.fonts?.ready;
  const blocks = extractBlocks(root);
  if (!blocks.length) throw new Error(t('Nothing to export'));
  const filters = filtersOf(root);
  if (kind === 'xlsx') {
    const { blob, tables } = blocksToXlsx(blocks, { title });
    saveBlob(fileName(title, 'xlsx'), blob);
    return tables;
  }
  const canvases = await layout(blocks, { title, filters, paged: kind === 'pdf' });
  if (kind === 'pdf') saveBlob(fileName(title, 'pdf'), await canvasesToPdf(canvases, { title }));
  else saveBlob(fileName(title, 'png'), await new Promise((r) => canvases[0].toBlob(r, 'image/png')));
  return canvases.length;
}
