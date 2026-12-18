import { bindTextures, makeProgram, makeTarget, makeTexture, type Program, type Target } from './gl.ts';
import VS from './shaders/fullscreen.vert?raw';
import FS_PLATE from './shaders/plate.frag?raw';

/** Plate learning rates (section 6). */
export const PLATE_RATE = { learnFast: 0.2, normal: 0.03 } as const;

/**
 * The empty room, learned on the GPU. Two mipmapped RGBA8 textures ping-pong; the shader blends
 * in every pixel the (dilated) person does not cover, so the plate follows lighting changes and
 * learns whatever the user reveals by moving. Holes are filled from mips at render time.
 */
export class Plate {
  private prog: Program;
  private targets: Target[];
  private cur = 0;
  readonly levels: number;

  constructor(private gl: WebGL2RenderingContext, private w: number, private h: number) {
    this.prog = makeProgram(gl, VS, FS_PLATE);
    this.levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
    this.targets = [0, 1].map(() => {
      const t = makeTexture(gl, gl.LINEAR_MIPMAP_LINEAR);
      gl.texStorage2D(gl.TEXTURE_2D, this.levels, gl.RGBA8, w, h);
      return makeTarget(gl, t);
    });
  }

  get texture(): WebGLTexture { return this.targets[this.cur].t; }

  update(frame: WebGLTexture, mask: WebGLTexture, rate: number): void {
    const gl = this.gl, nxt = 1 - this.cur, L = this.prog.loc;
    gl.useProgram(this.prog.p);
    bindTextures(gl, this.prog, [[frame, 'uFrame'], [mask, 'uMask'], [this.texture, 'uPlate']]);
    gl.uniform2f(L.uRes, this.w, this.h);
    gl.uniform1f(L.uRate, rate);
    gl.uniform1f(L.uFlip, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets[nxt].fb);
    gl.viewport(0, 0, this.w, this.h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.cur = nxt;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  private readFbs = new Map<string, WebGLFramebuffer>();

  /**
   * Read back the "known" alpha of one mip level (small: level 3 of 1280 = 160x90). Row 0 = top.
   * Costs a GPU sync, so call it every few frames only.
   */
  readKnown(level: number): { w: number; h: number; a: Uint8Array } {
    const gl = this.gl, key = `${this.cur}:${level}`;
    let fb = this.readFbs.get(key);
    if (!fb) {
      fb = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, level);
      this.readFbs.set(key, fb);
    }
    const w = Math.max(1, this.w >> level), h = Math.max(1, this.h >> level), px = new Uint8Array(w * h * 4), a = new Uint8Array(w * h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (let i = 0; i < a.length; i++) a[i] = px[i * 4 + 3];
    return { w, h, a };
  }

  /** Forget everything (e.g. the camera moved). */
  reset(): void {
    const gl = this.gl;
    for (const t of this.targets) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
}
