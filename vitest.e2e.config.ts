import { defineConfig } from 'vitest/config';

// End-to-end: real Chrome + fake webcam (test/.cache/fakecam.y4m), driven by Puppeteer.
export default defineConfig({
  test: {
    include: ['test/e2e/**/*.e2e.ts'],
    environment: 'node',
    testTimeout: 180_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    globalSetup: ['test/e2e/global-setup.ts'],
  },
});
