/* Fake-webcam e2e for each transition effect (section 11.2):
 *  (a) mid-vanish frames differ strongly from the input
 *  (b) hidden frames match the empty room inside the person region
 *  (c) after appear, frames match the input again
 *  (d) no errors in the console
 * Saves 6 frames per effect to test/output/ for the contact sheet. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'puppeteer-core';
import type { Snapshot } from '../../packages/engine/src/index.ts';
import { act, launch, meanDiff, openDemo, savePng, sleep, snapshot, status, waitFor } from './helpers.ts';

const EFFECTS = ['crows', 'storm', 'glitch', 'ash', 'teleport'] as const;
/** Mid-vanish sample points (t in 0..1) where each effect is clearly visible. */
const MID: Record<string, [number, number]> = { crows: [0.3, 0.5], storm: [0.3, 0.55], glitch: [0.4, 0.6], ash: [0.4, 0.6], teleport: [0.45, 0.65] };

/** Wait (in the page) until the running transition reaches progress t, then grab that frame. */
const snapAt = (page: Page, t: number): Promise<Snapshot> =>
  page.evaluate(async (target) => {
    const p = window.__stagefx!;
    while ((p.status.state === 'vanishing' || p.status.state === 'appearing') && p.status.t < target) await new Promise((r) => setTimeout(r, 5));
    return p.snapshot();
  }, t);
const uptime = (page: Page) => page.evaluate(() => window.__stagefx!.uptime);
async function until(page: Page, sec: number) { const u = await uptime(page); if (u < sec) await sleep((sec - u) * 1000); }

/** Person region: mask cells > 0.5 (dilated by one cell so edges count too). */
function personWeight(s: Snapshot): (i: number) => number {
  const { lw, lh, mask } = s;
  return (i) => {
    const x = i % lw, y = (i / lw) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < lw && yy < lh && mask[yy * lw + xx] > 0.5) return 1;
    }
    return 0;
  };
}

export const results: Record<string, Record<string, number>> = {};

describe.each(EFFECTS)('effect %s', (name) => {
  let browser: Browser, page: Page, errors: string[];
  const r: Record<string, number> = (results[name] = {});
  let empty: Snapshot, before: Snapshot, mid: Snapshot[], hidden: Snapshot, after: Snapshot;

  beforeAll(async () => {
    browser = await launch();
    ({ page, errors } = await openDemo(browser, 'gestures=0'));
    // clip: 0-4.5 s empty room, then the person
    await until(page, 1.5);
    empty = await snapshot(page);
    await until(page, 6.0);
    before = await snapshot(page);
    savePng(`${name}_1_before`, before.output);

    // sample fps (0.5 s windows) all through the effect, its leftover particles and the appear
    await page.evaluate(() => { const w = window as unknown as { __fps: number[] }; w.__fps = []; setInterval(() => w.__fps.push(window.__stagefx!.status.fps), 500); });
    await act(page, 'vanish', name);
    await waitFor(page, (s) => s.state === 'vanishing', 5000);
    mid = [await snapAt(page, MID[name][0]), await snapAt(page, MID[name][1])];
    savePng(`${name}_2_vanish`, mid[0].output);
    savePng(`${name}_3_vanish`, mid[1].output);
    await waitFor(page, (s) => s.state === 'hidden', 10_000);
    await sleep(2000);   // let leftover particles fly off
    hidden = await snapshot(page);
    savePng(`${name}_4_hidden`, hidden.output);

    await act(page, 'appear');
    await waitFor(page, (s) => s.state === 'appearing', 5000);
    savePng(`${name}_5_appear`, (await snapAt(page, 0.5)).output);
    await waitFor(page, (s) => s.state === 'visible', 10_000);
    await sleep(800);
    after = await snapshot(page);
    savePng(`${name}_6_after`, after.output);
    r.fps = (await status(page)).fps;
    const log = await page.evaluate(() => (window as unknown as { __fps: number[] }).__fps.slice(1));
    r.minFps = Math.min(...log);
  }, 120_000);

  afterAll(async () => { await browser?.close(); });

  it('stays smooth while the effect runs (min fps over 0.5 s windows)', () => {
    expect(r.minFps).toBeGreaterThan(process.env.STAGEFX_GL === 'swiftshader' ? 0 : 20);
  });

  it('sees the person before the effect', () => {
    r.personCells = before.mask.filter((m) => m > 0.5).length;
    expect(r.personCells).toBeGreaterThan(300);   // of 128x72 cells
    r.beforeDiff = meanDiff(before.inLow, before.outLow);
    expect(r.beforeDiff).toBeLessThan(6);          // untouched video when no effect runs
  });

  it('(a) mid-vanish frames differ strongly from the input', () => {
    for (const [k, s] of mid.entries()) {
      expect(s.state).toBe('vanishing');
      const d = meanDiff(s.inLow, s.outLow, personWeight(s));
      r[`vanishDiff${k}`] = d;
      expect(d).toBeGreaterThan(25);
    }
  });

  it('(b) hidden frames show the empty room where the person is', () => {
    expect(hidden.state).toBe('hidden');
    const w = personWeight(hidden);
    r.hiddenVsRoom = meanDiff(hidden.outLow, empty.inLow, w);
    r.hiddenVsPerson = meanDiff(hidden.outLow, hidden.inLow, w);
    expect(r.hiddenVsRoom).toBeLessThan(14);
    expect(r.hiddenVsPerson).toBeGreaterThan(r.hiddenVsRoom * 2);
  });

  it('(c) after appear the output matches the input again', () => {
    expect(after.state).toBe('visible');
    r.afterDiff = meanDiff(after.inLow, after.outLow);
    expect(r.afterDiff).toBeLessThan(6);
  });

  it('(d) no console errors', () => {
    expect(errors).toEqual([]);
  });

  afterAll(() => { console.log(`[metrics] ${name} ${JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, +v.toFixed(2)])))}`); });
});
