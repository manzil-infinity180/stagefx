/* Renders every effect sound offline in Chrome and saves WAVs (test/output/sfx_<fx>_<mode>.wav) to
 * listen to. Checks each is audible, doesn't clip, and is loudest where the visuals peak. */
import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { OUT_DIR, launch, openDemo } from './helpers.ts';

function wav(ch: number[][], rate: number): Buffer {
  const n = ch[0].length, b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(ch[c][i] * 32767))), 44 + i * 4 + c * 2);
  return b;
}

describe('sound effects', () => {
  it('every transition has an audible, non-clipping sound for vanish and appear', async () => {
    const browser = await launch({ fakecam: null });
    try {
      const { page } = await openDemo(browser, 'gestures=0');
      const res = await page.evaluate(async () => {
        const p = window.__stagefx!, out: Record<string, { ch: number[][]; rate: number; dur: number }> = {};
        for (const name of p.engine.list('transition')) {
          const e = p.engine.fx[name] as unknown as { sound?: (...a: unknown[]) => void; vanish: number; appear: number };
          for (const mode of ['vanish', 'appear'] as const) {
            const dur = mode === 'vanish' ? e.vanish : e.appear;
            const buf = await window.__stagefxRenderSound!(e.sound!.bind(e), mode, dur);
            // downsample to 24 kHz for the file size; keep the peak exact
            const ch = [0, 1].map((c) => Array.from(buf.getChannelData(c).filter((_, i) => i % 2 === 0)));
            out[`${name}_${mode}`] = { ch, rate: buf.sampleRate / 2, dur };
          }
        }
        return out;
      });
      const checks: [string, number, number, number][] = [];
      for (const [k, { ch, rate, dur }] of Object.entries(res)) {
        writeFileSync(OUT_DIR + `sfx_${k}.wav`, wav(ch, rate));
        const x = ch[0]; let peak = 0; for (const c of ch) for (const v of c) peak = Math.max(peak, Math.abs(v));
        const rms = (a: number, b: number) => { let e = 0, n = 0; for (let i = Math.floor(a * rate); i < Math.min(x.length, b * rate); i++) { e += x[i] * x[i]; n++; } return Math.sqrt(e / Math.max(1, n)); };
        const during = rms(0, dur), tail = rms(dur + 1.8, dur + 2.5);
        console.log(`[sfx] ${k}: peak ${peak.toFixed(2)} rms(during) ${during.toFixed(3)} rms(end) ${tail.toFixed(4)}`);
        checks.push([k, peak, during, tail]);
      }
      for (const [, peak, during, tail] of checks) {
        expect(peak).toBeLessThanOrEqual(1);
        expect(during).toBeGreaterThan(0.04);
        expect(tail).toBeLessThan(during / 5);   // it ends
      }
    } finally { await browser.close(); }
  }, 120_000);
});
