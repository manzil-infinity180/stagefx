/* Phase 2: the real extension on a fake Meet page that sends Meet's CSP + Trusted Types headers.
 * Checks the virtual "StageFX Camera" device, effects, hotkeys, sound mixed into the call's mic,
 * stop/switch lifecycle, and that nothing trips the page's security policy. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'puppeteer-core';
import type { Status } from '../../packages/engine/src/index.ts';
import { EXTENSION, MEET_URL, launch, sleep } from './helpers.ts';

declare global {
  interface Window { __fakeMeetReady?: boolean; __csp: string[]; __call?: MediaStream; __level?: () => number[] }
}

const st = (page: Page): Promise<Status | null> => page.evaluate(() => (window.__stagefx ? JSON.parse(JSON.stringify(window.__stagefx.status)) : null));
async function until(page: Page, pred: (s: Status) => boolean, ms = 20_000): Promise<Status> {
  const t0 = Date.now();
  for (;;) {
    const s = await st(page);
    if (s && pred(s)) return s;
    if (Date.now() - t0 > ms) throw new Error('timeout; last status ' + JSON.stringify(s && { state: s.state, fps: s.fps, error: s.error }));
    await sleep(100);
  }
}
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];

describe('Google Meet extension (fake Meet page with Meet\'s security headers)', () => {
  let browser: Browser, page: Page;
  const errors: string[] = [];

  beforeAll(async () => {
    browser = await launch({ extension: EXTENSION });
    page = await browser.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.evaluateOnNewDocument(() => {
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    await page.goto(MEET_URL);
    await page.waitForFunction(() => window.__fakeMeetReady === true);
  }, 60_000);
  afterAll(async () => { await browser?.close(); });

  it('the page really enforces Trusted Types (so this test means something)', async () => {
    const r = await page.evaluate(() => { try { document.createElement('script').src = 'https://example.com/x.js'; return 'allowed'; } catch { return 'blocked'; } });
    expect(r).toBe('blocked');
    // that deliberate violation is not ours
    errors.length = 0;
    await page.evaluate(() => { window.__csp.length = 0; });
  });

  it('lists "StageFX Camera" next to the real camera', async () => {
    const devs = await page.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).map((d) => JSON.parse(JSON.stringify(d))));
    const cams = devs.filter((d: MediaDeviceInfo) => d.kind === 'videoinput');
    expect(cams.length).toBeGreaterThanOrEqual(2);
    expect(cams.at(-1)).toEqual({ deviceId: 'stagefx', groupId: 'stagefx', kind: 'videoinput', label: 'StageFX Camera' });
    expect(await page.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).at(-1) instanceof MediaDeviceInfo)).toBe(true);
  });

  it('a normal camera request is untouched', async () => {
    const r = await page.evaluate(async () => {
      const s = await navigator.mediaDevices.getUserMedia({ video: true });
      const t = s.getVideoTracks()[0], out = { label: t.label, id: t.getSettings().deviceId, hooked: !!window.__stagefx };
      t.stop();
      return out;
    });
    expect(r.label).not.toBe('StageFX Camera');
    expect(r.id).not.toBe('stagefx');
    expect(r.hooked).toBe(false);
  });

  it('picking StageFX Camera gives a processed track that looks like a camera, under Meet\'s CSP', async () => {
    const r = await page.evaluate(async () => {
      const s = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: 'stagefx' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true });
      window.__call = s;
      (document.getElementById('self') as HTMLVideoElement).srcObject = s;
      const t = s.getVideoTracks()[0];
      return { label: t.label, settings: t.getSettings(), audio: s.getAudioTracks().length, hooked: !!window.__stagefx };
    });
    expect(r.label).toBe('StageFX Camera');
    expect(r.settings.deviceId).toBe('stagefx');
    expect(r.audio).toBe(1);
    expect(r.hooked).toBe(true);
    const s = await until(page, (s) => s.fps > 15, 60_000);
    expect(s.error).toBeNull();
    expect(await page.$('#stagefx-panel')).not.toBeNull();
    // the self-view <video> actually plays our frames
    await page.waitForFunction(() => (document.getElementById('self') as HTMLVideoElement).videoWidth > 0);
    expect(await page.evaluate(() => window.__csp)).toEqual([]);
  }, 90_000);

  it('Alt+Shift+1 plays crows, and the call hears it (sound mixed into the microphone)', async () => {
    // meter on the audio track the meeting would send
    await page.evaluate(() => {
      const ctx = new AudioContext(), an = ctx.createAnalyser();
      an.fftSize = 2048;
      ctx.createMediaStreamSource(window.__call!).connect(an);
      const buf = new Float32Array(an.fftSize), levels: number[] = [];
      setInterval(() => { an.getFloatTimeDomainData(buf); let e = 0; for (const v of buf) e += v * v; levels.push(Math.sqrt(e / buf.length)); }, 50);
      window.__level = () => levels.splice(0);
    });
    await sleep(1500);
    const quiet = median(await page.evaluate(() => window.__level!()));
    await page.keyboard.down('Alt'); await page.keyboard.down('Shift');
    await page.keyboard.press('Digit1');
    await page.keyboard.up('Shift'); await page.keyboard.up('Alt');
    await until(page, (s) => s.state === 'vanishing' && s.effect === 'crows', 3000);
    await page.evaluate(() => window.__level!());
    await sleep(2000);
    const loud = median(await page.evaluate(() => window.__level!()));
    console.log('[meet] call audio median rms: quiet', quiet.toFixed(4), 'during crows', loud.toFixed(4));
    expect(loud).toBeGreaterThan(Math.max(0.01, quiet * 3));
    await until(page, (s) => s.state === 'hidden', 6000);
  }, 30_000);

  it('sound "only me" keeps effect sounds out of the call', async () => {
    await page.evaluate(() => window.__stagefx!.sfx.setMode('me'));
    await page.evaluate(() => window.__level!());
    await page.keyboard.down('Alt'); await page.keyboard.down('Shift');
    await page.keyboard.press('Digit1');   // come back
    await page.keyboard.up('Shift'); await page.keyboard.up('Alt');
    await until(page, (s) => s.state === 'appearing', 3000);
    await sleep(1800);
    const lvl = median(await page.evaluate(() => window.__level!()));
    console.log('[meet] call audio median rms with sound=me:', lvl.toFixed(4));
    expect(lvl).toBeLessThan(0.01);
    await until(page, (s) => s.state === 'visible', 6000);
    await page.evaluate(() => window.__stagefx!.sfx.setMode('everyone'));
  }, 20_000);

  it('Alt+Shift+0 panic gives the plain camera', async () => {
    await page.keyboard.down('Alt'); await page.keyboard.down('Shift');
    await page.keyboard.press('Digit0');
    await page.keyboard.up('Shift'); await page.keyboard.up('Alt');
    await until(page, (s) => s.passthrough, 2000);
    await page.evaluate(() => window.__stagefx!.panic(false));
  });

  it('keyboard command (chrome://extensions/shortcuts) reaches the Meet tab', async () => {
    const sw = await (await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'), { timeout: 10_000 })).worker();
    const before = await page.evaluate(() => window.__stagefx!.status.state);
    expect(before).toBe('visible');
    expect(await sw!.evaluate(() => (globalThis as unknown as { stagefxRun: (c: string) => Promise<number> }).stagefxRun('fx-teleport'))).toBeGreaterThan(0);
    await page.waitForFunction(() => window.__stagefx!.status.state === 'hidden', { timeout: 10_000 });
    expect(await page.evaluate(() => window.__stagefx!.status.effect)).toBe('teleport');
    await sw!.evaluate(() => (globalThis as unknown as { stagefxRun: (c: string) => Promise<number> }).stagefxRun('vanish'));
    await page.waitForFunction(() => window.__stagefx!.status.state === 'visible', { timeout: 10_000 });
    expect(await sw!.evaluate(() => (globalThis as unknown as { stagefxRun: (c: string) => Promise<number> }).stagefxRun('rm -rf'))).toBe(0);
  }, 60_000);

  it('asking again (pre-join -> join) reuses the running pipeline; the camera stops after the last track', async () => {
    const r = await page.evaluate(async () => {
      const first = window.__stagefx!, input = (first as unknown as { input: MediaStreamTrack }).input;
      const s = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: 'stagefx' } } });
      const t = s.getVideoTracks()[0];
      const reused = { same: window.__stagefx === first, running: first.status.state !== 'stopped', label: t.label, live: t.readyState };
      // Meet stops the preview's track; the call's track keeps going
      document.querySelectorAll('video').forEach((v) => (v.srcObject as MediaStream | null)?.getVideoTracks().forEach((x) => x.stop()));
      await new Promise((r) => setTimeout(r, 3000));
      const afterPreview = { state: first.status.state, live: t.readyState, camera: input.readyState };
      t.stop();
      await new Promise((r) => setTimeout(r, 3200));
      return { reused, afterPreview, after: first.status.state, camera: input.readyState, hook: !!window.__stagefx, panel: !!document.getElementById('stagefx-panel') };
    });
    expect(r).toEqual({
      reused: { same: true, running: true, label: 'StageFX Camera', live: 'live' },
      afterPreview: { state: 'visible', live: 'live', camera: 'live' },
      after: 'stopped', camera: 'ended', hook: false, panel: false,
    });
  }, 60_000);

  it('no errors and no security-policy violations', async () => {
    console.log('[meet] errors', JSON.stringify(errors), JSON.stringify(await page.evaluate(() => window.__csp)));
    expect(await page.evaluate(() => window.__csp)).toEqual([]);
    expect(errors).toEqual([]);
  });
});
