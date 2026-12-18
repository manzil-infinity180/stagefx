import { describe, expect, it } from 'vitest';
import { Frame, Particles, PARTICLE_BUDGET, detectMaskChannel, makeNoise, noiseAt, remapMask, pulse, seg } from '../../packages/engine/src/index.ts';

/** Deterministic PRNG for repeatable noise. */
const mulberry = (a: number) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

describe('noise', () => {
  it('smooth noise spans the full 0..255 range at the right size', () => {
    const n = makeNoise('smooth', 1280, 720, { random: mulberry(1) });
    expect(n.gh).toBe(144);
    expect(n.gw).toBe(256);
    expect(Math.min(...n.data)).toBe(0);
    expect(Math.max(...n.data)).toBe(255);
    expect(n.linear).toBe(true);
  });

  it('is repeatable with a seeded random', () => {
    const a = makeNoise('fine', 640, 360, { random: mulberry(7) }), b = makeNoise('fine', 640, 360, { random: mulberry(7) });
    expect(a.data).toEqual(b.data);
  });

  it('is spatially smooth (neighbours close), unlike block noise', () => {
    const n = makeNoise('smooth', 1280, 720, { random: mulberry(3) });
    let d = 0;
    for (let i = 0; i < n.data.length - 1; i++) d += Math.abs(n.data[i] - n.data[i + 1]);
    const b = makeNoise('block', 1280, 720, { random: mulberry(3) });
    let db = 0;
    for (let i = 0; i < b.data.length - 1; i++) db += Math.abs(b.data[i] - b.data[i + 1]);
    expect(d / n.data.length).toBeLessThan(25);
    expect(db / b.data.length).toBeGreaterThan(60);
  });

  it('block noise has one value per block', () => {
    const n = makeNoise('block', 1280, 720);
    expect(n.block).toBe(16);
    expect(n.gw).toBe(80);
    expect(n.linear).toBe(false);
  });

  it('noiseAt reads the texel under a point (CPU matches the GPU dissolve)', () => {
    const n = makeNoise('block', 160, 90, { block: 10 });
    expect(noiseAt(n, 0.5 / 16, 0.5 / 9)).toBe(n.data[0] / 255);
    expect(noiseAt(n, 15.5 / 16, 8.5 / 9)).toBe(n.data[n.data.length - 1] / 255);
    expect(noiseAt(n, 1.2, -0.3)).toBe(n.data[15] / 255);   // clamped
  });
});

describe('particles', () => {
  const s = { dt: 0.1, w: 1000, h: 500 };
  const base = { size: 4, kind: 'dot' as const, color: '#fff' };

  it('integrates velocity and gravity', () => {
    const p = new Particles();
    p.add({ ...base, x: 100, y: 100, vx: 10, vy: 0, max: 5 });
    p.update(s, { gravity: 100 });
    expect(p.p[0].x).toBeCloseTo(101);
    expect(p.p[0].vy).toBeCloseTo(10);
  });

  it('culls expired, far off-screen and oversized particles', () => {
    const p = new Particles();
    p.add({ ...base, x: 10, y: 10, max: 0.05 });                       // expires
    p.add({ ...base, x: -700, y: 10, max: 5 });                        // off-screen by more than the margin
    p.add({ ...base, x: 10, y: 10, max: 5, size: 999, grow: 1 });      // grew bigger than the frame
    p.add({ ...base, x: 500, y: 250, max: 5 });                        // stays
    p.update(s);
    expect(p.length).toBe(1);
    expect(p.p[0].x).toBe(500);
  });

  it(`caps live particles at the budget (${PARTICLE_BUDGET})`, () => {
    const p = new Particles();
    let added = 0;
    for (let i = 0; i < PARTICLE_BUDGET + 200; i++) if (p.add({ ...base, x: 1, y: 1, max: 1 })) added++;
    expect(added).toBe(PARTICLE_BUDGET);
  });
});

describe('frame state over the low-res mask', () => {
  const lw = 32, lh = 18, m = new Float32Array(lw * lh);
  for (let y = 6; y < 18; y++) for (let x = 12; x < 20; x++) m[y * lw + x] = 1;   // an 8x12-cell "person"
  const f = new Frame({ w: 1280, h: 720, lw, lh, maskLow: m, hands: [] });
  f.begin(1 / 30, 1);

  it('area, centroid and maskAt', () => {
    expect(f.maskArea).toBe(96);
    const [cx, cy] = f.centroid();
    expect(cx).toBeCloseTo(640, 0);
    expect(cy).toBeCloseTo(480, 0);
    expect(f.maskAt(640, 500)).toBe(1);
    expect(f.maskAt(100, 100)).toBe(0);
    expect(f.unit).toBe(1);
  });

  it('samplePoints and edgePoints land on the person', () => {
    for (const [x, y] of f.samplePoints(200)) expect(f.maskAt(x, y)).toBe(1);
    const e = f.edgePoints(50);
    expect(e.length).toBe(50);
    for (const [x, y] of e) expect(f.maskAt(x, y)).toBe(1);
  });

  it('band() returns exactly the person cells whose noise is in [lo, hi)', () => {
    const nz = makeNoise('smooth', 1280, 720, { random: mulberry(5) });
    const all = f.band(nz, 0, 1.01);
    expect(all.length).toBe(96);
    expect(all.area).toBe(96);
    const lo = f.band(nz, 0, 0.5), hi = f.band(nz, 0.5, 1.01);
    expect(lo.length + hi.length).toBe(96);
  });
});

describe('mask helpers', () => {
  it('remaps confidence with clamp((m - 0.25) / 0.5)', () => {
    expect(remapMask(0.1)).toBe(0);
    expect(remapMask(0.5)).toBe(0.5);
    expect(remapMask(0.9)).toBe(1);
  });

  it('detects which channel carries the mask', () => {
    const px = (r: number, a: number) => [r, 0, 0, a];
    const varying = (f: (v: number) => number[]) => new Uint8ClampedArray(Array.from({ length: 100 }, (_, i) => f(i % 2 ? 255 : 0)).flat());
    expect(detectMaskChannel(varying((v) => px(v, 255)))).toBe(0);
    expect(detectMaskChannel(varying((v) => px(0, v)))).toBe(1);
    expect(detectMaskChannel(varying(() => px(0, 255)))).toBe(-1);   // flat: can't tell yet
  });
});

describe('timing helpers', () => {
  it('seg and pulse', () => {
    expect(seg(0.5, 0, 1)).toBe(0.5);
    expect(seg(2, 0, 1)).toBe(1);
    expect(seg(0.3, 0.3, 0.3)).toBe(1);
    expect(pulse(0.5, 0, 0.5, 1)).toBe(1);
    expect(pulse(0.75, 0, 0.5, 1)).toBe(0.5);
    expect(pulse(1, 0, 0.5, 1)).toBe(0);
  });
});
