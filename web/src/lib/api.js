import { t } from './i18n.js';
// API client: same-origin cookie session + CSRF header + chosen language. Queues daily logs when offline.
let csrf = null;
let lang = 'en';
// v1.18: admin app (/console) and partner panels (/app) keep separate sessions in the same browser
export const REALM = location.pathname.startsWith('/console') ? 'admin' : 'panel';
export const HOME = REALM === 'admin' ? '/console' : '/app';
export const setCsrf = (t) => { csrf = t; };
export const setApiLang = (l) => { lang = l; };

export class ApiError extends Error {
  constructor(message, status, details) { super(message); this.status = status; this.details = details; }
}

export async function api(path, { method = 'GET', body, raw = false } = {}) {
  const res = await fetch(path, {
    method, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Lang': lang, 'X-WL-Realm': REALM, ...(csrf && method !== 'GET' ? { 'X-CSRF-Token': csrf } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (raw) return res;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/auth/')) { location.href = REALM === 'admin' ? '/admin' : '/'; throw new ApiError(data.error || 'Please log in', 401); }
  if (!res.ok) throw new ApiError(data.error || 'Request failed', res.status, data.details);
  return data;
}

/* ---------- offline queue (daily food logs) ---------- */
const QKEY = 'wl_offline_queue';
const readQ = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } };
const writeQ = (q) => { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch { /* storage full or blocked */ } };
export const offlineCount = () => readQ().length;

// Try to send; if the network is down, keep it and send later. Returns { queued: true } in that case.
export async function sendOrQueue(path, body) {
  if (!navigator.onLine) { writeQ([...readQ(), { path, body, at: Date.now() }]); return { queued: true }; }
  try { return await api(path, { method: 'POST', body }); }
  catch (e) {
    if (e instanceof TypeError) { writeQ([...readQ(), { path, body, at: Date.now() }]); return { queued: true }; }
    throw e;
  }
}
export async function flushQueue() {
  const q = readQ(); if (!q.length || !navigator.onLine) return 0;
  const left = []; let sent = 0;
  for (const item of q) { try { await api(item.path, { method: 'POST', body: item.body }); sent++; } catch (e) { if (e instanceof TypeError) left.push(item); } }
  writeQ(left); return sent;
}

// Base64 a File for upload
export const fileToB64 = (file) => new Promise((resolve, reject) => {
  if (!file) return reject(new Error(t('Choose a file first')));
  if (file.size > 3 * 1024 * 1024) return reject(new Error(t('File is larger than 3 MB')));
  const fr = new FileReader(); fr.onload = () => resolve(fr.result); fr.onerror = () => reject(new Error(t('Could not read the file'))); fr.readAsDataURL(file);
});

export async function download(path, fallbackName) {
  const res = await api(path, { raw: true });
  if (!res.ok) { const d = await res.json().catch(() => ({})); throw new ApiError(d.error || t('Download failed'), res.status); }
  const name = (res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export async function openFile(path) {
  const res = await api(path, { raw: true });
  if (!res.ok) throw new ApiError(t('Could not open the file'), res.status);
  window.open(URL.createObjectURL(await res.blob()), '_blank', 'noopener');
}

export function downloadCSV(name, rows) {
  if (!rows.length) return false;
  const cols = Object.keys(rows[0]);
  const cell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name.endsWith('.csv') ? name : name + '.csv' });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  return true;
}

/* ---------- v1.24: Server-Sent Events over POST (assistant answers while they are written) ---------- */
// onEvent(name, data) is called for every event; resolves with the 'done' data, rejects on 'error' or a failed request.
export async function streamPost(path, body, onEvent) {
  const res = await api(path, { method: 'POST', body, raw: true });
  if (!res.ok || !/event-stream/.test(res.headers.get('content-type') || '')) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.error || 'Request failed', res.status, data.details);
  }
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ''; let done = null;
  const handle = (block) => {
    let name = 'message'; const data = [];
    for (const line of block.split('\n')) { if (line.startsWith('event:')) name = line.slice(6).trim(); else if (line.startsWith('data:')) data.push(line.slice(5).trimStart()); }
    if (!data.length) return;
    let d; try { d = JSON.parse(data.join('\n')); } catch { return; }
    if (name === 'error') throw new ApiError(d.error || 'Request failed', 500);
    if (name === 'done') done = d;
    onEvent?.(name, d);
  };
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buf += dec.decode(value, { stream: true });
    let i; while ((i = buf.indexOf('\n\n')) >= 0) { const b = buf.slice(0, i); buf = buf.slice(i + 2); handle(b); }
  }
  if (buf.trim()) handle(buf);
  if (!done) throw new ApiError('The answer was cut off. Please try again.', 500);
  return done;
}

// Shows an already finished answer a little at a time (used when no AI provider streamed it). Returns a cancel function.
export function revealText(full, onStep, ms = 1100) {
  const words = String(full).split(/(\s+)/); if (words.length < 12) { onStep(full, true); return () => {}; }
  const step = Math.max(1, Math.ceil(words.length / (ms / 30))); let i = 0; let stop = false;
  const tick = () => { if (stop) return; i = Math.min(words.length, i + step); const last = i >= words.length; onStep(words.slice(0, i).join(''), last); if (!last) setTimeout(tick, 30); };
  tick(); return () => { stop = true; };
}
