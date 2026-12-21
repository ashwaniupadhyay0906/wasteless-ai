// WebSocket live updates with automatic reconnect
const listeners = new Set();
let ws = null, retry = 1000, stopped = false;
export function connectLive() {
  stopped = false;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws?realm=${location.pathname.startsWith('/console') ? 'admin' : 'panel'}`);
  ws.onopen = () => { retry = 1000; emit({ type: 'live', connected: true }); };
  ws.onmessage = (e) => { try { emit(JSON.parse(e.data)); } catch { /* ignore */ } };
  ws.onclose = () => { emit({ type: 'live', connected: false }); if (!stopped) setTimeout(connectLive, retry = Math.min(retry * 2, 30000)); };
}
export const stopLive = () => { stopped = true; ws?.close(); };
const emit = (ev) => listeners.forEach((fn) => fn(ev));
export function onLive(fn) { listeners.add(fn); return () => listeners.delete(fn); }
