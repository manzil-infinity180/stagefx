/* Gesture e2e on real footage: the clip shows "hands joined at chest" at 10.1-13.5 s and again at
 * 19.1-22.5 s, with idle arm movement (near misses) in between. Expect exactly one vanish (crows,
 * the armed effect) in the first window and one appear in the second, nothing else.
 * RECORD_FIXTURES=1 also writes the sampled landmarks to test/fixtures/reference_clip.json. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import type { Browser, Page } from 'puppeteer-core';
import { ROOT, launch, openDemo } from './helpers.ts';

interface Sample { t: number; state: string; gesture: string | null; hands: { x: number; y: number }[][]; scores?: number[]; face: unknown }

describe('gestures on the reference clip', () => {
  let browser: Browser, page: Page, errors: string[];
  let samples: Sample[] = [];
  let masks: { t: number; lw: number; lh: number; data: number[] }[] = [];

  beforeAll(async () => {
    browser = await launch();
    ({ page, errors } = await openDemo(browser));
    ({ samples, masks } = await page.evaluate(async () => {
      const p = window.__stagefx!, out: Sample[] = [], masks: { t: number; lw: number; lh: number; data: number[] }[] = [];
      const maskAt = [6.0, 11.4, 16.2, 20.5];   // idle, hands together, arm swing, hands together
      let lastHands: unknown = null;
      while (p.uptime < 26) {
        if (maskAt.length && p.uptime >= maskAt[0]) {
          maskAt.shift();
          masks.push({ t: +p.uptime.toFixed(2), lw: p.vision.lw, lh: p.vision.lh, data: Array.from(p.vision.maskLow, (v) => Math.round(v * 255)) });
        }
        const hands = p.vision.hands;
        // record every new hand result (hands run every 2nd frame) plus state changes
        if (hands !== lastHands || out.at(-1)?.state !== p.status.state) {
          lastHands = hands;
          out.push({ t: +p.uptime.toFixed(3), state: p.status.state, gesture: p.status.gesture,
            hands: hands.map((h) => h.map((l) => ({ x: +l.x.toFixed(4), y: +l.y.toFixed(4) }))), scores: p.vision.handScores.map((v) => +v.toFixed(3)), face: (p as any).frame?.faceBoxNorm ?? null });
        }
        await new Promise((r) => setTimeout(r, 15));
      }
      return { samples: out, masks };
      interface Sample { t: number; state: string; gesture: string | null; hands: { x: number; y: number }[][]; scores?: number[]; face: unknown }
    }));
    if (process.env.RECORD_FIXTURES) {
      writeFileSync(ROOT + 'test/fixtures/reference_clip.json', JSON.stringify({ aspect: 16 / 9, samples }));
      writeFileSync(ROOT + 'test/fixtures/reference_masks.json', JSON.stringify(masks));
    }
  }, 120_000);
  afterAll(async () => { await browser?.close(); });

  const starts = (state: string) => samples.filter((s, i) => s.state === state && samples[i - 1]?.state !== state).map((s) => s.t);

  it('vanishes once, during the first hands-together window', () => {
    const v = starts('vanishing');
    console.log('[gestures] vanish at', v, 'appear at', starts('appearing'));
    const seen = samples.filter((s) => s.gesture).map((s) => `${s.t.toFixed(1)}:${s.gesture}`);
    console.log('[gestures] classified', seen.join(' '));
    expect(v).toHaveLength(1);
    expect(v[0]).toBeGreaterThan(10.1);
    expect(v[0]).toBeLessThan(13.5);
  });

  it('appears once, during the second window', () => {
    const a = starts('appearing');
    expect(a).toHaveLength(1);
    expect(a[0]).toBeGreaterThan(19.1);
    expect(a[0]).toBeLessThan(22.5);
  });

  it('no console errors', () => { expect(errors).toEqual([]); });
});
