/* Performance at the spec's target resolution (1280x720 @ 30 fps camera, section 10): fps and
 * per-stage ms, idle and while the heaviest effect (crows, up to 1500 particles) runs.
 * Plays test/.cache/fakecam720.y4m (Chrome's built-in synthetic camera is capped at 20 fps).
 * Results go to test/output/perf-<gl>.json. STAGEFX_GL=swiftshader measures the CPU-only CI path. */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { OUT_DIR, ROOT, act, launch, openDemo, sleep, status, waitFor } from './helpers.ts';

const GL = (process.env.STAGEFX_GL as 'gpu' | 'swiftshader') ?? 'gpu';

describe(`performance 1280x720 (${GL})`, () => {
  it('keeps up with the camera', async () => {
    const browser = await launch({ fakecam: ROOT + 'test/.cache/fakecam720.y4m', gl: GL });
    try {
      const { page, errors } = await openDemo(browser, 'gestures=1&w=1280&h=720');
      await sleep(3500);   // person is in from 1.5 s
      const idle = await status(page);
      await act(page, 'vanish', 'crows');
      await waitFor(page, (s) => s.state === 'vanishing', 3000);
      let minFps = Infinity, worst = idle.timings;
      for (let i = 0; i < 10; i++) {
        await sleep(250);
        const s = await status(page);
        if (s.fps < minFps) { minFps = s.fps; worst = s.timings; }
      }
      const gpu = await page.evaluate(() => {
        const gl = window.__stagefx!.compositor.gl, d = gl.getExtension('WEBGL_debug_renderer_info');
        return d ? String(gl.getParameter(d.UNMASKED_RENDERER_WEBGL)) : '?';
      });
      const round = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +(+v).toFixed(2)]));
      const res = { gl: GL, gpu, size: `${idle.width}x${idle.height}`, idleFps: +idle.fps.toFixed(1), idleMs: round(idle.timings), effectMinFps: +minFps.toFixed(1), effectMs: round(worst) };
      console.log('[perf]', JSON.stringify(res));
      mkdirSync(OUT_DIR, { recursive: true });
      writeFileSync(OUT_DIR + `perf-${GL}.json`, JSON.stringify(res, null, 2));
      expect(idle.width).toBe(1280);
      if (GL === 'gpu') expect(idle.fps).toBeGreaterThan(25);   // swiftshader (CI, no GPU) is report-only
      expect(errors).toEqual([]);
    } finally { await browser.close(); }
  });
});
