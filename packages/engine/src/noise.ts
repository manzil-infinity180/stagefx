/* Noise textures for dissolves. The same bytes are uploaded to the GPU (dissolve front) and kept
 * on the CPU, so particles spawn exactly where the body is dissolving (pitfall 3). */

export interface Noise {
  gw: number; gh: number;
  data: Uint8Array;
  /** Sample with linear filtering on the GPU (false = blocky, nearest). */
  linear: boolean;
  /** Block size in px for 'block' noise. */
  block?: number;
}

export type NoiseKind = 'smooth' | 'fine' | 'block';

export function makeNoise(kind: NoiseKind, w: number, h: number, opt: { block?: number; cells?: number; random?: () => number } = {}): Noise {
  const rnd = opt.random ?? Math.random;
  if (kind === 'block') {
    const b = opt.block ?? Math.max(8, Math.round(h / 45));
    const gw = Math.ceil(w / b), gh = Math.ceil(h / b);
    const data = new Uint8Array(gw * gh);
    for (let i = 0; i < data.length; i++) data[i] = (rnd() * 255) | 0;
    return { gw, gh, data, linear: false, block: b };
  }
  // two octaves of smoothed value noise, normalised to the full 0..255 range
  const cellsY = opt.cells ?? (kind === 'fine' ? 90 : 26);
  const gh = kind === 'fine' ? 270 : 144, gw = Math.round((gh * w) / h);
  const lattice = (n: number) => {
    const lw = Math.ceil((n * w) / h) + 3, lh = n + 3, a = new Float32Array(lw * lh);
    for (let i = 0; i < a.length; i++) a[i] = rnd();
    return { a, lw, n };
  };
  const oct = [lattice(cellsY), lattice(Math.round(cellsY * 2.1))];
  const f = new Float32Array(gw * gh);
  let mn = Infinity, mx = -Infinity;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let v = 0;
    for (let k = 0; k < oct.length; k++) {
      const L = oct[k];
      const fx = (x / gh) * L.n, fy = (y / gh) * L.n, ix = fx | 0, iy = fy | 0;
      let ux = fx - ix, uy = fy - iy;
      ux = ux * ux * (3 - 2 * ux); uy = uy * uy * (3 - 2 * uy);
      const A = L.a, W = L.lw, i0 = iy * W + ix;
      const val = (A[i0] * (1 - ux) + A[i0 + 1] * ux) * (1 - uy) + (A[i0 + W] * (1 - ux) + A[i0 + W + 1] * ux) * uy;
      v += val * (k ? 0.35 : 0.65);
    }
    f[y * gw + x] = v;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  const data = new Uint8Array(gw * gh), span = mx - mn || 1;
  for (let i = 0; i < f.length; i++) data[i] = Math.round(((f[i] - mn) / span) * 255);
  return { gw, gh, data, linear: true };
}

/** Noise value (0..1) at normalised coords, nearest sample: matches the GPU texel the shader reads. */
export const noiseAt = (nz: Noise, x01: number, y01: number): number =>
  nz.data[Math.min(nz.gh - 1, Math.max(0, (y01 * nz.gh) | 0)) * nz.gw + Math.min(nz.gw - 1, Math.max(0, (x01 * nz.gw) | 0))] / 255;
