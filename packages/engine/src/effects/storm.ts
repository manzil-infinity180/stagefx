/* STORM: the room goes dark and blue, electricity crawls over your outline (and shoots from your
 * fingertips if your hands are up), four flickering lightning strikes light the whole room, then a
 * mega-strike of three bolts converges on your head: white-out, a burst of sparks, and you are gone.
 * Aftershocks hit the spot where you stood and arcs crackle on the ground.
 * Appear: your invisible outline crackles, the mega-strike brings you back, electricity fades off you.
 *
 * Bolts keep their shape for their whole life (~0.28 s) and flicker like real lightning: a few return
 * strokes and an afterglow. Everything is drawn additively ('lighter') without shadowBlur (too slow). */
import { makeNoise, type Noise } from '../noise.ts';
import { Particles } from '../particles.ts';
import { register } from '../registry.ts';
import type { SoundKit } from '../sfx.ts';
import type { FrameState, Mode, Pt, TransitionEffect, Uniforms } from '../types.ts';
import { clamp01, gauss, rand, seg } from '../util.ts';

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

/** A bolt: main channel + forks, fixed shape. */
interface Bolt { paths: [Pt[], number][]; born: number; life: number; power: number }
/** A short arc (body crackle, fingertip lightning, ground arcs). */
interface Arc { pts: Pt[]; born: number; life: number; width: number }

function makeBolt(x0: number, y0: number, x1: number, y1: number, width: number, unit: number, forks: number, born: number, power = 1): Bolt {
  const main = boltPath(x0, y0, x1, y1, 0.2, 7), paths: [Pt[], number][] = [[main, width]];
  for (let b = 0; b < forks; b++) {
    const [ax, ay] = main[(main.length * rand(0.15, 0.85)) | 0];
    const len = rand(0.15, 0.4), side = Math.random() < 0.5 ? -1 : 1;
    const fork = boltPath(ax, ay, ax + (x1 - x0) * len + side * rand(40, 160) * unit, ay + (y1 - y0) * len + rand(-20, 60) * unit, 0.25, 5);
    paths.push([fork, Math.max(1, width * 0.45)]);
    if (Math.random() < 0.5) {   // a fork of the fork
      const [bx, by] = fork[(fork.length * rand(0.3, 0.7)) | 0];
      paths.push([boltPath(bx, by, bx + side * rand(20, 80) * unit, by + rand(20, 90) * unit, 0.3, 4), Math.max(0.8, width * 0.25)]);
    }
  }
  return { paths, born, life: 0.28, power };
}

/** The 4 return strokes of a bolt `a` seconds after it struck (what lights up the room). */
export function strokes(a: number): number {
  if (a < 0) return 0;
  let v = 0;
  [0, 0.04, 0.085, 0.135].forEach((p, k) => { if (a >= p) v = Math.max(v, Math.pow(0.75, k) * Math.exp(-(a - p) / 0.022)); });
  return v;
}
/** Brightness of the bolt itself: return strokes, then an afterglow. */
export function flicker(a: number): number {
  return a < 0 ? 0 : Math.max(strokes(a), 0.25 * Math.exp(-a / 0.08));
}

function strokePath(ctx: CanvasRenderingContext2D, pts: Pt[]): void {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
}

/** Glow + core, additive. `i` = brightness 0..1. */
function drawPaths(ctx: CanvasRenderingContext2D, paths: [Pt[], number][], i: number): void {
  if (i <= 0.01) return;
  for (const [pts, w] of paths) {
    ctx.strokeStyle = `rgba(70,130,255,${0.12 * i})`; ctx.lineWidth = w * 9; strokePath(ctx, pts);
    ctx.strokeStyle = `rgba(120,180,255,${0.35 * i})`; ctx.lineWidth = w * 3.5; strokePath(ctx, pts);
    ctx.strokeStyle = `rgba(235,245,255,${Math.min(1, 1.2 * i)})`; ctx.lineWidth = w; strokePath(ctx, pts);
  }
}

/** One bolt drawn once (kept for plugins). */
export function drawBolt(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, width: number, unit = 1): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  drawPaths(ctx, makeBolt(x0, y0, x1, y1, width, unit, 3, 0).paths, 1);
  ctx.restore();
}

const SPARK_MOTION = (u: number) => ({ gravity: 900 * u, drag: 1.2 });

/** When things happen, as fractions of the duration. Shared by the visuals and the sound. */
export const STORM_TIMELINE = {
  vanish: { strikes: [0.1, 0.18, 0.26, 0.34], mega: 0.42, after: [0.55, 0.68], crawl: [0.03, 0.42] },
  appear: { strikes: [0.08, 0.15, 0.22, 0.29], mega: 0.36, after: [0.5, 0.62], crawl: [0.02, 0.75] },
} as const;

export class Storm implements TransitionEffect {
  readonly kind = 'transition';
  name = 'storm';
  label = '⚡ Storm';
  vanish: number; appear: number;
  private noise!: Noise;
  private parts = new Particles();
  private bolts: Bolt[] = [];
  private arcs: Arc[] = [];
  private fired = new Set<number>();
  private mode: Mode = 'vanish';
  private age = 0;
  /** Where the person was at the mega strike (aftershocks and ground arcs go there). */
  private ghost: Pt[] = [];
  private impact: { at: Pt; born: number } | null = null;

  constructor(o: { vanish?: number; appear?: number } = {}) {
    this.vanish = o.vanish ?? 2.2;
    this.appear = o.appear ?? 2.0;
  }

  start(mode: Mode, s: FrameState): void {
    this.mode = mode;
    this.noise = makeNoise('fine', s.w, s.h);
    this.parts = new Particles();
    this.bolts = []; this.arcs = []; this.fired.clear(); this.ghost = []; this.impact = null; this.age = 0;
  }

  /** Crackle, cracks and thunder on exactly the same timeline as the bolts. */
  sound(k: SoundKit, mode: Mode, T: number): void {
    k.scale = 0.66;
    const tl = STORM_TIMELINE[mode], at = (f: number) => f * T;
    k.tone({ at: at(tl.crawl[0]), dur: at(tl.mega) - at(tl.crawl[0]) + 0.1, gain: 0.07, freq: 55, freqEnd: 110, type: 'sawtooth', attack: 0.2 });
    for (let t = at(tl.crawl[0]); t < at(Math.min(tl.crawl[1], tl.mega)); t += rand(0.03, 0.09))
      k.noise({ at: t, dur: rand(0.015, 0.04), gain: rand(0.1, 0.25), type: 'highpass', freq: 3500, attack: 0.001, pan: rand(-0.7, 0.7) });
    tl.strikes.forEach((f, i) => {
      k.noise({ at: at(f), dur: 0.25, gain: 0.5, type: 'highpass', freq: 1800, attack: 0.002, pan: [-0.5, 0.5, -0.2, 0.3][i] });
      k.noise({ at: at(f) + 0.05, dur: 0.8, gain: 0.25, type: 'lowpass', freq: 300, freqEnd: 90, attack: 0.03 });
    });
    const m = at(tl.mega);
    k.noise({ at: m, dur: 0.5, gain: 0.95, type: 'highpass', freq: 1200, attack: 0.001 });
    k.noise({ at: m + 0.005, dur: 0.15, gain: 0.5, freq: 5000, q: 0.7, attack: 0.001 });
    k.noise({ at: m + 0.03, dur: 3, gain: 0.85, type: 'lowpass', freq: 240, freqEnd: 60, q: 0.9, attack: 0.06 });
    k.noise({ at: m + 0.5, dur: 2, gain: 0.4, type: 'lowpass', freq: 150, freqEnd: 55, attack: 0.3 });
    tl.after.forEach((f) => k.noise({ at: at(f), dur: 0.2, gain: 0.35, type: 'highpass', freq: 2200, attack: 0.002 }));
  }

  private strike(s: FrameState, target: Pt, width: number, forks: number, power: number, fromX = rand(0.1, 0.9) * s.w): void {
    this.bolts.push(makeBolt(fromX, -20 * s.unit, target[0], target[1], width, s.unit, forks, this.age, power));
  }

  private head(s: FrameState): Pt {
    const f = s.faceBox;
    return f ? [f.x + f.w / 2, f.y + f.h * 0.3] : s.centroid();
  }

  update(t: number, mode: Mode, s: FrameState): Uniforms {
    const u = s.unit, tl = STORM_TIMELINE[mode], M = tl.mega;
    this.age = t * (mode === 'vanish' ? this.vanish : this.appear);
    const fire = (key: number, f: number, fn: () => void) => { if (t >= f && !this.fired.has(key)) { this.fired.add(key); fn(); } };
    const body = s.maskArea > 20;

    tl.strikes.forEach((f, i) => fire(i, f, () => this.strike(s, body ? s.samplePoints(1)[0] : [rand(0.3, 0.7) * s.w, s.h * 0.6], Math.max(2, 2.6 * u), 3 + i, 0.55)));
    fire(10, M, () => {
      const h = this.head(s);
      [0.2, 0.5, 0.8].forEach((x, i) => this.strike(s, [h[0] + gauss() * 8 * u, h[1] + gauss() * 8 * u], Math.max(3, (i === 1 ? 5 : 3.4) * u), 6, 1, x * s.w + gauss() * 60 * u));
      this.impact = { at: h, born: this.age };
      this.ghost = body ? s.edgePoints(60).concat(s.samplePoints(60)) : [];
      const pts = body ? s.samplePoints(480) : Array.from({ length: 480 }, (): Pt => [h[0] + gauss() * 60 * u, h[1] + gauss() * 120 * u]);
      for (const [x, y] of pts) {
        const a = rand(0, 6.283), sp = rand(150, 900) * u;
        this.parts.add({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 250 * u, size: rand(1, 3.2) * u, kind: 'spark', max: rand(0.5, 1.4), color: Math.random() < 0.3 ? '#9fd0ff' : '#f0f6ff' });
      }
    });
    tl.after.forEach((f, i) => fire(20 + i, f, () => {
      const g: Pt = this.ghost.length ? this.ghost[(Math.random() * this.ghost.length) | 0] : [rand(0.3, 0.7) * s.w, s.h * 0.8];
      this.strike(s, g, Math.max(1.5, 2 * u), 3, 0.35);
    }));

    // crawling arcs on the outline and fingertip lightning while the body is there
    const crawl = seg(t, tl.crawl[0], tl.crawl[0] + 0.12) * (1 - seg(t, tl.crawl[1] - 0.08, tl.crawl[1]));
    if (crawl > 0 && body && (mode === 'appear' || t < M)) {
      for (const [x, y] of s.edgePoints(Math.round(1 + 4 * crawl * Math.random()))) {
        const a = rand(0, 6.283), L = rand(25, 70) * u;
        this.arcs.push({ pts: boltPath(x, y, x + Math.cos(a) * L, y + Math.sin(a) * L, 0.35, 4), born: this.age, life: rand(0.06, 0.14), width: rand(1, 2) * u });
      }
      for (const hd of s.hands) for (const tip of [8, 12]) {
        if (Math.random() > 0.35 * crawl) continue;
        const [x, y] = s.handPx(hd, tip), a = rand(-2.4, -0.7), L = rand(90, 260) * u;
        this.arcs.push({ pts: boltPath(x, y, x + Math.cos(a) * L, y + Math.sin(a) * L, 0.3, 5), born: this.age, life: rand(0.08, 0.16), width: rand(1.4, 2.4) * u });
      }
    }
    // ground arcs where you stood
    if (mode === 'vanish' && t > M && t < M + 0.3 && this.ghost.length && Math.random() < 0.7) {
      const [x, y] = this.ghost[(Math.random() * this.ghost.length) | 0];
      this.arcs.push({ pts: boltPath(x, y, x + rand(-60, 60) * u, y + rand(-20, 40) * u, 0.4, 4), born: this.age, life: rand(0.05, 0.1), width: 1.2 * u });
    }
    this.arcs = this.arcs.filter((a) => this.age - a.born < a.life);
    this.bolts = this.bolts.filter((b) => this.age - b.born < b.life);
    this.parts.update(s, SPARK_MOTION(u));

    // every strike lights up the whole room
    let light = 0;
    for (const b of this.bolts) light = Math.max(light, strokes(this.age - b.born) * b.power);
    const glow = clamp01(crawl * (0.4 + 0.6 * Math.min(1, this.arcs.length / 25)) + light * 0.5);
    const mood = seg(t, 0, 0.1) * (1 - seg(t, 0.82, 1));
    let uni: Uniforms;
    if (mode === 'vanish') {
      const gone = seg(t, M + 0.012, M + 0.05);   // the bolts land on you first, then you're gone
      uni = { visMode: 1, d: gone * 1.1 - 0.05, edge: 0.1, noise: this.noise, edgeGlow: [0.45, 0.75, 1, glow * (1 - gone)] };
    } else {
      const back = seg(t, M, M + 0.03);
      uni = { alpha: back, edgeGlow: [0.45, 0.75, 1, glow * (back > 0 ? 1 - seg(t, M + 0.2, tl.crawl[1]) : 1)] };
    }
    uni.globalDark = 0.72 * mood * (1 - 0.85 * light);
    uni.tint = [0.25, 0.5, 1, 0.55 * mood];
    uni.flash = 0.75 * light;
    return uni;
  }

  draw(ctx: CanvasRenderingContext2D, _t: number, _mode: Mode, s: FrameState): void {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const a of this.arcs) drawPaths(ctx, [[a.pts, a.width]], 1 - (this.age - a.born) / a.life);
    for (const b of this.bolts) drawPaths(ctx, b.paths, Math.min(1, flicker(this.age - b.born) * (0.6 + 0.4 * b.power) * 1.3));
    if (this.impact) {
      const k = Math.exp(-(this.age - this.impact.born) / 0.25);
      if (k > 0.02) {
        const [x, y] = this.impact.at, r = 220 * s.unit * (2 - k);
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(230,240,255,${0.9 * k})`); g.addColorStop(0.3, `rgba(110,170,255,${0.45 * k})`); g.addColorStop(1, 'rgba(40,80,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
    }
    ctx.restore();
    this.parts.draw(ctx);
  }

  tailUpdate(s: FrameState): boolean { this.parts.update(s, SPARK_MOTION(s.unit)); return this.parts.length > 0; }
  tailDraw(ctx: CanvasRenderingContext2D): void { this.parts.draw(ctx); }
}

register('storm', (o) => new Storm(o as { vanish?: number; appear?: number }));
