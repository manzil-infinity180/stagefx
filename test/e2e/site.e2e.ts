/* The production build (dist/demo) served with the security headers from public/_headers, the way
 * Cloudflare Pages serves it: the demo must start, run an effect and trip no CSP rule. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { ROOT, launch, sleep } from './helpers.ts';

const DIR = ROOT + 'dist/demo';
const PORT = 8127;
/** SITE_URL=https://stagefx.pages.dev runs the same check against the deployed site. */
const LIVE = process.env.SITE_URL;
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.data': 'application/octet-stream', '.css': 'text/css', '.tflite': 'application/octet-stream', '.binarypb': 'application/octet-stream', '.md': 'text/markdown' };

/** Headers for "/*" from _headers (enough for this site). */
function siteHeaders(): Record<string, string> {
  const out: Record<string, string> = {};
  let on = false;
  for (const line of readFileSync(join(DIR, '_headers'), 'utf8').split('\n')) {
    if (/^\S/.test(line)) on = line.trim() === '/*';
    else if (on && line.includes(':')) { const i = line.indexOf(':'); out[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  }
  delete out['Strict-Transport-Security'];   // plain http here
  out['Content-Security-Policy'] = out['Content-Security-Policy'].replace('; upgrade-insecure-requests', '');
  return out;
}

describe('production build under the site security headers', () => {
  let server: Server;
  beforeAll(async () => {
    if (LIVE) return;
    execFileSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'ignore' });
    const hdr = siteHeaders();
    server = createServer((req, res) => {
      const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0])).replace(/^(\.\.[/\\])+/, '');
      let f = join(DIR, path);
      if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
      if (!f.startsWith(DIR) || !existsSync(f)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { ...hdr, 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' });
      res.end(readFileSync(f));
    });
    await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', r));
  }, 120_000);
  afterAll(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  it('starts, runs an effect, no CSP violations or errors', async () => {
    const browser = await launch();
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.evaluateOnNewDocument(() => {
        (window as unknown as { __csp: string[] }).__csp = [];
        document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
      });
      await page.goto(`${LIVE ?? `http://127.0.0.1:${PORT}`}/?gestures=0`);
      // impatient user: several clicks while the models download (used to abort the WASM runtime)
      for (let i = 0; i < 3; i++) { await page.click('#go').catch(() => {}); await sleep(150); }
      await page.waitForFunction('window.__stagefxReady === true || !!window.__stagefxError', { timeout: 90_000 });
      expect(await page.evaluate(() => window.__stagefxError ?? null)).toBeNull();
      await sleep(5500);
      await page.evaluate(() => window.__stagefx!.do('vanish', 'storm'));
      await page.waitForFunction(() => window.__stagefx!.status.state === 'hidden', { timeout: 10_000 });
      expect(await page.evaluate(() => window.__stagefx!.status.fps)).toBeGreaterThan(15);
      expect(await page.$('a[href="https://github.com/manzil-infinity180/stagefx"]')).not.toBeNull();
      expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
      expect(errors).toEqual([]);
    } finally { await browser.close(); }
  }, 120_000);
});
