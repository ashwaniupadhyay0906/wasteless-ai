// Calls the Python AI service. Returns null (never throws) when it is unreachable or errors,
// so callers can fall back to the built-in JavaScript model.
import { config } from '../config.js';

const status = { ok: null, checked_at: null, info: null, last_error: null };
export const aiStatus = () => ({ ...status, url: config.aiServiceUrl });

export async function callAI(path, body, timeoutMs = 60e3) {
  if (!config.aiServiceUrl || config.aiServiceUrl === 'off') return null;
  try {
    const res = await fetch(config.aiServiceUrl + path, {
      method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => null);
    // v1.09: any answer below 500 means the service is up (a 400 for one bad image must not mark it offline)
    status.ok = res.status < 500; status.checked_at = new Date().toISOString();
    if (!res.ok) { status.last_error = data?.error || `HTTP ${res.status}`; return null; }
    return data;
  } catch (e) {
    status.ok = false; status.checked_at = new Date().toISOString(); status.last_error = e.name === 'TimeoutError' ? 'timeout' : 'not reachable';
    return null;
  }
}
export async function pingAI() { status.info = await callAI('/health', null, 3000); return aiStatus(); }
