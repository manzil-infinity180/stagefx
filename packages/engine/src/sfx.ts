/* Sound effects, synthesised with WebAudio (no audio files, nothing fetched).
 *
 *   effect.sound(kit, mode, seconds) ──► master ──► local (your speakers)
 *                                              └──► call (optional MediaStream: mixed into the mic that
 *                                                   the meeting receives, so other people hear it)
 *
 * Browsers start an AudioContext suspended until the page gets a click or key press; resume() is
 * called on the first one (the "Start camera" click on the demo, joining the call in Meet). */
import type { Mode } from './types.ts';

/** off: silent · me: only you hear it · everyone: you, and it's mixed into the call's microphone. */
export type SoundMode = 'off' | 'me' | 'everyone';
export const SOUND_MODES: SoundMode[] = ['off', 'me', 'everyone'];

/** Building blocks for effect sounds. All times are seconds from "now" (the start of the transition). */
export interface SoundKit {
  ctx: BaseAudioContext;
  /** Where effect sounds go (do not connect to ctx.destination yourself). */
  out: AudioNode;
  /** Absolute ctx time of the transition start. */
  t0: number;
  /** Loudness multiplier for every sound this effect makes (balance effects against each other). */
  scale: number;
  /** Filtered white noise with an attack/decay envelope. */
  noise(o: { at: number; dur: number; gain: number; type?: BiquadFilterType; freq?: number; freqEnd?: number; q?: number; attack?: number; pan?: number }): void;
  /** Oscillator with an envelope and an optional pitch glide. */
  tone(o: { at: number; dur: number; gain: number; freq: number; freqEnd?: number; type?: OscillatorType; attack?: number; pan?: number; crush?: boolean }): void;
  /** A crow's "caw": buzzy sawtooth through two formant filters, with a pitch fall. */
  caw(o: { at: number; gain: number; pitch?: number; dur?: number; pan?: number }): void;
}

let noiseBuf: AudioBuffer | null = null;

export class Sfx {
  ctx: AudioContext | null = null;
  mode: SoundMode;
  volume: number;
  private master!: GainNode;
  private local!: GainNode;
  private send!: GainNode;
  private unlock = () => { void this.resume(); };

  constructor(o: { mode?: SoundMode; volume?: number } = {}) {
    this.mode = o.mode ?? 'me';
    this.volume = o.volume ?? 1;
    if (typeof window !== 'undefined') for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, this.unlock, { capture: true, passive: true });
  }

  /** Lazily create the context and graph. */
  ensure(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.master = ctx.createGain();
    this.local = ctx.createGain();
    this.send = ctx.createGain();
    // gentle limiter so stacked sounds never clip the call
    const comp = limiter(ctx);
    this.master.connect(comp);
    comp.connect(this.local).connect(ctx.destination);
    comp.connect(this.send);
    this.apply();
    return ctx;
  }

  resume(): Promise<void> {
    const ctx = this.ensure();
    return ctx.state === 'suspended' ? ctx.resume().catch(() => {}) : Promise.resolve();
  }

  setMode(m: SoundMode): void { this.mode = m; this.apply(); }
  setVolume(v: number): void { this.volume = Math.max(0, Math.min(1, v)); this.apply(); }

  private apply(): void {
    if (!this.ctx) return;
    this.master.gain.value = this.mode === 'off' ? 0 : this.volume;
    this.local.gain.value = 1;
    this.send.gain.value = this.mode === 'everyone' ? 1 : 0;
  }

  /**
   * Mix a microphone track with the effect sounds into one track for the call. Its stop() stops the
   * microphone too; applyConstraints / getSettings / getCapabilities are answered by the microphone,
   * so the meeting's device picker and noise settings keep working.
   */
  mixIntoMic(mic: MediaStreamTrack): MediaStreamTrack {
    const ctx = this.ensure();
    const src = ctx.createMediaStreamSource(new MediaStream([mic]));
    const dest = ctx.createMediaStreamDestination();
    src.connect(dest);
    this.send.connect(dest);
    const out = dest.stream.getAudioTracks()[0];
    const stop = out.stop.bind(out);
    out.stop = () => { stop(); mic.stop(); try { src.disconnect(); this.send.disconnect(dest); } catch { /* already gone */ } };
    out.getSettings = () => mic.getSettings();
    out.getCapabilities = () => mic.getCapabilities();
    out.getConstraints = () => mic.getConstraints();
    out.applyConstraints = (c) => mic.applyConstraints(c);
    Object.defineProperty(out, 'label', { get: () => mic.label });
    // the meeting mutes by disabling this track: that silences the voice and the effect sounds together
    mic.addEventListener('ended', () => out.stop());
    return out;
  }

  /** Play an effect's sound now. */
  play(fn: ((kit: SoundKit, mode: Mode, seconds: number) => void) | undefined, mode: Mode, seconds: number): void {
    if (!fn || this.mode === 'off') return;
    const ctx = this.ensure();
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
    try { fn(makeKit(ctx, this.master), mode, seconds); } catch (e) { console.warn('[StageFX] sound failed', e); }
  }

  close(): void {
    if (typeof window !== 'undefined') for (const ev of ['pointerdown', 'keydown'] as const) window.removeEventListener(ev, this.unlock, { capture: true });
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}

/** Render an effect sound offline (tests, previews): stereo 48 kHz, `seconds + tail` long. */
/** The output compressor every sound goes through (live and in tests), so loud moments never clip. */
function limiter(ctx: BaseAudioContext): DynamicsCompressorNode {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -10; comp.knee.value = 6; comp.ratio.value = 8; comp.attack.value = 0.003; comp.release.value = 0.2;
  return comp;
}

export async function renderSound(fn: (kit: SoundKit, mode: Mode, seconds: number) => void, mode: Mode, seconds: number, tail = 2.5): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil((seconds + tail) * 48000), 48000);
  const comp = limiter(ctx);
  comp.connect(ctx.destination);
  fn(makeKit(ctx, comp), mode, seconds);
  return ctx.startRendering();
}

function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
  const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return (noiseBuf = b);
}

/** Staircase curve: a cheap bit-crusher for the glitch beeps. */
const CRUSH = (() => { const c = new Float32Array(1024); for (let i = 0; i < c.length; i++) c[i] = Math.round((i / 511.5 - 1) * 4) / 4; return c; })();
/** Soft clip: rasp for the caws. */
const RASP = (() => { const c = new Float32Array(1024); for (let i = 0; i < c.length; i++) { const x = i / 511.5 - 1; c[i] = Math.tanh(3 * x); } return c; })();

function makeKit(ctx: BaseAudioContext, out: AudioNode): SoundKit {
  const t0 = ctx.currentTime + 0.01;
  const env = (g: GainNode, at: number, dur: number, peak: number, attack: number) => {
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + attack);
    g.gain.exponentialRampToValueAtTime(Math.max(1e-4, peak * 1e-3), at + dur);
  };
  const panned = (node: AudioNode, pan = 0): AudioNode => {
    if (!pan) { node.connect(out); return node; }
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    node.connect(p).connect(out);
    return node;
  };
  const kit: SoundKit = {
    ctx, out, t0, scale: 1,
    noise({ at, dur, gain, type = 'bandpass', freq = 1000, freqEnd, q = 1, attack = 0.01, pan = 0 }) {
      const a = t0 + at, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = noiseBuffer(ctx);
      src.loop = true;
      f.type = type; f.Q.value = q;
      f.frequency.setValueAtTime(freq, a);
      if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, a + dur);
      env(g, a, dur, gain * kit.scale, Math.min(attack, dur * 0.5));
      src.connect(f).connect(g);
      panned(g, pan);
      src.start(a, Math.random() * 1.5);
      src.stop(a + dur + 0.05);
    },
    tone({ at, dur, gain, freq, freqEnd, type = 'sine', attack = 0.005, pan = 0, crush = false }) {
      const a = t0 + at, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, a);
      if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, a + dur);
      env(g, a, dur, gain * kit.scale, Math.min(attack, dur * 0.5));
      if (crush) { const ws = ctx.createWaveShaper(); ws.curve = CRUSH; o.connect(ws).connect(g); } else o.connect(g);
      panned(g, pan);
      o.start(a);
      o.stop(a + dur + 0.05);
    },
    caw({ at, gain, pitch = 1, dur = 0.24, pan = 0 }) {
      const a = t0 + at, o = ctx.createOscillator(), ws = ctx.createWaveShaper(), g = ctx.createGain(), mix = ctx.createGain();
      const am = ctx.createOscillator(), amG = ctx.createGain();
      o.type = 'sawtooth';
      const f0 = 520 * pitch;
      o.frequency.setValueAtTime(f0 * 0.92, a);
      o.frequency.linearRampToValueAtTime(f0 * 1.08, a + dur * 0.25);
      o.frequency.exponentialRampToValueAtTime(f0 * 0.7, a + dur);
      // fast tremolo = the rasp of a crow's voice
      am.frequency.value = 38 + Math.random() * 12;
      amG.gain.value = 0.45;
      am.connect(amG).connect(mix.gain);
      mix.gain.value = 0.6;
      ws.curve = RASP;
      o.connect(ws).connect(mix);
      for (const [fq, q, lv] of [[1150, 5, 1], [1850, 7, 0.6], [3100, 9, 0.25]] as const) {
        const f = ctx.createBiquadFilter(), fg = ctx.createGain();
        f.type = 'bandpass'; f.frequency.value = fq * (0.95 + Math.random() * 0.1); f.Q.value = q; fg.gain.value = lv;
        mix.connect(f).connect(fg).connect(g);
      }
      g.gain.setValueAtTime(0, a);
      g.gain.linearRampToValueAtTime(gain * kit.scale, a + 0.025);
      g.gain.setValueAtTime(gain * kit.scale, a + dur * 0.6);
      g.gain.exponentialRampToValueAtTime(1e-4, a + dur);
      panned(g, pan);
      o.start(a); am.start(a);
      o.stop(a + dur + 0.05); am.stop(a + dur + 0.05);
    },
  };
  return kit;
}
