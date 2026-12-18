import { createServer, type ViteDevServer } from 'vite';
import { existsSync } from 'node:fs';
import { E2E_PORT, FAKECAM } from './helpers.ts';

let server: ViteDevServer | undefined;

export async function setup(): Promise<void> {
  if (!existsSync(FAKECAM)) throw new Error(`missing ${FAKECAM}: run "npm run fakecam" first`);
  server = await createServer({ configFile: new URL('../../vite.config.ts', import.meta.url).pathname, logLevel: 'error', server: { port: E2E_PORT, strictPort: true } });
  await server.listen();
}

export async function teardown(): Promise<void> {
  await server?.close();
}
