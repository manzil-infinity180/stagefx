/* Build the MV3 extension into dist/extension (or a test build with --test).
 *   hook.js   page world (Meet's JS): engine + panel + getUserMedia hook, one classic script
 *   bridge.js isolated world: extension URL + settings
 *   popup.js  toolbar popup
 *   background.js  service worker: keyboard commands -> Meet tabs
 * MV3 content scripts can't be ES modules, so every entry is bundled as an IIFE. --test also matches
 * http://127.0.0.1/* so the e2e fake-Meet page (same CSP + Trusted Types headers as Meet) gets it. */
import { build } from 'vite';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const test = process.argv.includes('--test');
const OUT = ROOT + (test ? 'test/.cache/extension/' : 'dist/extension/');
const SRC = ROOT + 'apps/extension/';

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

for (const name of ['hook', 'bridge', 'popup', 'background']) {
  await build({
    configFile: false,
    publicDir: false,   // public/ is the website's (it has _headers, which Chrome rejects in extensions)
    logLevel: 'warn',
    resolve: { alias: { '@stagefx/engine': ROOT + 'packages/engine/src/index.ts', '@stagefx/panel': ROOT + 'packages/panel/src/panel.ts' } },
    build: {
      outDir: OUT, emptyOutDir: false, minify: !test, sourcemap: false, target: 'chrome120',
      lib: { entry: SRC + `src/${name}.ts`, formats: ['iife'], name: `StageFX_${name}`, fileName: () => `${name}.js` },
    },
  });
}

const manifest = JSON.parse(readFileSync(SRC + 'manifest.json', 'utf8'));
if (test) {
  const add = (m: string[]) => [...m, 'http://127.0.0.1/*'];
  for (const cs of manifest.content_scripts) cs.matches = add(cs.matches);
  for (const w of manifest.web_accessible_resources) w.matches = add(w.matches);
  manifest.host_permissions = add(manifest.host_permissions);
}
writeFileSync(OUT + 'manifest.json', JSON.stringify(manifest, null, 2));
cpSync(SRC + 'popup.html', OUT + 'popup.html');
cpSync(ROOT + 'public/vendor', OUT + 'vendor', { recursive: true });
// Chrome refuses to load an extension with any file or folder starting with "_"
const bad = (readdirSync(OUT, { recursive: true }) as string[]).filter((f) => f.split('/').some((part) => part.startsWith('_')));
if (bad.length) throw new Error('names starting with "_" are reserved in extensions: ' + bad.join(', '));
console.log(`extension built: ${OUT}`);
