/* Puppeteer + fake webcam helpers. Uses the locally installed Chrome (CHROME_PATH to override). */
import puppeteer, { type Browser, type Page } from 'puppeteer-core';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Snapshot, Status } from '../../packages/engine/src/index.ts';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const FAKECAM = ROOT + 'test/.cache/fakecam.y4m';
export const OUT_DIR = ROOT + 'test/output/';
/** e2e runs its own server so it never collides with `npm run dev` on 8123. */
export const E2E_PORT = 8124;
export const URL_BASE = `http://127.0.0.1:${E2E_PORT}/index.html`;
/** Fake Meet page served with Meet's real CSP + Trusted Types headers. */
export const MEET_PORT = 8126;
export const MEET_URL = `http://127.0.0.1:${MEET_PORT}/abc-defg-hij`;
export const EXTENSION = ROOT + 'test/.cache/extension/';
export const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export interface LaunchOpts {
  /** y4m file to play as the webcam; null = Chrome's built-in synthetic camera. */
  fakecam?: string | null;
  /** 'gpu' = hardware (Metal/ANGLE), 'swiftshader' = CPU software GL (CI). */
  gl?: 'gpu' | 'swiftshader';
  /** Unpacked extension folder to load (Chrome 137+ ignores --load-extension; this uses CDP). */
  extension?: string;
}

export async function launch({ fakecam = FAKECAM, gl = (process.env.STAGEFX_GL as LaunchOpts['gl']) ?? 'gpu', extension }: LaunchOpts = {}): Promise<Browser> {
  const args = [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
    '--no-first-run', '--no-default-browser-check',
    '--window-size=1400,900',
  ];
  if (fakecam) args.push(`--use-file-for-fake-video-capture=${fakecam}`);
  if (gl === 'swiftshader') args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
  else args.push('--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist');
  if (extension) return puppeteer.launch({ executablePath: CHROME, headless: true, args, protocolTimeout: 120_000, pipe: true, enableExtensions: [extension] });
  return puppeteer.launch({ executablePath: CHROME, headless: true, args, protocolTimeout: 120_000 });
}

export interface DemoPage { page: Page; errors: string[] }

export async function openDemo(browser: Browser, query = ''): Promise<DemoPage> {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text() + ' ' + (m.location()?.url ?? '')); });
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(`${URL_BASE}?autostart&${query}`);
  await page.waitForFunction('window.__stagefxReady === true || !!window.__stagefxError', { timeout: 90_000 });
  const err = await page.evaluate(() => window.__stagefxError);
  if (err) throw new Error('demo failed to start: ' + err);
  return { page, errors };
}

export const status = (page: Page): Promise<Status> => page.evaluate(() => JSON.parse(JSON.stringify(window.__stagefx!.status)));
export const snapshot = (page: Page): Promise<Snapshot> => page.evaluate(() => window.__stagefx!.snapshot());
export const act = (page: Page, action: string, effect?: string): Promise<void> =>
  page.evaluate((a, e) => window.__stagefx!.do(a as 'vanish', e), action, effect);
/** Seconds since the camera (= the fake clip) started, as measured in the page. */
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(page: Page, pred: (s: Status) => boolean, timeoutMs = 30_000): Promise<Status> {
  const t0 = Date.now();
  for (;;) {
    const s = await status(page);
    if (pred(s)) return s;
    if (Date.now() - t0 > timeoutMs) throw new Error('timeout waiting; last status ' + JSON.stringify(s));
    await sleep(50);
  }
}

export function savePng(name: string, dataUrl: string): string {
  mkdirSync(OUT_DIR, { recursive: true });
  const f = OUT_DIR + name + '.png';
  writeFileSync(f, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return f;
}

/** Mean absolute difference (0..255) between two RGBA arrays, optionally weighted by a mask. */
export function meanDiff(a: number[], b: number[], weight?: (i: number) => number): number {
  let s = 0, n = 0;
  for (let i = 0, p = 0; i < a.length; i += 4, p++) {
    const w = weight ? weight(p) : 1;
    if (!w) continue;
    s += w * (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
    n += w;
  }
  return n ? s / n : 0;
}
