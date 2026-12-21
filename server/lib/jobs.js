// v1.21: background job runs and host samples for the Monitoring page (kept in memory, nothing personal)
import os from 'node:os';
import fs from 'node:fs';
import { config } from '../config.js';

const jobs = new Map();
export function recordJob(name, ok, ms, error) {
  const j = jobs.get(name) || { name, runs: 0, fails: 0 };
  j.runs++; if (!ok) j.fails++;
  Object.assign(j, { last_at: new Date().toISOString(), last_ok: ok, last_ms: ms, last_error: ok ? null : String(error || '').slice(0, 200) });
  jobs.set(name, j);
}
export const jobList = () => [...jobs.values()].sort((a, b) => a.name.localeCompare(b.name));

const samples = [];
let lastCpu = process.cpuUsage(), lastAt = Date.now();
export function sampleHost() {
  const now = Date.now(), cpu = process.cpuUsage(lastCpu);
  const cpuPct = Math.min(100, ((cpu.user + cpu.system) / 1000 / Math.max(1, now - lastAt)) * 100 / Math.max(1, os.cpus().length));
  lastCpu = process.cpuUsage(); lastAt = now;
  let disk = null;
  try { const st = fs.statfsSync(config.uploadDir && fs.existsSync(config.uploadDir) ? config.uploadDir : process.cwd()); disk = { total: st.blocks * st.bsize, free: st.bavail * st.bsize }; } catch { /* not available on this system */ }
  samples.push({ at: new Date(now).toISOString(), cpu_pct: Math.round(cpuPct * 10) / 10, load1: Math.round(os.loadavg()[0] * 100) / 100,
    rss_mb: Math.round(process.memoryUsage().rss / 1048576), sys_free_mb: Math.round(os.freemem() / 1048576), sys_total_mb: Math.round(os.totalmem() / 1048576),
    disk_used_pct: disk && disk.total ? Math.round((1 - disk.free / disk.total) * 1000) / 10 : null });
  if (samples.length > 120) samples.shift();
}
export const hostSamples = () => samples.slice();
