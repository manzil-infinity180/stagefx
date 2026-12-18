/* STORM: the room darkens blue, an electric outline crackles, three lightning strikes, a white
 * flash and you are gone in falling sparks. Appear plays it in reverse: strikes, flash, you. */
import { makeNoise, type Noise } from '../noise.ts';
import { Particles } from '../particles.ts';
import { register } from '../registry.ts';
import type { SoundKit } from '../sfx.ts';
import type { FrameState, Mode, Pt, TransitionEffect, Uniforms } from '../types.ts';
import { gauss, pulse, rand, seg } from '../util.ts';

/** Midpoint-displacement lightning path. */
export function boltPath(x0: number, y0: number, x1: number, y1: number, rough = 0.22, depth = 6): Pt[] {
  let pts: Pt[] = [[x0, y0], [x1, y1]], disp = Math.hypot(x1 - x0, y1 - y0) * rough;
  for (let k = 0; k < depth; k++) {
    const nw: Pt[] = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) + 1e-6, g = gauss() * disp;
      nw.push([(ax + bx) / 2 - (dy / L) * g, (ay + by) / 2 + (dx / L) * g], pts[i]);
    }
    pts = nw;
    disp *= 0.55;
  }
  return pts;
}

export function drawBolt(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, width: number, unit = 1): void {
  const main = boltPath(x0, y0, x1, y1), paths: [Pt[], number][] = [[main, width]];
  const branches = 2 + Math.random() * 3;
  for (let b = 0; b < branches; b++) {
    const [ax, ay] = main[(main.length * rand(0.2, 0.8)) | 0];
    paths.push([boltPath(ax, ay, ax + (x1 - x0) * rand(0.15, 0.35) + gauss() * 60 * unit, ay + (y1 - y0) * rand(0.15, 0.35) + gauss() * 60 * unit, 0.22, 4), Math.max(1, width / 2)]);
  }
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [pts, wd] of paths) {
    const stroke = (col: string, lw: number, blur: number) => {
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.shadowColor = '#6fbaff'; ctx.shadowBlur = blur;
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    };
    stroke('rgba(120,190,255,0.85)', wd * 3, 30 * unit);
    stroke('#f4f8ff', wd, 10 * unit);
  }
  ctx.restore();
}

const SPARK_MOTION = (u: number) => ({ gravity: 900 * u, drag: 1.2 });

export class Storm implements TransitionEffect {
  readonly kind = 'transition';

  /** Electric hum, a crack on every strike, rolling thunder after the big one. */
  sound(k: SoundKit, mode: Mode, T: number): void {
    k.scale = 0.75;
    const strikes = (mode === 'vanish' ? [0.14, 0.27, 0.4] : [0.2, 0.32, 0.45]).map((f) => f * T);
    k.tone({ at: 0, dur: strikes[2] + 0.2, gain: 0.08, freq: 60, freqEnd: 120, type: 'sawtooth', attack: 0.15 });
    strikes.forEach((at, i) => {
      const big = i === 2;
      k.noise({ at, dur: big ? 0.45 : 0.22, gain: big ? 0.75 : 0.45, type: 'highpass', freq: 1800, attack: 0.002, pan: [-0.4, 0.4, 0][i] });
      k.noise({ at: at + 0.01, dur: 0.12, gain: 0.3, freq: 5000, q: 0.8, attack: 0.002 });
    });
    const at = strikes[2] + 0.05;
    k.noise({ at, dur: 2.8, gain: 0.7, type: 'lowpass', freq: 220, freqEnd: 70, q: 0.9, attack: 0.08 });
    k.noise({ at: at + 0.4, dur: 1.8, gain: 0.35, type: 'lowpass', freq: 140, freqEnd: 60, attack: 0.3 });
  }
  name = 'storm';
  label = '⚡ Storm';
  vanish: number; appear: number;
  private noise!: Noise;
  private parts = new Particles();
  private sparked = false;
  private strikes: number[] = [];
  private target: Pt = [0, 0];

  constructor(o: { vanish?: number; appear?: number } = {}) {
    this.vanish = o.vanish ?? 2.4;
    this.appear = o.appear ?? 2.4;
  }

  private get flashAt(): number { return this.strikes[2]; }

  start(mode: Mode, s: FrameState): void {
    this.noise = makeNoise('fine', s.w, s.h);
    this.parts = new Particles();
    this.sparked = false;
    this.strikes = mode === 'vanish' ? [0.14, 0.27, 0.4] : [0.2, 0.32, 0.45];
    this.target = s.centroid();
  }

  update(t: number, mode: Mode, s: FrameState): Uniforms {
    const u = s.unit, F = this.flashAt;
    let uni: Uniforms;
    if (mode === 'vanish') {
      const gone = seg(t, F, F + 0.08), mood = seg(t, 0, 0.12) * (1 - seg(t, 0.6, 1));
      uni = { visMode: 1, d: gone * 1.1 - 0.05, edge: 0.1, noise: this.noise,
        edgeGlow: [0.45, 0.75, 1, seg(t, 0.12, 0.2) * (1 - gone) * rand(0.5, 1)], globalDark: 0.55 * mood, tint: [0.35, 0.67, 1, 0.45 * mood] };
    } else {
      const back = seg(t, F, F + 0.04), mood = seg(t, 0, 0.2) * (1 - seg(t, 0.6, 1));
      uni = { alpha: back, edgeGlow: [0.45, 0.75, 1, back * (1 - seg(t, 0.5, 0.85)) * rand(0.5, 1)], globalDark: 0.55 * mood, tint: [0.35, 0.67, 1, 0.45 * mood] };
    }
    uni.flash = pulse(t, F - 0.01, F + 0.01, F + 0.16);
    if (!this.sparked && t >= F) {
      // the body bursts into sparks at the big strike
      this.sparked = true;
      const pts = s.maskArea > 20 ? s.samplePoints(320) : Array.from({ length: 320 }, (): Pt => [this.target[0] + gauss() * 60 * u, this.target[1] + gauss() * 120 * u]);
      for (const [x, y] of pts) {
        const a = rand(0, 6.283), sp = rand(150, 700) * u;
        this.parts.add({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 200 * u, size: rand(1, 3) * u, kind: 'spark', max: rand(0.4, 1.1), color: '#f0f6ff' });
      }
    }
    this.parts.update(s, SPARK_MOTION(u));
    return uni;
  }

  draw(ctx: CanvasRenderingContext2D, t: number, _mode: Mode, s: FrameState): void {
    for (const st of this.strikes) {
      if (t < st || t >= st + 0.07) continue;
      const [tx, ty] = st === this.flashAt || s.maskArea < 20 ? s.centroid() : s.samplePoints(1)[0];
      drawBolt(ctx, rand(0.2, 0.8) * s.w, -10, tx, ty, Math.max(2, 3 * s.unit), s.unit);
    }
    this.parts.draw(ctx);
  }

  tailUpdate(s: FrameState): boolean { this.parts.update(s, SPARK_MOTION(s.unit)); return this.parts.length > 0; }
  tailDraw(ctx: CanvasRenderingContext2D): void { this.parts.draw(ctx); }
}

register('storm', (o) => new Storm(o as { vanish?: number; appear?: number }));
