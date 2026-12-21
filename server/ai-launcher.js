// v1.06: starts the Python AI service together with the website, so `npm start` is the only command needed.
// Looks for Python in ai-service/.venv first (made by `npm run setup-ai`), then python3 / python / py.
// If the service is already running (or AI_AUTOSTART=off, or AI_SERVICE_URL points elsewhere) nothing is started.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { pingAI } from './ml/ai-client.js';

const dir = path.join(config.root, 'ai-service');
const win = process.platform === 'win32';
export const launcher = { state: 'not_started', python: null, message: '', pid: null };
let child = null, restarts = 0;

const REQUIRED = 'import starlette, uvicorn, pandas, numpy, sklearn, scipy, PIL';
export function findPython() {
  const venv = win ? path.join(dir, '.venv', 'Scripts', 'python.exe') : path.join(dir, '.venv', 'bin', 'python');
  const list = [...(fs.existsSync(venv) ? [[venv]] : []), ...(win ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']])];
  let found = null;
  for (const [cmd, ...pre] of list) {
    const v = spawnSync(cmd, [...pre, '--version'], { encoding: 'utf8', timeout: 8000, windowsHide: true });
    if (v.status !== 0) continue;
    const m = (v.stdout + v.stderr).match(/Python (\d+)\.(\d+)/);
    if (!m || +m[1] < 3 || (+m[1] === 3 && +m[2] < 10)) continue;
    found = found || { cmd, pre, version: m[0], deps: false };
    const d = spawnSync(cmd, [...pre, '-c', REQUIRED], { encoding: 'utf8', timeout: 30000, windowsHide: true, cwd: dir });
    if (d.status === 0) return { cmd, pre, version: m[0], deps: true };
  }
  return found;
}

function localPort() {
  try { const u = new URL(config.aiServiceUrl); return ['127.0.0.1', 'localhost'].includes(u.hostname) ? (u.port || '80') : null; } catch { return null; }
}

export async function startAI({ log = console.log } = {}) {
  if (process.env.AI_AUTOSTART === 'off' || !config.aiServiceUrl || config.aiServiceUrl === 'off') { launcher.state = 'disabled'; return launcher; }
  if ((await pingAI()).ok) { launcher.state = 'external'; launcher.message = 'AI service already running'; return launcher; }
  const port = localPort();
  if (!port) { launcher.state = 'remote'; launcher.message = 'AI_SERVICE_URL points to another machine'; return launcher; }
  const py = findPython();
  if (!py) { launcher.state = 'no_python'; launcher.message = 'Python 3.10+ not found'; log('  AI service: Python not found. Install Python 3.10+ and run  npm run setup-ai'); return launcher; }
  launcher.python = py.version;
  if (!py.deps) { launcher.state = 'no_packages'; launcher.message = 'Python packages missing'; log('  AI service: Python packages are missing. Run  npm run setup-ai  once'); return launcher; }
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { stopAI(); process.exit(0); });
  process.once('exit', stopAI);
  const run = () => {
    child = spawn(py.cmd, [...py.pre, '-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', port, '--log-level', 'warning'], { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    launcher.state = 'starting'; launcher.pid = child.pid;
    let err = '';
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('exit', (code) => {
      child = null; launcher.pid = null;
      if (launcher.state === 'stopping') return;
      launcher.state = 'stopped'; launcher.message = (err.trim().split('\n').pop() || `exit ${code}`).slice(0, 300);
      if (restarts++ < 3) setTimeout(run, 5000 * restarts).unref();
      else log('  AI service stopped: ' + launcher.message);
    });
  };
  run();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if ((await pingAI()).ok) { launcher.state = 'running'; launcher.message = ''; restarts = 0; log(`  AI service running (${py.version})`); return launcher; }
    if (!child) break;
  }
  if (launcher.state === 'starting' && child) {
    // v1.09: the first start on Windows (loading pandas / scikit-learn) can take longer than 20 s.
    // Keep checking in the background for 3 more minutes instead of giving up.
    log('  AI service is still starting (the first start can take a minute)…');
    let tries = 0;
    const t = setInterval(async () => {
      if (launcher.state !== 'starting' || !child || ++tries > 90) { clearInterval(t); if (launcher.state === 'starting') log('  AI service did not start: ' + (launcher.message || 'no answer')); return; }
      if ((await pingAI()).ok) { clearInterval(t); launcher.state = 'running'; launcher.message = ''; restarts = 0; log(`  AI service running (${py.version})`); }
    }, 2000);
    t.unref();
  } else if (launcher.state !== 'running') log('  AI service did not start: ' + (launcher.message || 'no answer'));
  return launcher;
}

// v1.09: what the admin pages show. "starting" while the launched service is still loading.
export async function aiLiveStatus() {
  const s = await pingAI();
  if (s.ok && launcher.state === 'starting') { launcher.state = 'running'; launcher.message = ''; }
  return { ...s, starting: !s.ok && launcher.state === 'starting', launcher: launcher.state, launcher_message: launcher.message || null };
}

export function stopAI() {
  if (!child) return;
  launcher.state = 'stopping';
  try { child.kill(); } catch { /* already gone */ }
}
