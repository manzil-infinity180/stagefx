import { faceBoxFromMask } from './gestures.ts';
import { noiseAt, type Noise } from './noise.ts';
import type { BandPts, Box, FrameState, Hand, Pt } from './types.ts';

/** Source of per-frame data for Frame (the pipeline, or a test double). */
export interface FrameSource {
  w: number; h: number;
  maskLow: Float32Array; lw: number; lh: number;
  hands: Hand[];
}

/** FrameState implementation over the low-res CPU mask. Derived values are cached per frame. */
export class Frame implements FrameState {
  dt = 0;
  now = 0;
  private cache: { area?: number; centroid?: Pt; face?: Box | null; idx?: number[] } = {};

  constructor(private src: FrameSource) {}

  /** Call once per frame before effects run. */
  begin(dt: number, now: number): void { this.dt = dt; this.now = now; this.cache = {}; }

  get w(): number { return this.src.w; }
  get h(): number { return this.src.h; }
  get unit(): number { return this.src.h / 720; }
  get lw(): number { return this.src.lw; }
  get lh(): number { return this.src.lh; }
  get maskLow(): Float32Array { return this.src.maskLow; }
  get hands(): Hand[] { return this.src.hands; }

  maskAt(x: number, y: number): number {
    const { lw, lh, maskLow } = this;
    const cx = Math.min(lw - 1, Math.max(0, ((x / this.w) * lw) | 0)), cy = Math.min(lh - 1, Math.max(0, ((y / this.h) * lh) | 0));
    return maskLow[cy * lw + cx] || 0;
  }

  /** Indices of mask cells inside the person. */
  private inside(): number[] {
    if (!this.cache.idx) {
      const idx: number[] = [], m = this.maskLow;
      for (let i = 0; i < m.length; i++) if (m[i] > 0.5) idx.push(i);
      this.cache.idx = idx;
    }
    return this.cache.idx;
  }

  /** Person area in mask cells. */
  get maskArea(): number { return (this.cache.area ??= this.inside().length); }

  centroid(): Pt {
    if (!this.cache.centroid) {
      const idx = this.inside(), lw = this.lw;
      let sx = 0, sy = 0;
      for (const i of idx) { sx += i % lw; sy += (i / lw) | 0; }
      const n = idx.length;
      this.cache.centroid = n ? [((sx / n + 0.5) * this.w) / lw, ((sy / n + 0.5) * this.h) / this.lh] : [this.w / 2, this.h / 2];
    }
    return this.cache.centroid;
  }

  private cellPt(i: number): Pt {
    const lw = this.lw;
    return [((i % lw) + Math.random()) * (this.w / lw), (((i / lw) | 0) + Math.random()) * (this.h / this.lh)];
  }

  /** Random points inside the person (px). Falls back to anywhere when nobody is in frame. */
  samplePoints(n: number, thr = 0.5): Pt[] {
    const m = this.maskLow;
    const idx = thr === 0.5 ? this.inside() : [...m.keys()].filter((i) => m[i] > thr);
    const out: Pt[] = [];
    for (let k = 0; k < n; k++) out.push(idx.length ? this.cellPt(idx[(Math.random() * idx.length) | 0]) : [Math.random() * this.w, Math.random() * this.h]);
    return out;
  }

  /** Points on the silhouette edge (px). */
  edgePoints(n: number): Pt[] {
    const { lw, lh, maskLow: m } = this, idx: number[] = [];
    for (let y = 1; y < lh - 1; y++) for (let x = 1; x < lw - 1; x++) {
      const i = y * lw + x;
      if (m[i] > 0.5 && (m[i - 1] < 0.5 || m[i + 1] < 0.5 || m[i - lw] < 0.5 || m[i + lw] < 0.5)) idx.push(i);
    }
    const out: Pt[] = [];
    for (let k = 0; k < n && idx.length; k++) out.push(this.cellPt(idx[(Math.random() * idx.length) | 0]));
    return out;
  }

  /** Person cells whose noise value is in [lo, hi): where the dissolve front passed this frame. */
  band(nz: Noise, lo: number, hi: number): BandPts {
    const { lw, lh } = this, out = [] as unknown as BandPts;
    const idx = this.inside();
    for (const i of idx) {
      const x = i % lw, y = (i / lw) | 0;
      const n = noiseAt(nz, (x + 0.5) / lw, (y + 0.5) / lh);
      if (n >= lo && n < hi) out.push(this.cellPt(i));
    }
    out.area = Math.max(1, idx.length);
    return out;
  }

  handPx(hand: Hand, i: number): Pt { return [hand[i].x * this.w, hand[i].y * this.h]; }

  /** Face box in px (estimated from the mask). */
  get faceBox(): Box | null {
    const f = this.faceBoxNorm;
    return f && { x: f.x * this.w, y: f.y * this.h, w: f.w * this.w, h: f.h * this.h };
  }
  /** Face box in normalised coords (what the gesture zone uses). */
  get faceBoxNorm(): Box | null {
    if (this.cache.face === undefined) this.cache.face = faceBoxFromMask(this.maskLow, this.lw, this.lh);
    return this.cache.face;
  }
}
