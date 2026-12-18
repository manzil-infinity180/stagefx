/* Storyboard: grabs frames at chosen moments of one effect and tiles them into
 * test/output/storyboard_<fx>.jpg for review. FX=storm (default) or any effect name. */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import { OUT_DIR, act, launch, openDemo, savePng, sleep, waitFor } from './helpers.ts';
import type { Snapshot } from '../../packages/engine/src/index.ts';

const FX = process.env.FX ?? 'storm';
const MOMENTS: Record<string, { vanish: number[]; appear: number[] }> = {
  ash: { vanish: [0.2, 0.35, 0.5, 0.65, 0.8], appear: [0.3, 0.55, 0.8] },
  teleport: { vanish: [0.15, 0.3, 0.5, 0.7, 0.9], appear: [0.3, 0.55, 0.8] },
  storm: { vanish: [0.06, 0.105, 0.185, 0.265, 0.345, 0.425, 0.46, 0.555, 0.685], appear: [0.12, 0.365, 0.55] },
};

describe(`storyboard ${FX}`, () => {
  it('captures the timeline', async () => {
    const browser = await launch();
    try {
      const { page, errors } = await openDemo(browser, 'gestures=0');
      await sleep(5500);
      const m = MOMENTS[FX] ?? { vanish: [0.1, 0.3, 0.5, 0.7, 0.9], appear: [0.3, 0.6, 0.9] };
      const files: string[] = [];
      const grab = (ts: number[]) => page.evaluate(async (list) => {
        const p = window.__stagefx!, out: Snapshot[] = [];
        for (const target of list) {
          while ((p.status.state === 'vanishing' || p.status.state === 'appearing') && p.status.t < target) await new Promise((r) => setTimeout(r, 3));
          out.push(await p.snapshot());
        }
        return out.map((s) => ({ output: s.output, t: s.t, state: s.state }));
      }, ts);
      await act(page, 'vanish', FX);
      for (const [i, s] of (await grab(m.vanish)).entries()) { const f = `sb_${FX}_v${i}`; savePng(f, s.output); files.push(f); }
      await waitFor(page, (s) => s.state === 'hidden', 10_000);
      await sleep(800);
      await act(page, 'appear', FX);
      for (const [i, s] of (await grab(m.appear)).entries()) { const f = `sb_${FX}_a${i}`; savePng(f, s.output); files.push(f); }
      await waitFor(page, (s) => s.state === 'visible', 10_000);
      const cols = 4, rows = Math.ceil(files.length / cols);
      const inputs = files.flatMap((f) => ['-i', OUT_DIR + f + '.png']);
      const layout = files.map((_, i) => `${(i % cols) * 480}_${Math.floor(i / cols) * 270}`).join('|');
      const scale = files.map((_, i) => `[${i}]scale=480:270[s${i}]`).join(';');
      execFileSync(ffmpeg as unknown as string, ['-y', '-loglevel', 'error', ...inputs, '-filter_complex',
        `${scale};${files.map((_, i) => `[s${i}]`).join('')}xstack=inputs=${files.length}:layout=${layout}:fill=black`, '-frames:v', '1', '-q:v', '3', OUT_DIR + `storyboard_${FX}.jpg`]);
      void rows;
      expect(errors).toEqual([]);
    } finally { await browser.close(); }
  }, 120_000);
});
