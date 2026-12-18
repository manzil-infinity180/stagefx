/* GLITCH: RGB split, tearing, scanlines and pixelation, then the body "uploads" as cyan voxels
 * rising off screen. Appear: voxels rain back in and the picture re-assembles. */
import { makeNoise, type Noise } from '../noise.ts';
import { Particles, drawSprites, type Sprite } from '../particles.ts';
import { register } from '../registry.ts';
import type { SoundKit } from '../sfx.ts';
import type { FrameState, Mode, TransitionEffect, Uniforms } from '../types.ts';
import { gauss, rand, seg, smooth } from '../util.ts';

interface Cell { cx: number; cy: number; n: number }

/** 8 shades of cyan: a fixed palette keeps the glow sprites cached (one per colour). */
const VOXEL_COLORS = Array.from({ length: 8 }, (_, i) => { const k = i / 7; return `rgb(${(40 + 60 * k) | 0},${(200 + 50 * k) | 0},255)`; });
const voxelColor = (): string => VOXEL_COLORS[(Math.random() * VOXEL_COLORS.length) | 0];

export class Glitch implements TransitionEffect {
  readonly kind = 'transition';

  /** Bit-crushed blips and static; the upload is a rising (vanish) or falling (appear) arpeggio. */
  sound(k: SoundKit, mode: Mode, T: number): void {
    k.scale = 2.8;
    const notes = [220, 277, 330, 440, 554, 660, 880, 1109, 1320, 1760];
    for (let i = 0; i < 14; i++) {
      const at = Math.random() * T * 0.35;
      k.tone({ at, dur: 0.03 + Math.random() * 0.06, gain: 0.12, freq: notes[(Math.random() * notes.length) | 0], type: 'square', crush: true, pan: Math.random() * 1.6 - 0.8 });
      if (i % 3 === 0) k.noise({ at, dur: 0.05, gain: 0.15, type: 'highpass', freq: 3000, attack: 0.001 });
    }
    const a0 = T * 0.35, a1 = T * 0.85, n = 16;
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1), f = notes[0] * Math.pow(2, (mode === 'vanish' ? u : 1 - u) * 3);
      k.tone({ at: a0 + (a1 - a0) * u, dur: 0.06, gain: 0.1, freq: f, type: 'square', crush: true });
    }
    k.tone({ at: a1, dur: 0.25, gain: 0.12, freq: mode === 'vanish' ? 1760 : 220, freqEnd: mode === 'vanish' ? 3520 : 110, type: 'sawtooth', crush: true });
  }
  name = 'glitch';
  label = '👾 Glitch';
  vanish: number; appear: number;
  private noise!: Noise;
  private parts = new Particles();
  private prevP = 0;
  private cellsAtStart: (Cell & { color: string })[] = [];

  constructor(o: { vanish?: number; appear?: number } = {}) {
    this.vanish = o.vanish ?? 2.6;
    this.appear = o.appear ?? 2.6;
  }

  start(_mode: Mode, s: FrameState): void {
    this.noise = makeNoise('block', s.w, s.h);
    this.parts = new Particles();
    this.prevP = 0;
    this.cellsAtStart = this.cells(s).map((c) => ({ ...c, color: voxelColor() }));
  }

  private get block(): number { return this.noise.block ?? 16; }

  /** Noise blocks that are inside the person. */
  private cells(s: FrameState): Cell[] {
    const nz = this.noise, B = this.block, out: Cell[] = [];
    for (let y = 0; y < nz.gh; y++) for (let x = 0; x < nz.gw; x++) {
      const cx = (x + 0.5) * B, cy = (y + 0.5) * B;
      if (s.maskAt(cx, cy) > 0.4) out.push({ cx, cy, n: nz.data[y * nz.gw + x] / 255 });
    }
    return out;
  }

  update(t: number, mode: Mode, s: FrameState): Uniforms {
    const u = s.unit, B = this.block;
    if (mode === 'vanish') {
      const amt = seg(t, 0, 0.15) * (1 - seg(t, 0.85, 1)), pix = smooth(seg(t, 0.2, 0.45)), p = smooth(seg(t, 0.35, 0.85)) * 1.05;
      if (p > this.prevP) {
        for (const c of this.cells(s)) if (c.n <= p && c.n > this.prevP)
          this.parts.add({ x: c.cx, y: c.cy, vx: gauss() * 30 * u, vy: -rand(250, 650) * u, size: B * 0.9, kind: 'square', max: rand(0.6, 1.2), color: voxelColor(), ang: 0, glow: 8 * u });
        this.prevP = p;
      }
      this.parts.update(s);
      return { visMode: 1, d: p, edge: 0.002, noise: this.noise, pixel: 1 + pix * (B - 1), split: amt * 14 * u, slice: amt,
        personTint: [0.24, 0.9, 1, 0.35 * amt], scan: amt };
    }
    const amt = seg(t, 0, 0.1) * (1 - seg(t, 0.75, 1)), pix = 1 - smooth(seg(t, 0.6, 0.85));
    this.parts.update(s);
    return { visMode: 2, d: (t - 0.12) / 0.55 + 0.001, edge: 0.002, noise: this.noise, pixel: 1 + pix * (B - 1), split: amt * 14 * u, slice: amt,
      personTint: [0.24, 0.9, 1, 0.35 * amt], scan: amt };
  }

  draw(ctx: CanvasRenderingContext2D, t: number, mode: Mode, s: FrameState): void {
    if (mode === 'appear') {
      // each voxel lands exactly when its block's noise value lets the person back in
      const fall = 0.22, B = this.block, live: Sprite[] = [];
      for (const c of this.cellsAtStart) {
        const ta = 0.12 + 0.55 * c.n, q = (t - (ta - fall)) / fall;
        if (q > 0 && q < 1) live.push({ x: c.cx, y: c.cy - (1 - q * q) * 500 * s.unit, ang: 0, size: B * 0.9, kind: 'square', color: c.color, glow: 8 * s.unit });
      }
      drawSprites(ctx, live);
    }
    this.parts.draw(ctx);
  }

  tailUpdate(s: FrameState): boolean { this.parts.update(s); return this.parts.length > 0; }
  tailDraw(ctx: CanvasRenderingContext2D): void { this.parts.draw(ctx); }
}

register('glitch', (o) => new Glitch(o as { vanish?: number; appear?: number }));
