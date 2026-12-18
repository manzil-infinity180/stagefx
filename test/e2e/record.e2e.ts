/* RECORD_VIDEO=1: records the processed output track (what the meeting would receive) while
 * crows, storm and glitch play on the reference clip -> test/output/stagefx-phase1.mp4 */
import { describe, it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { OUT_DIR, act, launch, openDemo, sleep, waitFor } from './helpers.ts';

describe.skipIf(!process.env.RECORD_VIDEO)('record demo video', () => {
  it('records crows, storm, glitch', async () => {
    const browser = await launch();
    try {
      const { page } = await openDemo(browser, 'gestures=0');
      await page.evaluate(() => {
        const rec = new MediaRecorder(new MediaStream([window.__stagefx!.output]), { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 6e6 });
        const chunks: Blob[] = [];
        rec.ondataavailable = (e) => chunks.push(e.data);
        rec.start(250);
        (window as any).__rec = { rec, chunks };
      });
      await sleep(4800);
      for (const fx of ['crows', 'storm', 'glitch']) {
        await act(page, 'vanish', fx);
        await waitFor(page, (s) => s.state === 'hidden', 10_000);
        await sleep(900);
        await act(page, 'appear');
        await waitFor(page, (s) => s.state === 'visible', 10_000);
        await sleep(500);
      }
      const b64 = await page.evaluate(async () => {
        const { rec, chunks } = (window as any).__rec as { rec: MediaRecorder; chunks: Blob[] };
        await new Promise((r) => { rec.onstop = r; rec.stop(); });
        const buf = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer());
        let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return btoa(s);
      });
      mkdirSync(OUT_DIR, { recursive: true });
      writeFileSync(OUT_DIR + 'stagefx-phase1.webm', Buffer.from(b64, 'base64'));
      const ff = createRequire(import.meta.url)('ffmpeg-static') as string;
      execFileSync(ff, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '4.4', '-i', OUT_DIR + 'stagefx-phase1.webm', '-r', '30', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', OUT_DIR + 'stagefx-phase1.mp4']);
    } finally { await browser.close(); }
  }, 120_000);
});
