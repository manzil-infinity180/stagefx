import { bindTextures, makeProgram, makeTarget, makeTexture, type Program, type Target } from './gl.ts';
import { Plate } from './plate.ts';
import type { Noise } from './noise.ts';
import type { Uniforms } from './types.ts';
import VS from './shaders/fullscreen.vert?raw';
import FS_MASK from './shaders/mask.frag?raw';
import FS_MAIN from './shaders/main.frag?raw';

type Required4 = Required<Omit<Uniforms, 'noise'>> & { noise: Noise | null };
export const DEFAULT_UNIFORMS: Required4 = {
  visMode: 0, d: 0, edge: 0.05, alpha: 1, dark: 0, desat: 0, globalDark: 0, flash: 0, pixel: 0, split: 0, slice: 0,
  scan: 0, cloak: 0, tint: [0, 0, 0, 0], personTint: [0, 0, 0, 0], edgeGlow: [0, 0, 0, 0], burn: [0, 0, 0, 0], noise: null,
};

const SCALARS = { d: 'uD', edge: 'uEdge', alpha: 'uAlpha', dark: 'uDark', desat: 'uDesat', globalDark: 'uGlobalDark', flash: 'uFlash',
  pixel: 'uPixel', split: 'uSplit', slice: 'uSlice', scan: 'uScan', cloak: 'uCloak' } as const;
const VEC4S = { tint: 'uTint', personTint: 'uPersonTint', edgeGlow: 'uEdgeGlow', burn: 'uBurn' } as const;

/**
 * WebGL2 compositor: camera frame + person mask + learned plate -> composited frame on its own canvas.
 * Passes per frame: mask clean-up (ML res) -> plate update -> main.
 */
export class Compositor {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
  readonly plate: Plate;
  private main: Program;
  private maskProg: Program;
  private tFrame: WebGLTexture;
  private tMaskRaw: WebGLTexture;
  private tNoise: WebGLTexture;
  private masks: Target[];
  private curMask = 0;
  private noiseRef: Noise | null | undefined = undefined;
  private vao: WebGLVertexArrayObject;

  constructor(readonly w: number, readonly h: number, readonly mlW: number, readonly mlH: number) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = w;
    this.canvas.height = h;
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: false, antialias: false, alpha: false, desynchronized: true });
    if (!gl) throw new Error('WebGL2 not available');
    this.gl = gl as WebGL2RenderingContext;
    this.main = makeProgram(gl, VS, FS_MAIN);
    this.maskProg = makeProgram(gl, VS, FS_MASK);

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    this.tFrame = makeTexture(gl);
    this.tMaskRaw = makeTexture(gl);
    this.tNoise = makeTexture(gl);
    this.setNoise(null);
    this.masks = [0, 1].map(() => {
      const t = makeTexture(gl);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, mlW, mlH);
      return makeTarget(gl, t);
    });
    this.plate = new Plate(gl, w, h);
  }

  get maskTexture(): WebGLTexture { return this.masks[this.curMask].t; }

  uploadFrame(src: TexImageSource): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tFrame);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  }

  /** Upload the raw MediaPipe mask and run the clean-up pass (channel pick, blur, remap, EMA). */
  updateMask(src: TexImageSource, channel: 0 | 1, ema: number): void {
    const gl = this.gl, L = this.maskProg.loc, nxt = 1 - this.curMask;
    gl.bindTexture(gl.TEXTURE_2D, this.tMaskRaw);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.useProgram(this.maskProg.p);
    bindTextures(gl, this.maskProg, [[this.tMaskRaw, 'uRaw'], [this.maskTexture, 'uPrev']]);
    gl.uniform1i(L.uMaskCh, channel);
    gl.uniform2f(L.uTexel, 1 / this.mlW, 1 / this.mlH);
    gl.uniform1f(L.uEma, ema);
    gl.uniform1f(L.uFlip, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.masks[nxt].fb);
    gl.viewport(0, 0, this.mlW, this.mlH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.curMask = nxt;
  }

  updatePlate(rate: number): void { this.plate.update(this.tFrame, this.maskTexture, rate); }

  private setNoise(nz: Noise | null): void {
    if (nz === this.noiseRef) return;
    this.noiseRef = nz;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tNoise);
    if (!nz) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0])); return; }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, nz.gw, nz.gh, 0, gl.RED, gl.UNSIGNED_BYTE, nz.data);
    const f = nz.linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
  }

  render(uniforms: Uniforms, time: number): void {
    const u: Required4 = { ...DEFAULT_UNIFORMS, ...uniforms } as Required4;
    const gl = this.gl, L = this.main.loc;
    this.setNoise(u.noise);
    gl.useProgram(this.main.p);
    bindTextures(gl, this.main, [[this.tFrame, 'uFrame'], [this.maskTexture, 'uMask'], [this.plate.texture, 'uPlate'], [this.tNoise, 'uNoise']]);
    gl.uniform2f(L.uRes, this.w, this.h);
    gl.uniform1f(L.uPlateTop, this.plate.levels - 1);
    gl.uniform1f(L.uFlip, 1);
    gl.uniform1f(L.uTime, time);
    gl.uniform1i(L.uVisMode, u.visMode);
    for (const [k, name] of Object.entries(SCALARS)) {
      const l = L[name];
      let v = u[k as keyof typeof SCALARS] as number;
      if (k === 'edge') v = Math.max(1e-4, v);
      if (l) gl.uniform1f(l, v);
    }
    for (const [k, name] of Object.entries(VEC4S)) { const l = L[name]; if (l) gl.uniform4fv(l, u[k as keyof typeof VEC4S]); }
    gl.viewport(0, 0, this.w, this.h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Free the GL context right away: Meet re-opens the camera often and contexts are limited. */
  destroy(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
