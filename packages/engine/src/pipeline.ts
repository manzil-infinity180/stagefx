/* Pipeline: camera track in -> processed track out.
 *
 * Driven by camera frames (MediaStreamTrackProcessor), not requestAnimationFrame, so it keeps
 * running in background tabs (pitfall 7). Per frame:
 *   vision (640px) -> upload frame + mask -> mask clean-up -> plate update -> gesture -> engine
 *   -> WebGL composite -> Canvas2D particles -> VideoFrame -> MediaStreamTrackGenerator
 * Any exception falls back to the plain camera for that frame; 3 in a row switch to passthrough
 * (pitfall 9). The camera is never broken by an effect.
 */
import { Compositor } from './compositor.ts';
import { Engine, type Action, type Binding } from './engine.ts';
import { Frame } from './frame.ts';
import { Sfx, type SoundMode } from './sfx.ts';
import { GestureTrigger, analyzeHands, type Gesture, type HandReport } from './gestures.ts';
import type { Box, Hand } from './types.ts';
import { PLATE_RATE } from './plate.ts';
import { Vision } from './vision.ts';
import type { State } from './engine.ts';

declare global {
  // Chrome's breakout box (not in lib.dom yet)
  class MediaStreamTrackProcessor<T = VideoFrame> { constructor(o: { track: MediaStreamTrack }); readonly readable: ReadableStream<T> }
  class MediaStreamTrackGenerator<T = VideoFrame> extends MediaStreamTrack { constructor(o: { kind: 'video' | 'audio' }); readonly writable: WritableStream<T> }
}

export interface PipelineOptions {
  /** URL that contains vendor/ (models + WASM). */
  base?: string;
  /** Recognise gestures (off = buttons/hotkeys/API only). */
  gestures?: boolean;
  gestureHold?: number;
  effects?: string[];
  effectOptions?: Record<string, Record<string, unknown>>;
  bindings?: Binding[];
  armed?: string;
  /** Seconds of fast background learning after start. */
  learnSeconds?: number;
  /** Try to lock exposure / white balance once the room is learned (avoids ghost outlines). */
  lockExposure?: boolean;
  /** Use canvas.captureStream instead of the breakout box (throttled in background tabs). */
  forceCanvasLoop?: boolean;
  /** Sound effects: pass a shared Sfx (the extension mixes it into the call), or a mode for a new one. */
  sfx?: Sfx;
  sound?: SoundMode;
}

/** Per-stage ms (EMA). wait = blocked waiting for the next camera frame; loop = full frame period. */
export interface Timings { vision: number; seg: number; hands: number; gpu: number; fx: number; out: number; total: number; wait: number; loop: number }

export interface Status {
  state: State | 'starting' | 'stopped';
  effect: string | null;
  /** Progress 0..1 of the running transition. */
  t: number;
  armed: string;
  gesture: Gesture | null;
  /** Per detected hand: what it reads as and why it does or doesn't count (debug overlay, panel). */
  hands: HandReport[];
  /** Raw landmarks and face box of the last frame (normalised 0..1, camera orientation). */
  debug: { hands: Hand[]; face: Box | null };
  /** Gesture hold progress 0..1 (for a ring in the panel, never in the video). */
  holdProgress: number;
  fps: number;
  timings: Timings;
  message: string;
  learning: boolean;
  /** Background plate: fraction of the frame seen empty, and of the area behind the person (0..1). */
  background: { known: number; behind: number };
  passthrough: boolean;
  error: string | null;
  backgroundThrottled: boolean;
  width: number; height: number;
}

export interface Snapshot {
  frameNo: number; state: State; effect: string | null; t: number;
  /** PNG data URLs of the camera input and the processed output (same frame). */
  input: string; output: string;
  /** Low-res RGBA (lw x lh) of input and output, plus the person mask at the same size. */
  lw: number; lh: number; inLow: number[]; outLow: number[]; mask: number[];
}

const ZERO_T: Timings = { vision: 0, seg: 0, hands: 0, gpu: 0, fx: 0, out: 0, total: 0, wait: 0, loop: 0 };

export class Pipeline {
  readonly opts: PipelineOptions;
  vision: Vision;
  engine!: Engine;
  compositor!: Compositor;
  output!: MediaStreamTrack;
  w = 0; h = 0;
  running = false;
  passthrough = false;
  readonly status: Status;

  private input!: MediaStreamTrack;
  private out!: HTMLCanvasElement;
  private outCtx!: CanvasRenderingContext2D;
  private frame!: Frame;
  private trigger: GestureTrigger;
  private ready?: Promise<void>;
  private listeners: ((s: Status) => void)[] = [];
  private queue: [Action, string | undefined][] = [];
  private frameNo = 0;
  private last = 0;
  private t0 = 0;
  private learnUntil = 0;
  private failures = 0;
  private fpsCount = 0;
  private fpsT = 0;
  private exposureLocked = false;
  /** Frames since the camera (re)started: the first ones are often black or still adjusting. */
  private warm = 0;
  private snapReq: ((s: Snapshot) => void)[] = [];
  private video?: HTMLVideoElement;

  /** Sound effects (shared with the caller if passed in options). */
  readonly sfx: Sfx;
  private ownSfx: boolean;

  constructor(opts: PipelineOptions = {}) {
    this.opts = { base: './', gestures: true, learnSeconds: 4, lockExposure: true, ...opts };
    this.ownSfx = !opts.sfx;
    this.sfx = opts.sfx ?? new Sfx({ mode: opts.sound ?? 'me' });
    this.vision = new Vision({ base: this.opts.base! });
    this.trigger = new GestureTrigger(this.opts.gestureHold ?? 0.6, 1.2);
    this.status = { state: 'starting', effect: null, t: 0, armed: '', gesture: null, hands: [], debug: { hands: [], face: null }, holdProgress: 0, fps: 0, timings: { ...ZERO_T }, message: '',
      learning: false, background: { known: 0, behind: 0 }, passthrough: false, error: null, backgroundThrottled: false, width: 0, height: 0 };
  }

  onStatus(fn: (s: Status) => void): () => void {
    this.listeners.push(fn);
    return () => { this.listeners = this.listeners.filter((f) => f !== fn); };
  }
  private emit(): void { for (const f of this.listeners) try { f(this.status); } catch { /* UI errors never touch the video */ } }

  /** Load models (can run before the camera opens, so the first frames are not lost). */
  prepare(): Promise<void> { return (this.ready ??= this.vision.init()); }

  async start(track: MediaStreamTrack): Promise<MediaStreamTrack> {
    await this.prepare();
    this.input = track;
    const st = track.getSettings();
    this.resize(st.width || 1280, st.height || 720);
    this.engine = new Engine({ effects: this.opts.effects, effectOptions: this.opts.effectOptions, bindings: this.opts.bindings, armed: this.opts.armed });
    this.engine.onStart = (e, mode) => this.sfx.play(e.sound?.bind(e), mode, mode === 'vanish' ? e.vanish : e.appear);
    const p = this, v = this.vision;
    this.frame = new Frame({
      get w() { return p.w; }, get h() { return p.h; },
      get maskLow() { return v.maskLow; }, get lw() { return v.lw; }, get lh() { return v.lh; },
      get hands() { return v.hands; },
    });
    this.last = this.t0 = this.fpsT = performance.now() / 1000;
    this.learnUntil = this.t0 + (this.opts.learnSeconds ?? 4);
    this.running = true;

    if (typeof MediaStreamTrackProcessor !== 'undefined' && typeof MediaStreamTrackGenerator !== 'undefined' && !this.opts.forceCanvasLoop) {
      const proc = new MediaStreamTrackProcessor({ track });
      const gen = new MediaStreamTrackGenerator({ kind: 'video' });
      this.output = gen;
      void this.loopBreakout(proc.readable.getReader(), gen.writable.getWriter());
    } else {
      this.status.backgroundThrottled = true;
      const v = (this.video = document.createElement('video'));
      v.muted = true; v.playsInline = true; v.srcObject = new MediaStream([track]);
      await v.play();
      this.output = this.out.captureStream(30).getVideoTracks()[0];
      this.loopVideo(v);
    }
    // stopping our track stops everything, including the real camera (light goes off)
    const origStop = this.output.stop.bind(this.output);
    this.output.stop = () => { origStop(); this.stop(); };
    return this.output;
  }

  private resize(w: number, h: number): void {
    this.w = w; this.h = h;
    this.warm = 0;
    this.vision.setSize(w, h);
    this.compositor?.destroy();
    this.compositor = new Compositor(w, h, this.vision.mlW, this.vision.mlH);
    if (!this.out) {
      this.out = document.createElement('canvas');
      this.outCtx = this.out.getContext('2d', { alpha: false, desynchronized: true })!;
    }
    this.out.width = w; this.out.height = h;
    this.status.width = w; this.status.height = h;
  }

  private async loopBreakout(reader: ReadableStreamDefaultReader<VideoFrame>, writer: WritableStreamDefaultWriter<VideoFrame>): Promise<void> {
    const T = this.status.timings;
    let lastLoop = performance.now();
    while (this.running) {
      let vf: VideoFrame | undefined;
      try {
        const tw = performance.now();
        const r = await reader.read();
        T.wait = T.wait * 0.9 + (performance.now() - tw) * 0.1;
        if (r.done) break;
        vf = r.value;
      } catch { break; }
      const ts = vf.timestamp;
      await this.step(vf, vf.displayWidth, vf.displayHeight);
      vf.close();
      const t = performance.now();
      try { await writer.write(new VideoFrame(this.out, { timestamp: ts })); } catch { break; }
      T.out = T.out * 0.9 + (performance.now() - t) * 0.1;
      T.loop = T.loop * 0.9 + (performance.now() - lastLoop) * 0.1;
      lastLoop = performance.now();
    }
    reader.releaseLock();
    this.stop();
    try { await writer.close(); } catch { /* already closed */ }
  }

  private loopVideo(v: HTMLVideoElement): void {
    const tick = async () => {
      if (!this.running) return;
      await this.step(v, v.videoWidth, v.videoHeight);
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => void tick());
      else setTimeout(() => void tick(), 33);
    };
    void tick();
  }

  /** One frame, never throws. */
  private async step(src: VideoFrame | HTMLVideoElement, fw: number, fh: number): Promise<void> {
    const t = performance.now();
    try {
      if (fw && fh && (fw !== this.w || fh !== this.h)) this.resize(fw, fh);
      if (this.passthrough) this.drawPlain(src);
      else await this.process(src);
      this.failures = 0;
    } catch (e) {
      this.failures++;
      console.error('[StageFX] frame failed, showing the plain camera', e);
      this.status.error = String((e as Error)?.message ?? e);
      if (this.failures >= 3 && !this.passthrough) { this.passthrough = true; this.engine?.reset(); this.status.message = 'effects paused after repeated errors'; }
      try { this.drawPlain(src); } catch { /* nothing else we can do for this frame */ }
    }
    const T = this.status.timings;
    T.total = T.total * 0.9 + (performance.now() - t) * 0.1;
    this.tickFps();
    if (this.snapReq.length) this.takeSnapshot(src);
  }

  private drawPlain(src: CanvasImageSource): void {
    this.outCtx.globalCompositeOperation = 'copy';
    this.outCtx.drawImage(src, 0, 0, this.w, this.h);
    this.outCtx.globalCompositeOperation = 'source-over';
  }

  private async process(src: VideoFrame | HTMLVideoElement): Promise<void> {
    const now = performance.now() / 1000, dt = Math.min(0.1, now - this.last);
    this.last = now;
    this.frameNo++;
    const T = this.status.timings, v = this.vision, c = this.compositor;
    const ema = (k: keyof Timings, ms: number) => { T[k] = T[k] * 0.9 + ms * 0.1; };

    let t = performance.now();
    await v.process(src, this.frameNo % 2 === 0);
    ema('vision', performance.now() - t);
    ema('seg', v.timings.seg);
    if (this.frameNo % 2 === 0) T.hands = T.hands * 0.8 + v.timings.hands * 0.2;

    t = performance.now();
    c.uploadFrame(src);
    c.updateMask(v.mask, v.channel === 1 ? 1 : 0, v.ema);
    const learning = now < this.learnUntil;
    this.warm++;
    // only learn the room from real frames: not while the camera warms up (black frames) or with no mask
    if (this.warm > 8 && v.hasMask && v.brightness > 0.04) c.updatePlate(learning ? PLATE_RATE.learnFast : PLATE_RATE.normal);
    if (this.frameNo % 15 === 0) this.measureBackground();
    if (!learning && !this.exposureLocked) this.lockExposure();

    const s = this.frame;
    s.begin(dt, now);
    const an = this.opts.gestures ? analyzeHands(v.hands, this.w / this.h, s.faceBoxNorm) : null;
    const g = an?.gesture ?? null;
    const fired = this.trigger.update(g, now);
    if (fired) this.engine.onGesture(fired, s);
    for (const [a, n] of this.queue.splice(0)) this.engine.do(a, n, s);

    let tf = performance.now();
    const u = this.engine.update(s);
    let fx = performance.now() - tf;
    c.render(u, now - this.t0);
    this.outCtx.globalCompositeOperation = 'copy';
    this.outCtx.drawImage(c.canvas, 0, 0);
    this.outCtx.globalCompositeOperation = 'source-over';
    ema('gpu', performance.now() - t - fx);
    tf = performance.now();
    this.engine.draw(this.outCtx, s);
    fx += performance.now() - tf;
    ema('fx', fx);

    const st = this.status;
    st.state = this.engine.state;
    st.effect = this.engine.current?.name ?? null;
    st.t = this.engine.t;
    st.armed = this.engine.armed;
    st.gesture = g;
    st.hands = an?.hands ?? [];
    st.debug = { hands: v.hands, face: an ? s.faceBoxNorm : null };
    st.holdProgress = this.trigger.progress(now);
    st.message = this.engine.message;
    st.learning = learning;
    st.passthrough = this.passthrough;
  }

  private measureBackground(): void {
    const level = Math.max(0, Math.round(Math.log2(this.w / 160)));
    const { w, h, a } = this.compositor.plate.readKnown(level);
    const { lw, lh, maskLow } = this.vision;
    let all = 0, behind = 0, n = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = a[y * w + x] / 255;
      all += k;
      const m = maskLow[Math.min(lh - 1, ((y + 0.5) / h * lh) | 0) * lw + Math.min(lw - 1, ((x + 0.5) / w * lw) | 0)];
      if (m > 0.5) { behind += k; n++; }
    }
    this.status.background = { known: all / (w * h), behind: n ? behind / n : 1 };
  }

  private tickFps(): void {
    this.fpsCount++;
    const now = performance.now() / 1000;
    if (now - this.fpsT >= 0.5) {
      this.status.fps = this.fpsCount / (now - this.fpsT);
      this.fpsCount = 0;
      this.fpsT = now;
      this.status.passthrough = this.passthrough;
      this.emit();
    }
  }

  private lockExposure(): void {
    this.exposureLocked = true;
    if (!this.opts.lockExposure) return;
    const caps = (this.input.getCapabilities?.() ?? {}) as Record<string, unknown>;
    const adv: Record<string, string> = {};
    if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('manual')) adv.exposureMode = 'manual';
    if (Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.includes('manual')) adv.whiteBalanceMode = 'manual';
    if (Object.keys(adv).length) this.input.applyConstraints({ advanced: [adv as MediaTrackConstraintSet] }).catch(() => {});
  }

  // ------------------------------------------------------------------ controls (UI, hotkeys, API)

  /** Queue an action for the next frame: vanish | appear | toggle | toggle_visibility. Picking an effect ends panic. */
  do(action: Action, effect?: string): void {
    if (this.passthrough) this.panic(false);
    this.queue.push([action, effect]);
  }
  /** Play the armed effect (or come back). */
  toggle(effect?: string): void { this.do('toggle_visibility', effect ?? 'armed'); }
  setArmed(name: string): void { if (this.engine?.fx[name]?.kind === 'transition') { this.engine.armed = name; this.status.armed = name; this.emit(); } }
  /** Forget the room and learn it again (step out of frame for the best result). */
  relearnBackground(seconds = 4): void {
    this.compositor?.plate.reset();
    this.learnUntil = performance.now() / 1000 + seconds;
    this.exposureLocked = false;
    if (this.opts.lockExposure) this.input?.applyConstraints({ advanced: [{ exposureMode: 'continuous', whiteBalanceMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {});
  }
  /** Panic: plain camera right now, gestures off. Call again (or pick an effect) to re-enable effects. */
  panic(on = !this.passthrough): void {
    this.passthrough = on;
    this.engine?.reset();
    this.trigger.reset();
    this.failures = 0;
    this.status.passthrough = on;
    this.status.state = 'visible';
    this.status.error = on ? this.status.error : null;
    this.status.message = on ? 'panic: plain camera' : 'effects on';
    this.emit();
  }

  /** Test/debug hook: input + output of the next processed frame. */
  snapshot(): Promise<Snapshot> { return new Promise((res) => this.snapReq.push(res)); }

  /** Seconds since start() (= since the camera opened). */
  get uptime(): number { return this.running ? performance.now() / 1000 - this.t0 : 0; }

  private takeSnapshot(src: CanvasImageSource): void {
    const { lw, lh } = this.vision;
    const mk = (cw: number, ch: number) => { const c = document.createElement('canvas'); c.width = cw; c.height = ch; return c; };
    const grab = (img: CanvasImageSource) => {
      const big = mk(this.w, this.h), low = mk(lw, lh);
      big.getContext('2d')!.drawImage(img, 0, 0, this.w, this.h);
      const lc = low.getContext('2d', { willReadFrequently: true })!;
      lc.drawImage(big, 0, 0, lw, lh);
      return { url: big.toDataURL('image/png'), low: Array.from(lc.getImageData(0, 0, lw, lh).data) };
    };
    const i = grab(src), o = grab(this.out);
    const snap: Snapshot = { frameNo: this.frameNo, state: this.engine.state, effect: this.engine.current?.name ?? null, t: this.engine.t,
      input: i.url, output: o.url, lw, lh, inLow: i.low, outLow: o.low, mask: Array.from(this.vision.maskLow) };
    for (const r of this.snapReq.splice(0)) r(snap);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.status.state = 'stopped';
    try { this.input.stop(); } catch { /* ignore */ }
    if (this.video) this.video.srcObject = null;
    this.vision.close();
    if (this.ownSfx) this.sfx.close();
    this.compositor?.destroy();
    this.emit();
  }
}
