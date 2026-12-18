/* TELEPORT: a column of light drops on you and a glowing scanner ring sweeps down your body; above the
 * ring you are gone, below it you flicker like a hologram. Appear: the ring sweeps down and prints you
 * back in. */
import { Particles } from '../particles.ts';
import { register } from '../registry.ts';
import type { SoundKit } from '../sfx.ts';
import type { FrameState, Mode, TransitionEffect, Uniforms } from '../types.ts';
import { gauss, pulse, rand, seg, smooth } from '../util.ts';

const CYAN = 'rgba(90,220,255,', MOTION = (u: number) => ({ gravity: -260 * u, drag: 0.8 });

export class Teleport implements TransitionEffect {
  readonly kind = 'transition';
  name = 'teleport';
  label = '🛸 Teleport';
  vanish: number; appear: number;
  private parts = new Particles();
  /** Person box: x0, x1, top, bottom (px). */
  private box: [number, number, number, number] = [0, 0, 0, 0];
  private y = 0;
  private t = 0;

  constructor(o: { vanish?: number; appear?: number } = {}) {
    this.vanish = o.vanish ?? 1.9;
    this.appear = o.appear ?? 1.9;
  }

  start(_mode: Mode, s: FrameState): void {
    const { lw, lh, maskLow } = s;
    let x0 = lw, x1 = -1, y0 = lh, y1 = -1;
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) if (maskLow[y * lw + x] > 0.5) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (x1 < x0) { x0 = lw / 3; x1 = (2 * lw) / 3; y0 = 0; y1 = lh - 1; }
    this.box = [(x0 * s.w) / lw, ((x1 + 1) * s.w) / lw, (y0 * s.h) / lh - 30 * s.unit, Math.min(s.h + 30 * s.unit, ((y1 + 1) * s.h) / lh + 30 * s.unit)];
    this.parts = new Particles();
  }

  /** Power-up hum, a sweeping synth that follows the ring, shimmer, and a soft "bloop" at the end. */
  sound(k: SoundKit, mode: Mode, T: number): void {
    k.scale = 2.2;
    const a = 0.12 * T, b = 0.88 * T, up = mode === 'vanish';
    k.tone({ at: 0, dur: a + 0.2, gain: 0.08, freq: 90, freqEnd: 180, type: 'sawtooth', attack: 0.1 });
    k.tone({ at: a, dur: b - a, gain: 0.12, freq: up ? 300 : 1400, freqEnd: up ? 1400 : 300, type: 'sine', attack: 0.05 });
    k.tone({ at: a, dur: b - a, gain: 0.05, freq: up ? 600 : 2800, freqEnd: up ? 2800 : 600, type: 'triangle', attack: 0.05 });
    for (let t = a; t < b; t += 0.07) k.tone({ at: t, dur: 0.06, gain: 0.03, freq: rand(2000, 4000), type: 'sine', pan: rand(-0.6, 0.6) });
    k.noise({ at: a, dur: b - a + 0.2, gain: 0.08, freq: 800, freqEnd: 3000, q: 1.5, attack: 0.1 });
    k.tone({ at: b, dur: 0.25, gain: 0.14, freq: up ? 880 : 220, freqEnd: up ? 1760 : 440, type: 'sine', attack: 0.01 });
  }

  update(t: number, mode: Mode, s: FrameState): Uniforms {
    const [x0, x1, top, bot] = this.box, u = s.unit;
    this.t = t;
    const p = smooth(seg(t, 0.12, 0.88));
    this.y = top + (bot - top) * p;
    if (t > 0.1 && t < 0.9) {
      const cx = (x0 + x1) / 2, rx = (x1 - x0) / 2 + 30 * u;
      for (let i = 0; i < 5; i++) {
        const a = rand(0, 6.283);
        this.parts.add({ x: cx + Math.cos(a) * rx, y: this.y + Math.sin(a) * rx * 0.16, vx: gauss() * 30 * u, vy: -rand(40, 160) * u, size: rand(1.5, 3) * u, kind: 'dot', max: rand(0.4, 0.9), color: Math.random() < 0.5 ? '#7fe8ff' : '#e6fbff', glow: 8 });
      }
    }
    this.parts.update(s, MOTION(u));
    const holo = pulse(t, 0.02, 0.15, 0.9);
    // vanish: the outline fades as the ring passes, so nothing shows where you were
    const outline = mode === 'vanish' ? 1 - smooth(seg(t, 0.15, 0.45)) : 1;
    return { visMode: mode === 'vanish' ? 3 : 4, d: this.y, edge: 10 * u, personTint: [0.35, 0.9, 1, 0.45 * holo], edgeGlow: [0.4, 0.9, 1, 0.7 * holo * outline * rand(0.6, 1)],
      scan: 0.8 * holo, globalDark: 0.2 * holo };
  }

  draw(ctx: CanvasRenderingContext2D, t: number, _mode: Mode, s: FrameState): void {
    const [x0, x1, top, bot] = this.box, u = s.unit, cx = (x0 + x1) / 2, rx = (x1 - x0) / 2 + 30 * u;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // column of light from the top of the frame
    const beam = pulse(t, 0, 0.12, 0.95) * (0.75 + 0.25 * Math.sin(t * 60));
    if (beam > 0.01) {
      const g = ctx.createLinearGradient(x0 - 40 * u, 0, x1 + 40 * u, 0);
      g.addColorStop(0, `${CYAN}0)`); g.addColorStop(0.5, `${CYAN}${0.22 * beam})`); g.addColorStop(1, `${CYAN}0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x0 - 40 * u, 0, x1 - x0 + 80 * u, Math.max(this.y, top));
    }
    // the scanner ring
    if (t > 0.08 && t < 0.92) {
      const ring = Math.min(1, seg(t, 0.08, 0.14) * (1 - seg(t, 0.86, 0.92)) * 1.2);
      for (const [a, wd] of [[0.15, 16], [0.4, 6], [1, 2]] as const) {
        ctx.strokeStyle = `${a === 1 ? 'rgba(235,252,255,' : CYAN}${a * ring})`;
        ctx.lineWidth = wd * u;
        ctx.beginPath(); ctx.ellipse(cx, this.y, rx, rx * 0.16, 0, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.restore();
    void bot;
    this.parts.draw(ctx);
  }

  tailUpdate(s: FrameState): boolean { this.parts.update(s, MOTION(s.unit)); return this.parts.length > 0; }
  tailDraw(ctx: CanvasRenderingContext2D): void { this.parts.draw(ctx); }
}

register('teleport', (o) => new Teleport(o as { vanish?: number; appear?: number }));
