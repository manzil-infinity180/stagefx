/* The user never steps out of frame and the camera starts with black frames (what a Mac webcam
 * does). While hidden, the area behind them must be a smooth fill from the surroundings: no black
 * patch, no baked-in person. Saves test/output/noroom_hidden.png for review. */
import { describe, expect, it } from 'vitest';
import { ROOT, act, launch, openDemo, savePng, sleep, snapshot, status, waitFor } from './helpers.ts';

const lum = (px: number[], i: number) => px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114;

describe('hidden view without a clean background', () => {
  it('fills behind the person smoothly, with no black or person-coloured patch', async () => {
    const browser = await launch({ fakecam: ROOT + 'test/.cache/fakecam_noroom.y4m' });
    try {
      const { page, errors } = await openDemo(browser, 'gestures=0');
      await sleep(3000);
      const before = await snapshot(page);
      savePng('noroom_before', before.output);
      const bg = (await status(page)).background;
      expect(bg.behind).toBeLessThan(0.5);   // we really never saw the wall behind them
      await act(page, 'vanish', 'crows');
      await waitFor(page, (s) => s.state === 'hidden', 10_000);
      await sleep(2000);
      const hid = await snapshot(page);
      savePng('noroom_hidden', hid.output);
      // inside the person region: how much is near-black, and how much still looks like the person (dark clothes, hair)
      let n = 0, black = 0, personish = 0;
      for (let i = 0; i < hid.mask.length; i++) {
        if (hid.mask[i] <= 0.5) continue;
        n++;
        const L = lum(hid.outLow, i);
        if (L < 35) black++;
        if (Math.abs(L - lum(hid.inLow, i)) < 12) personish++;
      }
      console.log('[noroom]', JSON.stringify({ background: bg, blackFrac: +(black / n).toFixed(3), personishFrac: +(personish / n).toFixed(3) }));
      expect(black / n).toBeLessThan(0.02);
      expect(personish / n).toBeLessThan(0.2);
      expect(errors).toEqual([]);
    } finally { await browser.close(); }
  });
});
