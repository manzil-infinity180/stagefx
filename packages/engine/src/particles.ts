import { clamp01, gauss } from './util.ts';
import { crowFrames, shapes } from './sprites.ts';

export type ParticleKind = 'crow' | 'feather' | 'square' | 'dot' | 'spark';

export interface Particle {
  x: number; y: number; vx: number; vy: number;
  ang: number; angv: number;
  size: number; grow: number;
  life: number; max: number;
  kind: ParticleKind;
  phase: number; flap: number;
  color: string; glow: number;
}

/** A sprite to draw this frame (particles or anything shaped like them). */
export interface Sprite { x: number; y: number; ang: number; size: number; kind: ParticleKind; color: string; phase?: number; glow?: number; max?: number; life?: number; vx?: number; vy?: number }

export interface UpdateOpts { gravity?: number; drag?: number; turb?: number; steer?: boolean }

export const PARTICLE_BUDGET = 1500;

export class Particles {
  p: Particle[] = [];
  budget: number;
  constructor(budget = PARTICLE_BUDGET) { this.budget = budget; }
  get length(): number { return this.p.length; }

  add(o: Partial<Particle> & { x: number; y: number; size: number; kind: ParticleKind; max: number; color: string }): boolean {
    if (this.p.length >= this.budget) return false;
    const vx = o.vx ?? 0, vy = o.vy ?? 0;
    this.p.push({ vx, vy, ang: Math.atan2(vy, vx), angv: 0, grow: 0, life: 0, phase: Math.random() * 6.28, flap: 16, glow: 0, ...o });
    return true;
  }

  /** Integrate and cull expired or off-screen particles. */
  update(s: { dt: number; w: number; h: number }, { gravity = 0, drag = 0, turb = 0, steer = true }: UpdateOpts = {}): void {
    const dt = s.dt, m = Math.max(s.w, s.h) * 0.6, big = Math.max(s.w, s.h);
    const keep: Particle[] = [];
    for (const q of this.p) {
      if (turb) { q.vx += gauss() * turb * dt; q.vy += gauss() * turb * dt; }
      if (drag) { const k = Math.max(0, 1 - drag * dt); q.vx *= k; q.vy *= k; }
      q.vy += gravity * dt;
      q.x += q.vx * dt; q.y += q.vy * dt;
      q.size *= 1 + q.grow * dt;
      q.phase += q.flap * dt;
      q.life += dt;
      if (q.kind === 'crow' && steer) {
        // birds turn smoothly toward where they fly
        const t = Math.atan2(q.vy, q.vx);
        let d = t - q.ang;
        d = (((d + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
        q.ang += d * Math.min(1, 6 * dt);
      } else q.ang += q.angv * dt;
      if (q.life < q.max && q.x > -m && q.x < s.w + m && q.y > -m && q.y < s.h + m && q.size < big) keep.push(q);
    }
    this.p = keep;
  }

  draw(ctx: CanvasRenderingContext2D): void { drawSprites(ctx, this.p); }
  clear(): void { this.p = []; }
}

/** Soft round glow per colour, rendered once (shadowBlur per sprite is far too slow: 5 fps with ash). */
const halos = new Map<string, HTMLCanvasElement | OffscreenCanvas>();
function halo(color: string): HTMLCanvasElement | OffscreenCanvas {
  let c = halos.get(color);
  if (!c) {
    if (halos.size >= 48) halos.clear();   // effects should use a small palette; never grow without bound
    c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(64, 64) : Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
    const g = (c.getContext('2d') as CanvasRenderingContext2D), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, color); grad.addColorStop(0.25, color); grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = 0.55;
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    halos.set(color, c);
  }
  return c;
}

/** Draw sprites one fill each: one fill over many overlapping polygons XORs them (pitfall 4).
 * Glowing sprites get an additive halo pass first, then every shape is filled on top. */
export function drawSprites(ctx: CanvasRenderingContext2D, list: Sprite[]): void {
  const frames = crowFrames(), sh = shapes();
  const fadeOf = (q: Sprite) => (q.max ? clamp01((q.max - (q.life ?? 0)) / 0.25) : 1);
  ctx.save();
  ctx.shadowBlur = 0;
  ctx.globalCompositeOperation = 'lighter';
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const q of list) {
    if (!q.glow || q.kind === 'spark') continue;
    const fade = fadeOf(q), r = q.size * (0.4 + 0.6 * fade) + q.glow * 1.6;
    ctx.globalAlpha = fade;
    ctx.drawImage(halo(q.color), q.x - r, q.y - r, 2 * r, 2 * r);
  }
  ctx.globalCompositeOperation = 'source-over';
  for (const q of list) {
    const fade = fadeOf(q);
    const s = q.size * (0.4 + 0.6 * fade);
    if (s < 0.6) continue;
    if (q.kind === 'spark') {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.strokeStyle = q.color; ctx.lineWidth = Math.max(1, s); ctx.globalAlpha = fade;
      ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(q.x - (q.vx ?? 0) * 0.03 * s, q.y - (q.vy ?? 0) * 0.03 * s); ctx.stroke();
      continue;
    }
    const c = Math.cos(q.ang) * s, sn = Math.sin(q.ang) * s;
    ctx.setTransform(c, sn, -sn, c, q.x, q.y);
    ctx.globalAlpha = q.glow ? fade : 1;
    ctx.fillStyle = q.color;
    const path = q.kind === 'crow' ? frames[(Math.abs(Math.sin(q.phase ?? 0)) * 7.99) | 0] : sh[q.kind];
    if (path) ctx.fill(path);
  }
  ctx.restore();
}
