// v1.06: one-time setup of the Python AI service.  Run:  npm run setup-ai
// Creates ai-service/.venv and installs the packages from ai-service/requirements.txt.
// After this, `npm start` starts the AI service automatically.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'ai-service');
const win = process.platform === 'win32';
const venvPy = win ? path.join(dir, '.venv', 'Scripts', 'python.exe') : path.join(dir, '.venv', 'bin', 'python');
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: 'inherit', cwd: dir, windowsHide: true, ...opts });

function systemPython() {
  // v1.10: prefer a well-supported Python (3.12, 3.13, 3.11) when several are installed; the newest
  // releases sometimes lack ready-made packages for a while
  const list = win ? [['py', '-3.12'], ['py', '-3.13'], ['py', '-3.11'], ['py', '-3'], ['python'], ['python3']]
    : [['python3.12'], ['python3.13'], ['python3.11'], ['python3'], ['python']];
  for (const [cmd, ...pre] of list) {
    const v = spawnSync(cmd, [...pre, '--version'], { encoding: 'utf8', windowsHide: true });
    const m = v.status === 0 && (v.stdout + v.stderr).match(/Python (\d+)\.(\d+)/);
    if (m && (+m[1] > 3 || (+m[1] === 3 && +m[2] >= 10))) return { cmd, pre, version: m[0] };
  }
  return null;
}

const py = systemPython();
if (!py) {
  console.error('\n  Python 3.10 or newer was not found.\n  Install it from https://www.python.org/downloads/ (on Windows tick "Add python.exe to PATH"), open a new window and run  npm run setup-ai  again.\n');
  process.exit(1);
}
console.log(`\n  Using ${py.version}`);
if (!fs.existsSync(venvPy)) {
  console.log('  Creating ai-service/.venv …');
  if (run(py.cmd, [...py.pre, '-m', 'venv', '.venv']).status !== 0) { console.error('  Could not create the virtual environment.'); process.exit(1); }
}
console.log('  Installing packages (this takes a few minutes the first time) …');
run(venvPy, ['-m', 'pip', 'install', '--upgrade', 'pip'], { stdio: 'ignore' });
let ok = run(venvPy, ['-m', 'pip', 'install', '-r', 'requirements.txt']).status === 0;
if (!ok) {
  // uharfbuzz (better Hindi shaping in PDFs) is optional and does not build everywhere
  console.log('\n  Retrying without the optional package uharfbuzz …');
  const req = fs.readFileSync(path.join(dir, 'requirements.txt'), 'utf8').split(/\r?\n/).filter((l) => l.trim() && !/^uharfbuzz/i.test(l));
  ok = run(venvPy, ['-m', 'pip', 'install', ...req]).status === 0;
}
// v1.10: check each package on its own and show the real error (before, a failed import was hidden)
const NEEDED = ['starlette', 'uvicorn', 'pandas', 'numpy', 'sklearn', 'scipy', 'PIL'];
const OPTIONAL = { cv2: 'Remove text on slide photos', docx: 'Word files in AI Studio', pptx: 'PowerPoint files in AI Studio', reportlab: 'PDF files', matplotlib: 'charts in reports', openpyxl: 'Excel files' };
const tryImport = (m) => spawnSync(venvPy, ['-c', `import ${m}`], { encoding: 'utf8', cwd: dir, windowsHide: true });
const lastLine = (r) => ((r.stderr || r.stdout || '').trim().split(/\r?\n/).pop() || `exit code ${r.status}`).slice(0, 300);
const broken = NEEDED.map((m) => [m, tryImport(m)]).filter(([, r]) => r.status !== 0);
for (const [m, why] of Object.entries(OPTIONAL)) {
  const r = tryImport(m);
  if (r.status !== 0) console.log(`  (optional) ${m} is not working, so ${why} will be unavailable: ${lastLine(r)}`);
}
if (broken.length) {
  console.error('\n  These required packages did not load:');
  for (const [m, r] of broken) console.error(`   - ${m}: ${lastLine(r)}`);
  const v = py.version.match(/(\d+)\.(\d+)/);
  if (!ok) console.error('\n  pip reported an error above. Check your internet connection and run  npm run setup-ai  again.');
  if (v && +v[2] >= 14) console.error(`\n  You are using ${py.version}, which is very new; some packages may not support it yet.\n  Install Python 3.12 from https://www.python.org/downloads/ (keep 3.14 if you like), then run:\n    rmdir /s /q ai-service\\.venv   (Mac/Linux: rm -rf ai-service/.venv)\n    npm run setup-ai`);
  console.error('');
  process.exit(1);
}
if (!ok) console.log('\n  pip reported a problem with an optional package; the AI service can still run.');
console.log('\n  AI service is ready. Start everything with:  npm start\n');
