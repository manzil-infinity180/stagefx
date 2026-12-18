/* CROWS: the reference effect. Red flash, colour drains, body goes to a black silhouette, breaks
 * apart along an organic noise front and every dissolved patch becomes crows and feathers flying
 * out (some straight at the lens). Appear: birds fly in from the edges along Bezier paths to points
 * on the body, the silhouette fills in dark, colour returns. */
import { makeNoise, type Noise } from '../noise.ts';
import { Particles, drawSprites, type ParticleKind, type Sprite } from '../particles.ts';
import { register } from '../registry.ts';
import type { SoundKit } from '../sfx.ts';
import type { FrameState, Mode, TransitionEffect, Uniforms } from '../types.ts';
import { gauss, pulse, rand, seg, smooth } from '../util.ts';

const INK = '#151317', FEATHER_INK = '#211f24';
const MOTION = { drag: -0.6, turb: 320 };

interface Arrival { sx: number; sy: number; tx: number; ty: number; cx: number; cy: number; ta: number; tl: number; size0: number; kind: ParticleKind; color: string; phase: number }

export interface CrowsOptions { vanish?: number; appear?: number; crows?: number; feathers?: number }

export class Crows implements TransitionEffect {
  readonly kind = 'transition';

  /** Whoosh + a flock of wing flaps + caws. Vanish: burst outwards from ~0.6 s. Appear: they converge. */
  sound(k: SoundKit, mode: Mode, T: number): void {
    const out = mode === 'vanish';
    k.scale = out ? 3 : 2.2;
    const b0 = T * (out ? 0.18 : 0.3), b1 = T * (out ? 0.62 : 0.88);
    k.noise({ at: 0, dur: 0.5, gain: 0.25, type: 'lowpass', freq: 180, freqEnd: 60, attack: 0.01 });   // the red flash "thud"
    k.noise({ at: out ? b0 - 0.15 : b0, dur: b1 - b0 + 0.6, gain: 0.35, freq: out ? 400 : 2600, freqEnd: out ? 2600 : 400, q: 0.7, attack: out ? 0.2 : 0.6 });
    const flaps = 34;
    for (let i = 0; i < flaps; i++) {
      const u = i / flaps, at = b0 + (b1 - b0 + 0.5) * (out ? Math.pow(u, 1.4) : 1 - Math.pow(1 - u, 1.4)) + Math.random() * 0.05;
      const near = out ? 1 - u * 0.6 : 0.4 + u * 0.6;
      k.noise({ at, dur: 0.07 + Math.random() * 0.05, gain: 0.22 * near, freq: 700 + Math.random() * 900, q: 1.4, attack: 0.008, pan: (Math.random() * 2 - 1) * 0.8 });
    }
    const caws = out ? [b0 + 0.05, b0 + 0.45, b0 + 0.95, b1 + 0.25] : [b0 + 0.2, b1 - 0.2];
    caws.forEach((at, i) => k.caw({ at, gain: 0.32 - i * 0.04, pitch: 0.85 + Math.random() * 0.35, dur: 0.2 + Math.random() * 0.12, pan: (Math.random() * 2 - 1) * 0.6 }));
  }
  name = 'crows';
  label = '🐦‍⬛ Crows';
  vanish: number; appear: number;
  private nCrows: number; private nFeathers: number;
  private noise!: Noise;
  private parts = new Particles();
  private prevD = -1;
  private arr: Arrival[] = [];

  constructor(o: CrowsOptions = {}) {
    this.vanish = o.vanish ?? 3.2;
    this.appear = o.appear ?? 2.8;
    this.nCrows = o.crows ?? 170;
    this.nFeathers = o.feathers ?? 380;
  }

  start(mode: Mode, s: FrameState): void {
    this.noise = makeNoise('smooth', s.w, s.h, { cells: 26 });
    this.parts = new Particles();
    this.prevD = -1;
    if (mode === 'appear') this.plan(s);
  }

  /** Spawn birds on the cells the dissolve front crossed since last frame (same noise as the GPU). */
  private spawn(s: FrameState, lo: number, hi: number): void {
    const pts = s.band(this.noise, lo, hi);
    if (!pts.length) return;
    const frac = pts.length / pts.area, u = s.unit, [cx, cy] = s.centroid();
    for (const [kind, total] of [['crow', this.nCrows], ['feather', this.nFeathers]] as const) {
      const k = Math.round(total * frac * 1.15 + Math.random() - 0.5);
      for (let i = 0; i < k; i++) {
        const [x, y] = pts[(Math.random() * pts.length) | 0];
        let dx = x - cx, dy = y - cy;
        const L = Math.hypot(dx, dy) + 1e-3;
        dx = dx / L + gauss() * 0.5;
        dy = dy / L + gauss() * 0.5;
        if (kind === 'crow') {
          const sp = rand(260, 800) * u, r = Math.random();
          // most birds fly outward; some grow fast, as if flying straight at the lens
          this.parts.add({ x, y, vx: dx * sp, vy: dy * sp - 120 * u, size: rand(10, 20) * u, kind, max: rand(0.9, 1.6), color: INK,
            grow: r < 0.55 ? 0.3 : r < 0.88 ? 0.9 : 2.2, flap: rand(13, 20) });
        } else {
          const sp = rand(80, 300) * u;
          this.parts.add({ x, y, vx: dx * sp, vy: dy * sp - 40 * u, size: rand(4, 9) * u, kind, max: rand(0.9, 1.7), color: FEATHER_INK, angv: rand(-6, 6) });
        }
      }
    }
  }

  /** Appear: plan paths from the frame edges to points on the body. */
  private plan(s: FrameState): void {
    const nc = Math.round(this.nCrows * 0.8), n = nc + Math.round(this.nFeathers / 3), u = s.unit;
    this.arr = s.samplePoints(n).map(([tx, ty], i) => {
      const side = (Math.random() * 4) | 0, r = Math.random();
      const sx = side === 0 ? -0.15 * s.w : side === 1 ? 1.15 * s.w : r * s.w;
      const sy = side === 2 ? -0.15 * s.h : side === 3 ? 1.15 * s.h : r * s.h;
      const crow = i < nc, ta = rand(0.18, 0.7);
      return { sx, sy, tx, ty, cx: (sx + tx) / 2 + gauss() * 0.25 * s.w, cy: (sy + ty) / 2 + gauss() * 0.25 * s.h,
        ta, tl: ta - rand(0.22, 0.38), size0: (crow ? rand(18, 42) : rand(7, 12)) * u, kind: crow ? 'crow' : 'feather',
        color: crow ? INK : FEATHER_INK, phase: Math.random() * 6.28 };
    });
  }

  update(t: number, mode: Mode, s: FrameState): Uniforms {
    const flash = 0.85 * pulse(t, 0, 0.04, mode === 'vanish' ? 0.16 : 0.14);
    if (mode === 'vanish') {
      const d = smooth(seg(t, 0.18, 0.62)) * 1.12 - 0.06;
      if (d > this.prevD) { this.spawn(s, this.prevD, d); this.prevD = d; }
      this.parts.update(s, { drag: MOTION.drag, turb: MOTION.turb * s.unit });
      return { visMode: 1, d, edge: 0.05, noise: this.noise, dark: smooth(seg(t, 0.08, 0.3)) * 0.93,
        desat: 0.85 * seg(t, 0.05, 0.2) * (1 - seg(t, 0.75, 1)), tint: [1, 0.15, 0.2, flash] };
    }
    const p = smooth(seg(t, 0.3, 0.88));
    return { visMode: 2, d: p * 1.12 - 0.06, edge: 0.05, noise: this.noise, dark: (1 - smooth(seg(t, 0.6, 0.97))) * 0.93,
      desat: 0.85 * seg(t, 0, 0.15) * (1 - seg(t, 0.82, 1)), tint: [1, 0.15, 0.2, flash] };
  }

  draw(ctx: CanvasRenderingContext2D, t: number, mode: Mode, s: FrameState): void {
    if (mode === 'vanish') return this.parts.draw(ctx);
    const live: Sprite[] = [];
    for (const a of this.arr) {
      const q = (t - a.tl) / (a.ta - a.tl);
      if (q <= 0 || q >= 1) continue;
      const bez = (e: number): [number, number] => {
        const m = 1 - e;
        return [m * m * a.sx + 2 * m * e * a.cx + e * e * a.tx, m * m * a.sy + 2 * m * e * a.cy + e * e * a.ty];
      };
      const e = q ** 1.6, [x, y] = bez(e), [x2, y2] = bez(Math.min(1, e + 0.02));
      a.phase += 17 * s.dt;
      live.push({ x, y, ang: Math.atan2(y2 - y, x2 - x), size: a.size0 * (1 - 0.75 * e), kind: a.kind, color: a.color, phase: a.phase });
    }
    drawSprites(ctx, live);
  }

  tailUpdate(s: FrameState): boolean {
    this.parts.update(s, { drag: MOTION.drag, turb: MOTION.turb * s.unit });
    return this.parts.length > 0;
  }
  tailDraw(ctx: CanvasRenderingContext2D): void { this.parts.draw(ctx); }
}

register('crows', (o) => new Crows(o as CrowsOptions));
