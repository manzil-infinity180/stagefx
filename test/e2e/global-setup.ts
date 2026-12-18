import { createServer, type ViteDevServer } from 'vite';
import { createServer as createHttp, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { E2E_PORT, FAKECAM, MEET_PORT, ROOT } from './helpers.ts';

let server: ViteDevServer | undefined;
let meet: Server | undefined;

/* Headers copied from https://meet.google.com/<code> (2026-12-18): Trusted Types required, nonce +
 * strict-dynamic, and a script allowlist. Our content scripts and extension files must work under these. */
function meetHeaders(nonce: string): Record<string, string | string[]> {
  return {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': [
      "require-trusted-types-for 'script'",
      `script-src 'report-sample' 'nonce-${nonce}' 'unsafe-inline' 'unsafe-eval' 'strict-dynamic' https: http:;object-src 'none';base-uri 'self'`,
      "script-src 'unsafe-inline' 'unsafe-eval' blob: data: 'self' https://apis.google.com https://ssl.gstatic.com https://www.google.com https://www.gstatic.com",
    ],
    'cross-origin-opener-policy': 'unsafe-none',
    'cross-origin-resource-policy': 'same-site',
  };
}
const MEET_PAGE = (nonce: string) => `<!doctype html><html><head><title>Fake Meet</title></head>
<body style="background:#202124;color:#fff;font:14px sans-serif"><h1>Fake Meet</h1><video id="self" autoplay muted playsinline width="640" height="360"></video>
<script nonce="${nonce}">window.__fakeMeetReady = true;</script></body></html>`;

export async function setup(): Promise<void> {
  if (!existsSync(FAKECAM)) throw new Error(`missing ${FAKECAM}: run "npm run fakecam" first`);
  server = await createServer({ configFile: new URL('../../vite.config.ts', import.meta.url).pathname, logLevel: 'error', server: { port: E2E_PORT, strictPort: true } });
  await server.listen();
  // the extension, built with an extra match for http://127.0.0.1/* (and the fake Meet page)
  execFileSync(process.execPath, [ROOT + 'scripts/build-extension.ts', '--test'], { stdio: 'ignore' });
  meet = createHttp((req, res) => {
    const nonce = randomBytes(16).toString('base64');
    if (req.url === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    res.writeHead(200, meetHeaders(nonce));
    res.end(MEET_PAGE(nonce));
  });
  await new Promise<void>((r) => meet!.listen(MEET_PORT, '127.0.0.1', r));
}

export async function teardown(): Promise<void> {
  await server?.close();
  await new Promise((r) => (meet ? meet.close(r) : r(undefined)));
}
