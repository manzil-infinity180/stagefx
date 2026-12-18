import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: { alias: { '@stagefx/engine': fileURLToPath(new URL('./packages/engine/src/index.ts', import.meta.url)) } },
  test: { include: ['test/unit/**/*.test.ts'], environment: 'node' },
});
