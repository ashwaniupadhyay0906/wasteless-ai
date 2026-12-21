// Builds the React dashboard (web/src) into public/app/app.js with esbuild.
// Uses node_modules from the project, or NODE_PATH (e.g. a shared tools folder) when not installed locally.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extra = (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean);
let esbuild;
for (const base of [root, ...extra]) {
  try { esbuild = createRequire(path.join(base, 'x.js'))('esbuild'); break; } catch { /* try next */ }
}
if (!esbuild) { console.error('esbuild not found. Run "npm install" first.'); process.exit(1); }

const watch = process.argv.includes('--watch');
const opts = {
  entryPoints: [path.join(root, 'web/src/main.jsx')],
  bundle: true, minify: !watch, sourcemap: watch ? 'inline' : false, format: 'esm', target: ['es2020'],
  outfile: path.join(root, 'public/app/app.js'), jsx: 'automatic', loader: { '.js': 'jsx' },
  nodePaths: [path.join(root, 'node_modules'), ...extra],
  define: { 'process.env.NODE_ENV': watch ? '"development"' : '"production"' },
  legalComments: 'none', logLevel: 'info',
};
if (watch) { const ctx = await esbuild.context(opts); await ctx.watch(); console.log('watching web/src …'); }
else await esbuild.build(opts);
