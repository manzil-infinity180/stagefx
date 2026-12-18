/* Vision layer: person mask + hand landmarks, run on a 640px copy of the frame.
 *
 * Uses the legacy @mediapipe/selfie_segmentation and @mediapipe/hands runtimes (bundled under
 * public/vendor, no network). They are loaded as classic scripts and expose globals. The class
 * hides that, so swapping in @mediapipe/tasks-vision later only touches this file.
 */
import type { Hand } from './types.ts';

interface LegacyResults { segmentationMask?: CanvasImageSource; multiHandLandmarks?: Hand[]; multiHandedness?: { score: number; label: string }[] }
interface LegacySolution {
  setOptions(o: Record<string, unknown>): void;
  onResults(cb: (r: LegacyResults) => void): void;
  initialize(): Promise<void>;
  send(i: { image: CanvasImageSource }): Promise<void>;
  close(): Promise<void>;
}
type LegacyCtor = new (o: { locateFile: (f: string) => string }) => LegacySolution;
declare global {
  interface Window { SelfieSegmentation?: LegacyCtor; Hands?: LegacyCtor }
}

/* Pages like Google Meet enforce Trusted Types (require-trusted-types-for 'script'): a plain string
 * can't be a script URL. We create a named policy that only accepts our own files (under `base`), and
 * while the models initialise we let MediaPipe's own loader (script.setAttribute('src', string)) go
 * through it for those URLs. Every other URL is left alone, so the page's protection is unchanged. */
interface TTPolicy { createScriptURL(s: string): unknown }
let policy: TTPolicy | null | undefined;
let allowedBase = '';
function scriptURL(src: string): string {
  if (policy === undefined) {
    const tt = (window as unknown as { trustedTypes?: { createPolicy(n: string, r: { createScriptURL(s: string): string }): TTPolicy } }).trustedTypes;
    try {
      policy = tt ? tt.createPolicy('stagefx', { createScriptURL: (s) => { if (allowedBase && s.startsWith(allowedBase)) return s; throw new TypeError('StageFX: refusing script URL ' + s); } }) : null;
    } catch { policy = null; }   // the page's CSP forbids new policies: plain strings (works where TT isn't enforced)
  }
  const abs = new URL(src, location.href).href;
  return (policy ? policy.createScriptURL(abs) : abs) as string;
}

/** Run fn while script elements may get our own URLs as plain strings (MediaPipe's internal loader). */
async function withScriptLoading<T>(base: string, fn: () => Promise<T>): Promise<T> {
  allowedBase = new URL(base, location.href).href;
  const proto = Element.prototype, orig = proto.setAttribute;
  proto.setAttribute = function (this: Element, name: string, value: string) {
    if (this instanceof HTMLScriptElement && name.toLowerCase() === 'src' && typeof value === 'string' && new URL(value, location.href).href.startsWith(allowedBase))
      return orig.call(this, name, scriptURL(value));
    return orig.call(this, name, value);
  };
  try { return await fn(); } finally { if (proto.setAttribute !== orig) proto.setAttribute = orig; }
}

const loaded = new Map<string, Promise<void>>();
function loadScript(src: string): Promise<void> {
  let p = loaded.get(src);
  if (!p) {
    p = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = scriptURL(src);
      s.onload = () => res();
      s.onerror = () => rej(new Error('failed to load ' + src));
      (document.head || document.documentElement).appendChild(s);
    });
    loaded.set(src, p);
  }
  return p;
}

export interface VisionOptions {
  /** Base URL that contains vendor/ (the demo root, or the extension URL). */
  base: string;
  /** Temporal smoothing of the mask: weight of the previous frame. */
  ema?: number;
}

export const ML_WIDTH = 640;
export const LOW_WIDTH = 128;

/** Confidence remap applied to the mask (section 5). */
export const remapMask = (m: number): number => Math.min(1, Math.max(0, (m - 0.25) / 0.5));

/**
 * Which channel holds mask confidence: red (0) or alpha (1), by variance. Returns -1 when the
 * mask is still flat (nobody in frame, can't tell yet). Pitfall 2.
 */
export function detectMaskChannel(rgba: Uint8ClampedArray): -1 | 0 | 1 {
  const n = rgba.length / 4;
  let mr = 0, ma = 0;
  for (let i = 0; i < rgba.length; i += 4) { mr += rgba[i]; ma += rgba[i + 3]; }
  mr /= n; ma /= n;
  let vr = 0, va = 0;
  for (let i = 0; i < rgba.length; i += 4) { vr += (rgba[i] - mr) ** 2; va += (rgba[i + 3] - ma) ** 2; }
  vr /= n; va /= n;
  if (vr < 50 && va < 50) return -1;
  return va > vr ? 1 : 0;
}

/* The legacy MediaPipe runtimes share one global WASM loader: loading them twice in one page (a
 * double-clicked Start, a retry, a restarted pipeline) aborts with "Module.arguments has been
 * replaced". So they are loaded once per page and shared; results go to the current Vision. */
interface Models { seg: LegacySolution; hands: LegacySolution; target: Vision | null }
let modelsPromise: Promise<Models> | null = null;
let modelsFailed: unknown = null;

function sharedModels(base: string): Promise<Models> {
  if (modelsFailed) return Promise.reject(new Error('The effect models failed to load in this page. Reload the page to try again. (' + String((modelsFailed as Error)?.message ?? modelsFailed) + ')'));
  modelsPromise ??= withScriptLoading(base, () => loadModels(base)).catch((e) => { modelsFailed = e; throw e; });
  return modelsPromise;
}

async function loadModels(base: string): Promise<Models> {
  const v = base + 'vendor/';
  if (!window.SelfieSegmentation) await loadScript(v + 'selfie_segmentation/selfie_segmentation.js');
  if (!window.Hands) await loadScript(v + 'hands/hands.js');
  const m: Models = { seg: null!, hands: null!, target: null };
  m.seg = new window.SelfieSegmentation!({ locateFile: (f) => v + 'selfie_segmentation/' + f });
  m.seg.setOptions({ modelSelection: 1, selfieMode: false });
  m.seg.onResults((r) => { if (r.segmentationMask) m.target?.onMask(r.segmentationMask); });
  await m.seg.initialize();
  m.hands = new window.Hands!({ locateFile: (f) => v + 'hands/' + f });
  m.hands.setOptions({ maxNumHands: 2, modelComplexity: 0, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5, selfieMode: false });
  m.hands.onResults((r) => m.target?.onHands(r));
  await m.hands.initialize();
  return m;
}

export class Vision {
  readonly base: string;
  readonly ema: number;
  mlW = ML_WIDTH; mlH = 360;
  lw = LOW_WIDTH; lh = 72;
  /** ML-resolution canvas the raw MediaPipe mask is drawn into (uploaded to the GPU). */
  mask!: HTMLCanvasElement;
  /** 128px-wide CPU copy of the processed mask, for particle spawning and gesture zones. */
  maskLow = new Float32Array(0);
  channel: -1 | 0 | 1 = -1;
  hands: Hand[] = [];
  /** Handedness confidence per hand (same order as hands). */
  handScores: number[] = [];
  hasMask = false;
  /** Mean luminance 0..1 of the last frame (cameras start with black frames). */
  brightness = 0;
  timings = { seg: 0, hands: 0 };

  private ml!: HTMLCanvasElement;
  private mlCtx!: CanvasRenderingContext2D;
  private maskCtx!: CanvasRenderingContext2D;
  private lum!: CanvasRenderingContext2D;
  private low!: HTMLCanvasElement;
  private lowCtx!: CanvasRenderingContext2D;
  private models?: Models;

  constructor(opts: VisionOptions) {
    this.base = opts.base.replace(/\/?$/, '/');
    this.ema = opts.ema ?? 0.5;
  }

  /** Load runtimes and models. Sequential on purpose: the legacy runtimes share a global WASM loader (pitfall 1). */
  async init(): Promise<void> {
    this.models = await sharedModels(this.base);
    this.models.target = this;
  }

  /** Results from the shared models land in whichever Vision is current. */
  onMask(mask: CanvasImageSource): void {
    this.maskCtx.globalCompositeOperation = 'copy';
    this.maskCtx.drawImage(mask, 0, 0, this.mlW, this.mlH);
    this.hasMask = true;
  }
  onHands(r: LegacyResults): void {
    this.hands = r.multiHandLandmarks ?? [];
    this.handScores = (r.multiHandedness ?? []).map((h) => h.score);
  }

  setSize(w: number, h: number): void {
    this.mlH = Math.round((ML_WIDTH * h) / w);
    this.lh = Math.round((LOW_WIDTH * h) / w);
    const mk = (cw: number, ch: number) => { const c = document.createElement('canvas'); c.width = cw; c.height = ch; return c; };
    this.ml = mk(this.mlW, this.mlH);
    this.mlCtx = this.ml.getContext('2d')!;
    this.mask = mk(this.mlW, this.mlH);
    this.maskCtx = this.mask.getContext('2d')!;
    this.low = mk(this.lw, this.lh);
    this.lowCtx = this.low.getContext('2d', { willReadFrequently: true })!;
    this.maskLow = new Float32Array(this.lw * this.lh);
    this.lum = mk(16, 9).getContext('2d', { willReadFrequently: true })!;
    this.hasMask = false;
  }

  async process(src: CanvasImageSource, doHands: boolean): Promise<void> {
    this.mlCtx.drawImage(src, 0, 0, this.mlW, this.mlH);
    this.lum.drawImage(this.ml, 0, 0, 16, 9);
    const px = this.lum.getImageData(0, 0, 16, 9).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
    this.brightness = sum / (px.length / 4) / 255;
    const t = performance.now();
    await this.models!.seg.send({ image: this.ml });
    const t2 = performance.now();
    this.timings.seg = t2 - t;
    if (doHands) {
      await this.models!.hands.send({ image: this.ml });
      this.timings.hands = performance.now() - t2;
    }
    // CPU copy: same remap + EMA as the GPU pass, at 128px
    this.lowCtx.globalCompositeOperation = 'copy';
    this.lowCtx.drawImage(this.mask, 0, 0, this.lw, this.lh);
    const d = this.lowCtx.getImageData(0, 0, this.lw, this.lh).data;
    if (this.channel < 0) this.channel = detectMaskChannel(d);
    const c = this.channel === 1 ? 3 : 0, k = this.ema, ml = this.maskLow;
    for (let i = 0, j = c; i < ml.length; i++, j += 4) ml[i] = ml[i] * k + remapMask(d[j] / 255) * (1 - k);
  }

  close(): void {
    // the models are shared and kept for the page's lifetime (they can't be loaded twice in one page)
    if (this.models?.target === this) this.models.target = null;
  }
}
