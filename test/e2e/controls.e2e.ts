/* Controls and safety: hotkeys, panic, the crash fallback (pitfall 9) and camera shutdown. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'puppeteer-core';
import { launch, meanDiff, openDemo, sleep, snapshot, status, waitFor } from './helpers.ts';

describe('controls', () => {
  let browser: Browser, page: Page, errors: string[];
  beforeAll(async () => {
    browser = await launch();
    ({ page, errors } = await openDemo(browser, 'gestures=0'));
    await sleep(5500);   // past the empty-room part of the clip
  }, 60_000);
  afterAll(async () => { await browser?.close(); });

  it('hotkey 1 plays the first effect (crows) and again brings you back', async () => {
    await page.keyboard.press('Digit1');
    const s = await waitFor(page, (s) => s.state === 'vanishing', 3000);
    expect(s.effect).toBe('crows');
    await waitFor(page, (s) => s.state === 'hidden', 6000);
    await page.keyboard.press('Digit1');
    await waitFor(page, (s) => s.state === 'appearing', 3000);
    await waitFor(page, (s) => s.state === 'visible', 6000);
  });

  it('hotkeys are ignored while typing in a text field', async () => {
    await page.evaluate(() => { const i = document.createElement('input'); i.id = 'chat'; document.body.appendChild(i); i.focus(); });
    await page.keyboard.press('Digit2');
    await sleep(300);
    expect((await status(page)).state).toBe('visible');
    await page.evaluate(() => { document.getElementById('chat')!.remove(); });
  });

  it('panic (0) switches to the plain camera mid-effect, 0 again re-enables effects', async () => {
    await page.keyboard.press('Digit2');                       // storm
    await waitFor(page, (s) => s.state === 'vanishing', 3000);
    await page.keyboard.press('Digit0');
    const s = await waitFor(page, (s) => s.passthrough, 2000);
    expect(s.state).toBe('visible');
    const snap = await snapshot(page);
    expect(meanDiff(snap.inLow, snap.outLow)).toBeLessThan(2);
    await page.keyboard.press('Digit0');
    await waitFor(page, (s) => !s.passthrough, 2000);
  });

  it('picking an effect while panicked ends panic and plays it (no dead keys)', async () => {
    await page.keyboard.press('Digit0');
    await waitFor(page, (s) => s.passthrough, 2000);
    await page.keyboard.press('Digit1');
    const s = await waitFor(page, (s) => !s.passthrough && s.state === 'vanishing', 3000);
    expect(s.effect).toBe('crows');
    await waitFor(page, (s) => s.state === 'hidden', 6000);
    await page.keyboard.press('Digit1');
    await waitFor(page, (s) => s.state === 'visible', 8000);
  });

  it('panel has a mirror button that flips only the preview', async () => {
    const before = await page.$eval('#stage', (e) => e.classList.contains('mirror'));
    await page.click('#stagefx-panel [data-a=mirror]');
    expect(await page.$eval('#stage', (e) => e.classList.contains('mirror'))).toBe(!before);
    await page.keyboard.press('KeyM');
    expect(await page.$eval('#stage', (e) => e.classList.contains('mirror'))).toBe(before);
  });

  it('an effect that throws never breaks the camera: plain frames keep flowing, then passthrough', async () => {
    await page.evaluate(() => { const fx = window.__stagefx!.engine.fx.glitch as unknown as { update: () => never }; fx.update = () => { throw new Error('boom (test)'); }; });
    await page.keyboard.press('Digit3');
    const s = await waitFor(page, (s) => s.passthrough, 3000);
    expect(s.error).toContain('boom');
    const f0 = (await snapshot(page)).frameNo;
    await sleep(500);
    const snap = await snapshot(page);
    expect(meanDiff(snap.inLow, snap.outLow)).toBeLessThan(2);
    expect((await status(page)).fps).toBeGreaterThan(5);
    expect(snap.frameNo).toBe(f0);   // passthrough skips the effect pipeline entirely
    // the only console errors are the 3 reported frame failures
    expect(errors.length).toBe(3);
    expect(errors.every((e) => e.includes('[StageFX] frame failed'))).toBe(true);
    errors.length = 0;
  });

  it('stopping the output track stops the real camera', async () => {
    const r = await page.evaluate(async () => {
      const p = window.__stagefx! as unknown as { output: MediaStreamTrack; input: MediaStreamTrack; running: boolean };
      p.output.stop();
      await new Promise((r) => setTimeout(r, 200));
      return { input: p.input.readyState, running: p.running };
    });
    expect(r).toEqual({ input: 'ended', running: false });
    expect(errors).toEqual([]);
  });
});
