import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Demo app. Model/WASM files are served from /public (vendor/...).
export default defineConfig({
  root: r('./apps/demo'),
  publicDir: r('./public'),
  base: './',
  resolve: { alias: { '@stagefx/engine': r('./packages/engine/src/index.ts'), '@stagefx/panel': r('./packages/panel/src/panel.ts') } },
  server: { port: 8123, strictPort: true, host: '127.0.0.1' },
  preview: { port: 8123, strictPort: true, host: '127.0.0.1' },
  build: { outDir: r('./dist/demo'), emptyOutDir: true, target: 'es2022' },
});
