/* ASH: a fiery front burns across you; its edge glows orange and you crumble into glowing embers
 * and grey ash that drift up and away. Appear: you re-form from the fire, embers rising off you. */
import { makeNoise, type Noise } from '../noise.ts';
import { Particles } from '../particles.ts';
import { register } from '../registry.ts';
import type { SoundKit } from '../sfx.ts';
import type { FrameState, Mode, Pt, TransitionEffect, Uniforms } from '../types.ts';
import { rand, seg, smooth } from '../util.ts';

const EMBER = ['#ffd27a', '#ffb347', '#ff8a2a', '#ff6a1a'];
const MOTION = (u: number) => ({ turb: 160 * u, drag: 0.4, gravity: -40 * u });

export class Ash implements TransitionEffect {
  readonly kind = 'transition';
  name = 'ash';
  label = '🔥 Ash';
  vanish: number; appear: number;
  private noise!: Noise;
  private parts = new Particles();
  private prevD = -1;

  constructor(o: { vanish?: number; appear?: number } = {}) {
    this.vanish = o.vanish ?? 2.8;
    this.appear = o.appear ?? 2.4;
  }

  start(mode: Mode, s: FrameState): void {
    this.noise = makeNoise('smooth', s.w, s.h, { cells: 40 });
    this.parts = new Particles();
    this.prevD = mode === 'vanish' ? -1 : 2;
  }

  /** Whoosh of flame, crackling pops, a sizzle as the ash lifts. */
  sound(k: SoundKit, mode: Mode, T: number): void {
    k.scale = 2.3;
    const a = T * (mode === 'vanish' ? 0.12 : 0.15), b = T * (mode === 'vanish' ? 0.75 : 0.85);
    k.noise({ at: 0, dur: 0.6, gain: 0.3, type: 'lowpass', freq: 250, freqEnd: 900, attack: 0.15 });                 // ignition
    k.noise({ at: a, dur: b - a + 0.6, gain: 0.28, freq: 500, freqEnd: 1400, q: 0.6, attack: 0.25 });               // flame roar
    for (let t = a; t < b + 0.3; t += rand(0.02, 0.08))                                                              // crackle
      k.noise({ at: t, dur: rand(0.008, 0.025), gain: rand(0.1, 0.35), freq: rand(1500, 5000), q: 2, attack: 0.001, pan: rand(-0.8, 0.8) });
    k.noise({ at: b - 0.3, dur: 1.2, gain: 0.12, type: 'highpass', freq: 5000, attack: 0.3 });                        // sizzle
  }

  private emit(pts: Pt[], scale: number, u: number): void {
    for (let i = 0; i < Math.min(pts.length, Math.round(900 * scale)); i++) {
      const [x, y] = pts[(Math.random() * pts.length) | 0], hot = Math.random() < 0.7;
      this.parts.add({ x, y, vx: rand(20, 160) * u, vy: -rand(40, 220) * u, size: (hot ? rand(2, 4.5) : rand(3, 7)) * u, kind: hot ? 'dot' : 'square',
        max: rand(0.8, 2.0), color: hot ? EMBER[(Math.random() * EMBER.length) | 0] : '#3a3633', glow: hot ? 9 * u : 0, angv: rand(-5, 5) });
    }
  }

  update(t: number, mode: Mode, s: FrameState): Uniforms {
    const vanish = mode === 'vanish';
    const p = vanish ? smooth(seg(t, 0.12, 0.75)) : smooth(seg(t, 0.15, 0.85)), d = p * 1.12 - 0.06;
    const lo = vanish ? this.prevD : d, hi = vanish ? d : this.prevD;
    if (hi > lo) { const b = s.band(this.noise, lo, hi); this.emit(b, b.length / Math.max(1, b.area), s.unit); }
    this.prevD = d;
    this.parts.update(s, MOTION(s.unit));
    const heat = vanish ? seg(t, 0.05, 0.2) * (1 - seg(t, 0.8, 1)) : seg(t, 0, 0.15) * (1 - seg(t, 0.85, 1));
    return { visMode: vanish ? 1 : 2, d, edge: 0.03, noise: this.noise, burn: [1, 0.45, 0.1, 1.4 * heat], dark: 0.35 * heat, desat: 0.25 * heat,
      globalDark: 0.25 * heat, tint: [1, 0.55, 0.3, 0.18 * heat] };
  }

  draw(ctx: CanvasRenderingContext2D): void { this.parts.draw(ctx); }
  tailUpdate(s: FrameState): boolean { this.parts.update(s, MOTION(s.unit)); return this.parts.length > 0; }
  tailDraw(ctx: CanvasRenderingContext2D): void { this.parts.draw(ctx); }
}

register('ash', (o) => new Ash(o as { vanish?: number; appear?: number }));
